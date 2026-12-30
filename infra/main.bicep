// Layer 2 of the Azure deployment: the NETWORK, the managed database and the container apps of the platform. It is run
// by the continuous deployment (GitHub Actions, OIDC, Contributor on this resource group) and by infra/scripts/deploy.sh.
// It contains no role assignment and no secret value: secrets are read from Key Vault by the apps' managed identity, and the
// only value that passes through here, the database administrator password, is a @secure() parameter that the pipeline
// reads from Key Vault and masks in the log.
//
// Two stages, because the database must be prepared before the application starts (docs/cloud/README.md, "Deployment"):
//   deployApps=false  network, PostgreSQL, Container Apps environment, the four jobs, alerts
//   (jobs dbinit -> migrate -> seed run)
//   deployApps=true   the same, plus the eleven container apps
// With deployApps=true every later deployment (a new image tag, a rollback) is one idempotent run of this file.
targetScope = 'resourceGroup'

@description('Azure region. Must be the region of the resource group.')
param location string = resourceGroup().location
@minLength(2)
@maxLength(8)
param prefix string = 'exo'

@description('Where the images are, without a trailing slash: ghcr.io/<owner in lower case>.')
param imageRepository string = 'ghcr.io/aleksandr-krichevtsov'
@description('Tag of the platform images, e.g. sha-0123456789ab or 0.1.0. No default on purpose: every deployment names the version it deploys.')
param imageTag string
@description('Third-party images, mirrored into the same registry by CI (scripts/mirror-third-party.sh), pinned by the digest recorded there.')
param rabbitmqImage string = '${imageRepository}/exo-rabbitmq:3.13.7'
param redisImage string = '${imageRepository}/exo-redis:8.2.12'

@description('Names of the resources of foundation.bicep (its outputs).')
param keyVaultName string
param storageAccountName string
param logAnalyticsName string
param appIdentityName string

@secure()
@description('Administrator password of the PostgreSQL server. Read from Key Vault by the pipeline; never written to a file.')
param pgAdminPassword string

@description('false: stage 1 (no apps). true: all apps.')
param deployApps bool = true
@description('SHA-256 of the model bundle in Blob Storage (hex). Required when deployApps is true: the inference service refuses an unpinned download.')
param modelSha256 string = ''
param modelBlobName string = 'surrogate-abc-v1.npz'
@description('vCPU of the inference app. KPI K1 (BA Table 2.2) is defined for at most one CPU core; the default is a quarter of it. Memory follows the Consumption pairs (0.25/0.5Gi … 1.0/2.0Gi).')
@allowed(['0.25', '0.5', '0.75', '1.0'])
param inferenceCpu string = '0.25'

@description('Gemini model IDs of the assistant (the same defaults as docker-compose.yml, chosen from the live checks in docs/ai-assistant/evidence/models-check.md). Check them again with services/assistant/scripts/check_models.py before a deployment: preview models can change.')
param assistantModels object = {
  fast: 'gemini-3.5-flash-lite'
  main: 'gemini-3-flash-preview'
  strong: 'gemini-3-flash-preview'
  fallbacks: 'gemini-3.1-flash-lite'
}

@allowed(['require', 'no-verify'])
@description('TLS to PostgreSQL. require = encrypted AND the server certificate and its host name are checked (the default). no-verify = encrypted only; a documented fallback if the certificate of the managed server does not match its private host name (docs/cloud/README.md, Known limitations).')
param pgSslMode string = 'require'

@description('Where the alerts go. Empty = no alert rules.')
param alertEmail string = ''
@description('Monthly budget in the currency of the subscription; mail at 50 %, 80 % and 100 % of it. 0 = no budget (some offers do not support budgets).')
param budgetAmount int = 0
param budgetStartDate string = utcNow('yyyy-MM-01')

var suffix = uniqueString(resourceGroup().id)
var tags = {
  project: 'exo-retrieval-platform'
  purpose: 'diploma-demo'
}
var pgAdminLogin = 'exopgadmin'
var databaseName = 'exo'

resource vault 'Microsoft.KeyVault/vaults@2023-07-01' existing = { name: keyVaultName }
resource logs 'Microsoft.OperationalInsights/workspaces@2023-09-01' existing = { name: logAnalyticsName }
resource appIdentity 'Microsoft.ManagedIdentity/userAssignedIdentities@2023-01-31' existing = { name: appIdentityName }

// --- network -------------------------------------------------------------------------------------------------------------
// The database has NO public endpoint: it lives in its own delegated subnet and answers only inside the virtual network.
// Only the web app is published to the internet.

resource nsgDatabase 'Microsoft.Network/networkSecurityGroups@2024-01-01' = {
  name: 'nsg-${prefix}-db'
  location: location
  tags: tags
  properties: {
    securityRules: [
      {
        name: 'allow-postgres-from-apps'
        properties: {
          priority: 100
          direction: 'Inbound'
          access: 'Allow'
          protocol: 'Tcp'
          sourceAddressPrefix: '10.40.0.0/26'
          sourcePortRange: '*'
          destinationAddressPrefix: '10.40.1.0/28'
          destinationPortRange: '5432'
        }
      }
      {
        name: 'deny-other-inbound-from-vnet'
        properties: {
          priority: 4000
          direction: 'Inbound'
          access: 'Deny'
          protocol: '*'
          sourceAddressPrefix: 'VirtualNetwork'
          sourcePortRange: '*'
          destinationAddressPrefix: '*'
          destinationPortRange: '*'
        }
      }
    ]
  }
}

resource vnet 'Microsoft.Network/virtualNetworks@2024-01-01' = {
  name: 'vnet-${prefix}'
  location: location
  tags: tags
  properties: {
    addressSpace: { addressPrefixes: ['10.40.0.0/16'] }
    subnets: [
      {
        name: 'snet-apps'
        properties: {
          addressPrefix: '10.40.0.0/26'
          delegations: [{ name: 'aca', properties: { serviceName: 'Microsoft.App/environments' } }]
        }
      }
      {
        name: 'snet-db'
        properties: {
          addressPrefix: '10.40.1.0/28'
          networkSecurityGroup: { id: nsgDatabase.id }
          delegations: [{ name: 'pg', properties: { serviceName: 'Microsoft.DBforPostgreSQL/flexibleServers' } }]
        }
      }
    ]
  }
}

resource dnsZone 'Microsoft.Network/privateDnsZones@2024-06-01' = {
  name: 'psql-${prefix}-${suffix}.private.postgres.database.azure.com'
  location: 'global'
  tags: tags
}

resource dnsLink 'Microsoft.Network/privateDnsZones/virtualNetworkLinks@2024-06-01' = {
  parent: dnsZone
  name: 'link-${prefix}'
  location: 'global'
  tags: tags
  properties: {
    registrationEnabled: false
    virtualNetwork: { id: vnet.id }
  }
}

// --- managed service 1: PostgreSQL flexible server ------------------------------------------------------------------------
// Burstable B1ms is the size that the free offer of the student subscription covers (docs/cloud/README.md, "Cost").

resource postgres 'Microsoft.DBforPostgreSQL/flexibleServers@2024-08-01' = {
  name: 'psql-${prefix}-${suffix}'
  location: location
  tags: tags
  sku: { name: 'Standard_B1ms', tier: 'Burstable' }
  dependsOn: [dnsLink]
  properties: {
    version: '16'
    administratorLogin: pgAdminLogin
    administratorLoginPassword: pgAdminPassword
    authConfig: { activeDirectoryAuth: 'Disabled', passwordAuth: 'Enabled' }
    storage: { storageSizeGB: 32, autoGrow: 'Disabled' } // a fixed size cannot grow into a bill
    backup: { backupRetentionDays: 7, geoRedundantBackup: 'Disabled' }
    highAvailability: { mode: 'Disabled' }
    network: {
      delegatedSubnetResourceId: '${vnet.id}/subnets/snet-db'
      privateDnsZoneArmResourceId: dnsZone.id
      publicNetworkAccess: 'Disabled'
    }
  }
}

resource database 'Microsoft.DBforPostgreSQL/flexibleServers/databases@2024-08-01' = {
  parent: postgres
  name: databaseName
  properties: { charset: 'UTF8', collation: 'en_US.utf8' }
}

resource postgresLogs 'Microsoft.Insights/diagnosticSettings@2021-05-01-preview' = {
  scope: postgres
  name: 'to-log-analytics'
  properties: {
    workspaceId: logs.id
    logs: [{ categoryGroup: 'allLogs', enabled: true }]
    metrics: [{ category: 'AllMetrics', enabled: true }]
  }
}

// --- Container Apps environment (logs go to the Log Analytics workspace of foundation.bicep) -------------------------------

resource acaEnv 'Microsoft.App/managedEnvironments@2024-03-01' = {
  name: 'cae-${prefix}'
  location: location
  tags: tags
  properties: {
    zoneRedundant: false
    vnetConfiguration: { infrastructureSubnetId: '${vnet.id}/subnets/snet-apps', internal: false }
    workloadProfiles: [{ name: 'Consumption', workloadProfileType: 'Consumption' }]
    appLogsConfiguration: {
      destination: 'log-analytics'
      logAnalyticsConfiguration: {
        customerId: logs.properties.customerId
        sharedKey: logs.listKeys().primarySharedKey
      }
    }
  }
}

// --- names the apps use to find each other -----------------------------------------------------------------------------------
var domain = acaEnv.properties.defaultDomain
var pgHost = postgres.properties.fullyQualifiedDomainName
// TCP apps are reached by their app NAME and exposed port (Microsoft Learn, "Ingress in Azure Container Apps": a TCP app "is accessible
// to other container apps in the same environment via its name ... and exposed port number"). The internal FQDN
// (<name>.internal.<domain>) points at the environment's HTTP proxy and timed out for TCP on the first real deployment (18.12.2026).
var rabbitHost = 'rabbitmq'
var redisHost = 'redis'
var webUrl = 'https://web.${domain}'
var keyVaultUri = vault.properties.vaultUri
var identityId = appIdentity.id
var identityClientId = appIdentity.properties.clientId

// --- jobs: run to completion, billed only while they run ------------------------------------------------------------------
var migrateImage = '${imageRepository}/exo-migrate:${imageTag}'
var pgAdminEnv = [
  { name: 'PGHOST', value: pgHost }
  { name: 'PGPORT', value: '5432' }
  { name: 'PGDATABASE', value: databaseName }
  { name: 'PGSSLMODE', value: pgSslMode }
]
var adminEnv = concat(pgAdminEnv, [{ name: 'PGUSER', value: 'exo_admin' }])
var adminSecret = [{ name: 'exo-admin-password', envVar: 'PGPASSWORD' }]

// Once per database: creates the six login roles and hands the database to exo_admin. Uses the server administrator.
module jobInit 'modules/job.bicep' = {
  name: 'job-dbinit'
  dependsOn: [database]
  params: {
    name: 'exo-dbinit'
    location: location
    tags: tags
    environmentId: acaEnv.id
    identityId: identityId
    image: migrateImage
    args: ['node', 'cloud/setup.mjs', 'init']
    keyVaultUri: keyVaultUri
    env: concat(pgAdminEnv, [{ name: 'PGUSER', value: pgAdminLogin }])
    secrets: [
      { name: 'pg-admin-password', envVar: 'PGPASSWORD' }
      { name: 'exo-admin-password', envVar: 'EXO_ADMIN_PASSWORD' }
      { name: 'identity-app-password', envVar: 'IDENTITY_APP_PASSWORD' }
      { name: 'catalog-app-password', envVar: 'CATALOG_APP_PASSWORD' }
      { name: 'retrieval-app-password', envVar: 'RETRIEVAL_APP_PASSWORD' }
      { name: 'registry-app-password', envVar: 'REGISTRY_APP_PASSWORD' }
      { name: 'readonly-password', envVar: 'READONLY_PASSWORD' }
    ]
  }
}

// Every deployment, before the new apps start: applies the SQL migrations as exo_admin.
module jobMigrate 'modules/job.bicep' = {
  name: 'job-migrate'
  dependsOn: [database]
  params: {
    name: 'exo-migrate'
    location: location
    tags: tags
    environmentId: acaEnv.id
    identityId: identityId
    image: migrateImage
    args: ['./node_modules/.bin/node-pg-migrate', 'up', '--migrations-dir', 'migrations', '--migrations-table', 'schema_migrations', '--migrations-schema', 'public']
    keyVaultUri: keyVaultUri
    env: concat(adminEnv, [{ name: 'DATABASE_URL', value: 'postgres://exo_admin@${pgHost}:5432/${databaseName}' }])
    secrets: adminSecret
  }
}

// Once: loads the wavelength grid, the parameters and the trained model version (never the demo accounts). Refuses to run on a database that already holds data.
module jobSeed 'modules/job.bicep' = {
  name: 'job-seed'
  dependsOn: [database]
  params: {
    name: 'exo-seed'
    location: location
    tags: tags
    environmentId: acaEnv.id
    identityId: identityId
    image: migrateImage
    args: ['node', 'cloud/setup.mjs', 'seed']
    keyVaultUri: keyVaultUri
    env: adminEnv
    secrets: adminSecret
  }
}

// On demand: gives an account that registered through the web interface the curator or admin role (PROMOTE_EMAIL, PROMOTE_ROLE).
module jobPromote 'modules/job.bicep' = {
  name: 'job-promote'
  dependsOn: [database]
  params: {
    name: 'exo-promote'
    location: location
    tags: tags
    environmentId: acaEnv.id
    identityId: identityId
    image: migrateImage
    args: ['node', 'cloud/setup.mjs', 'promote']
    keyVaultUri: keyVaultUri
    env: adminEnv
    secrets: adminSecret
  }
}

// --- the eleven apps ------------------------------------------------------------------------------------------------------------
var nodeProbes = [
  { type: 'Startup', httpGet: { path: '/health/live', port: 3000 }, periodSeconds: 3, failureThreshold: 40, timeoutSeconds: 2 }
  { type: 'Liveness', httpGet: { path: '/health/live', port: 3000 }, periodSeconds: 10, failureThreshold: 3, timeoutSeconds: 3 }
  { type: 'Readiness', httpGet: { path: '/health/ready', port: 3000 }, periodSeconds: 10, failureThreshold: 2, timeoutSeconds: 3 }
]
var nodeEnv = [
  { name: 'PORT', value: '3000' }
  { name: 'METRICS_PORT', value: '9464' }
  { name: 'LOG_LEVEL', value: 'info' }
  { name: 'PGSSLMODE', value: pgSslMode } // the pg driver reads it: TLS to PostgreSQL, certificate checked against the system roots
  { name: 'CATALOG_URL', value: 'http://catalog' } // Container Apps: other apps of the environment are reached by app name
  { name: 'REGISTRY_URL', value: 'http://registry' }
]
var sharedSecrets = [
  { name: 'jwt-secret', envVar: 'JWT_SECRET' }
  { name: 'internal-token', envVar: 'INTERNAL_TOKEN' }
  { name: 'redis-password', envVar: 'REDIS_PASSWORD' }
]
// ${NAME} inside a *_URL variable is replaced by the secret NAME at start (services/common/src/secrets.ts); the backslash keeps Bicep from reading it as its own interpolation.
var redisUrl = 'redis://:\${REDIS_PASSWORD}@${redisHost}:6379'
var amqpUrl = 'amqp://exo:\${RABBITMQ_PASSWORD}@${rabbitHost}:5672'

module identity 'modules/containerapp.bicep' = if (deployApps) {
  name: 'app-identity'
  params: {
    name: 'identity'
    location: location
    tags: tags
    environmentId: acaEnv.id
    identityId: identityId
    identityClientId: identityClientId
    keyVaultUri: keyVaultUri
    image: '${imageRepository}/exo-identity:${imageTag}'
    targetPort: 3000
    memory: '0.5Gi'
    maxReplicas: 2
    httpConcurrency: 40
    probes: nodeProbes
    env: concat(nodeEnv, [
      { name: 'DATABASE_URL', value: 'postgres://identity_app:\${DB_PASSWORD}@${pgHost}:5432/${databaseName}' }
      { name: 'REDIS_URL', value: redisUrl }
      { name: 'APP_URL', value: webUrl } // links in e-mails; no SMTP relay is configured, so reset e-mails are not sent (docs/cloud, Known limitations)
    ])
    secrets: concat(sharedSecrets, [{ name: 'identity-app-password', envVar: 'DB_PASSWORD' }])
  }
}

module catalog 'modules/containerapp.bicep' = if (deployApps) {
  name: 'app-catalog'
  params: {
    name: 'catalog'
    location: location
    tags: tags
    environmentId: acaEnv.id
    identityId: identityId
    identityClientId: identityClientId
    keyVaultUri: keyVaultUri
    image: '${imageRepository}/exo-catalog:${imageTag}'
    targetPort: 3000
    maxReplicas: 2
    httpConcurrency: 40
    probes: nodeProbes
    env: concat(nodeEnv, [
      { name: 'DATABASE_URL', value: 'postgres://catalog_app:\${DB_PASSWORD}@${pgHost}:5432/${databaseName}' }
      { name: 'REDIS_URL', value: redisUrl }
    ])
    secrets: concat(sharedSecrets, [{ name: 'catalog-app-password', envVar: 'DB_PASSWORD' }])
  }
}

module retrieval 'modules/containerapp.bicep' = if (deployApps) {
  name: 'app-retrieval'
  params: {
    name: 'retrieval'
    location: location
    tags: tags
    environmentId: acaEnv.id
    identityId: identityId
    identityClientId: identityClientId
    keyVaultUri: keyVaultUri
    image: '${imageRepository}/exo-retrieval:${imageTag}'
    targetPort: 3000
    maxReplicas: 2
    httpConcurrency: 40
    probes: nodeProbes
    env: concat(nodeEnv, [
      { name: 'DATABASE_URL', value: 'postgres://retrieval_app:\${DB_PASSWORD}@${pgHost}:5432/${databaseName}' }
      { name: 'REDIS_URL', value: redisUrl }
      { name: 'AMQP_URL', value: amqpUrl }
    ])
    secrets: concat(sharedSecrets, [
      { name: 'retrieval-app-password', envVar: 'DB_PASSWORD' }
      { name: 'rabbitmq-password', envVar: 'RABBITMQ_PASSWORD' }
    ])
  }
}

module registry 'modules/containerapp.bicep' = if (deployApps) {
  name: 'app-registry'
  params: {
    name: 'registry'
    location: location
    tags: tags
    environmentId: acaEnv.id
    identityId: identityId
    identityClientId: identityClientId
    keyVaultUri: keyVaultUri
    image: '${imageRepository}/exo-registry:${imageTag}'
    targetPort: 3000
    maxReplicas: 2
    httpConcurrency: 40
    probes: nodeProbes
    env: concat(nodeEnv, [
      { name: 'DATABASE_URL', value: 'postgres://registry_app:\${DB_PASSWORD}@${pgHost}:5432/${databaseName}' }
      { name: 'REDIS_URL', value: redisUrl }
      { name: 'AMQP_URL', value: amqpUrl }
    ])
    secrets: concat(sharedSecrets, [
      { name: 'registry-app-password', envVar: 'DB_PASSWORD' }
      { name: 'rabbitmq-password', envVar: 'RABBITMQ_PASSWORD' }
    ])
  }
}

var inferenceMemory = { '0.25': '0.5Gi', '0.5': '1.0Gi', '0.75': '1.5Gi', '1.0': '2.0Gi' }

// The model service (FastAPI + RabbitMQ worker). The surrogate bundle is downloaded from Blob Storage with the managed identity
// and checked against MODEL_SHA256 before it is loaded (services/inference/artifact_store.py).
module inference 'modules/containerapp.bicep' = if (deployApps) {
  name: 'app-inference'
  params: {
    name: 'inference'
    location: location
    tags: tags
    environmentId: acaEnv.id
    identityId: identityId
    identityClientId: identityClientId
    keyVaultUri: keyVaultUri
    image: '${imageRepository}/exo-inference:${imageTag}'
    cpu: inferenceCpu
    memory: inferenceMemory[inferenceCpu]
    targetPort: 8000
    terminationGraceSeconds: 30
    probes: [
      { type: 'Startup', httpGet: { path: '/health/live', port: 8000 }, periodSeconds: 5, failureThreshold: 36, timeoutSeconds: 2 }
      { type: 'Liveness', httpGet: { path: '/health/live', port: 8000 }, periodSeconds: 10, failureThreshold: 3, timeoutSeconds: 3 }
      { type: 'Readiness', httpGet: { path: '/health/ready', port: 8000 }, periodSeconds: 10, failureThreshold: 2, timeoutSeconds: 3 }
    ]
    env: [
      { name: 'PORT', value: '8000' }
      { name: 'OTEL_SERVICE_NAME', value: 'inference' }
      { name: 'MODEL_BACKEND', value: 'surrogate' }
      { name: 'MODEL_URL', value: 'https://${storageAccountName}.blob.${environment().suffixes.storage}/models/${modelBlobName}' }
      { name: 'MODEL_SHA256', value: modelSha256 }
      { name: 'MODEL_PATH', value: '/tmp/exo-model/${modelBlobName}' }
      { name: 'AMQP_URL', value: amqpUrl }
    ]
    secrets: [{ name: 'rabbitmq-password', envVar: 'RABBITMQ_PASSWORD' }]
  }
}

module gateway 'modules/containerapp.bicep' = if (deployApps) {
  name: 'app-gateway'
  params: {
    name: 'gateway'
    location: location
    tags: tags
    environmentId: acaEnv.id
    identityId: identityId
    identityClientId: identityClientId
    keyVaultUri: keyVaultUri
    image: '${imageRepository}/exo-gateway:${imageTag}'
    targetPort: 8080
    maxReplicas: 3
    httpConcurrency: 50
    probes: [
      { type: 'Startup', httpGet: { path: '/health/live', port: 8080 }, periodSeconds: 3, failureThreshold: 40, timeoutSeconds: 2 }
      { type: 'Liveness', httpGet: { path: '/health/live', port: 8080 }, periodSeconds: 10, failureThreshold: 3, timeoutSeconds: 3 }
    ]
    env: [
      { name: 'PORT', value: '8080' }
      { name: 'METRICS_PORT', value: '9464' }
      { name: 'LOG_LEVEL', value: 'info' }
      { name: 'IDENTITY_URL', value: 'http://identity' }
      { name: 'CATALOG_URL', value: 'http://catalog' }
      { name: 'RETRIEVAL_URL', value: 'http://retrieval' }
      { name: 'REGISTRY_URL', value: 'http://registry' }
      // the two optional routes (services/gateway/src/main.ts): the assistant's answers can take up to a minute; the analytics stream stays open
      { name: 'ASSISTANT_URL', value: 'http://assistant' }
      { name: 'ASSISTANT_TIMEOUT_MS', value: '60000' }
      { name: 'ANALYTICS_URL', value: 'http://analytics' }
      { name: 'ANALYTICS_TIMEOUT_MS', value: '3600000' }
      { name: 'RATE_LIMIT_PER_MINUTE', value: '120' }
      { name: 'RATE_LIMIT_BURST', value: '30' }
      { name: 'TRUST_PROXY', value: 'uniquelocal' } // the hops in front (nginx, the Container Apps ingress) have private addresses
    ]
    secrets: [{ name: 'jwt-secret', envVar: 'JWT_SECRET' }]
  }
}

// Real-time analytics (criterion 9): consumes the domain events of RabbitMQ (its own queue on the exo.events exchange), keeps the
// sliding windows in memory and in Redis (shared between replicas), and streams them to signed-in users as server-sent events.
module analytics 'modules/containerapp.bicep' = if (deployApps) {
  name: 'app-analytics'
  params: {
    name: 'analytics'
    location: location
    tags: tags
    environmentId: acaEnv.id
    identityId: identityId
    identityClientId: identityClientId
    keyVaultUri: keyVaultUri
    image: '${imageRepository}/exo-analytics:${imageTag}'
    targetPort: 3000
    maxReplicas: 2
    httpConcurrency: 40
    probes: nodeProbes
    env: concat(nodeEnv, [
      { name: 'REDIS_URL', value: redisUrl }
      { name: 'AMQP_URL', value: amqpUrl }
    ])
    secrets: concat(sharedSecrets, [
      { name: 'rabbitmq-password', envVar: 'RABBITMQ_PASSWORD' }
      { name: 'analytics-anon-salt', envVar: 'ANALYTICS_ANON_SALT' }
    ])
  }
}

// AI assistant (criterion 6, FastAPI): answers from its built-in knowledge snapshot, calls the Gemini API over the internet with the
// key from Key Vault, and calls the platform's own API through the gateway with the user's token. Its conversations are kept in
// SQLite inside the container (DATA_DIR): one replica, and a restart starts with no stored conversations (docs/cloud, limitations).
module assistant 'modules/containerapp.bicep' = if (deployApps) {
  name: 'app-assistant'
  params: {
    name: 'assistant'
    location: location
    tags: tags
    environmentId: acaEnv.id
    identityId: identityId
    identityClientId: identityClientId
    keyVaultUri: keyVaultUri
    image: '${imageRepository}/exo-assistant:${imageTag}'
    targetPort: 8000
    maxReplicas: 1
    terminationGraceSeconds: 20
    probes: [
      // the knowledge snapshot is loaded and indexed at start: up to 5 minutes before the first answer
      { type: 'Startup', httpGet: { path: '/health/live', port: 8000 }, periodSeconds: 5, failureThreshold: 60, timeoutSeconds: 2 }
      { type: 'Liveness', httpGet: { path: '/health/live', port: 8000 }, periodSeconds: 10, failureThreshold: 3, timeoutSeconds: 3 }
      { type: 'Readiness', httpGet: { path: '/health/ready', port: 8000 }, periodSeconds: 10, failureThreshold: 2, timeoutSeconds: 3 }
    ]
    env: [
      { name: 'PORT', value: '8000' }
      { name: 'OTEL_SERVICE_NAME', value: 'assistant' }
      { name: 'LOG_LEVEL', value: 'info' }
      { name: 'PLATFORM_API_URL', value: 'http://gateway' }
      { name: 'LLM_MODEL_FAST', value: assistantModels.fast }
      { name: 'LLM_MODEL_MAIN', value: assistantModels.main }
      { name: 'LLM_MODEL_STRONG', value: assistantModels.strong }
      { name: 'LLM_MODEL_FALLBACKS', value: assistantModels.fallbacks }
      { name: 'EMBEDDING_BACKEND', value: 'local' }
      { name: 'RATE_PER_MINUTE', value: '20' }
      { name: 'DAILY_TOKEN_BUDGET', value: '200000' }
    ]
    secrets: [
      { name: 'jwt-secret', envVar: 'JWT_SECRET' }
      { name: 'gemini-api-key', envVar: 'GEMINI_API_KEY' }
    ]
  }
}

// The only app with a public address: HTTPS with a certificate managed by the platform, HTTP is redirected.
module web 'modules/containerapp.bicep' = if (deployApps) {
  name: 'app-web'
  params: {
    name: 'web'
    location: location
    tags: tags
    environmentId: acaEnv.id
    identityId: identityId
    identityClientId: identityClientId
    keyVaultUri: keyVaultUri
    image: '${imageRepository}/exo-web:${imageTag}'
    targetPort: 8080
    external: true
    allowInsecure: false
    maxReplicas: 3
    httpConcurrency: 80
    probes: [
      { type: 'Startup', httpGet: { path: '/healthz', port: 8080 }, periodSeconds: 3, failureThreshold: 20, timeoutSeconds: 2 }
      { type: 'Liveness', httpGet: { path: '/healthz', port: 8080 }, periodSeconds: 10, failureThreshold: 3, timeoutSeconds: 3 }
    ]
    env: [
      // nginx resolves this name itself and, unlike the apps' own resolver, does not apply the search domain: the full internal name is used
      { name: 'GATEWAY_UPSTREAM', value: 'http://gateway.internal.${acaEnv.properties.defaultDomain}' }
    ]
  }
}

// RabbitMQ and Redis as containers: Azure has no managed RabbitMQ (Service Bus speaks AMQP 1.0, the platform AMQP 0.9.1).
// Both are internal (TCP ingress, no public address). The data are ephemeral: Redis is a cache, and the queues are redeclared at start.
module rabbitmq 'modules/containerapp.bicep' = if (deployApps) {
  name: 'app-rabbitmq'
  params: {
    name: 'rabbitmq'
    location: location
    tags: tags
    environmentId: acaEnv.id
    identityId: identityId
    identityClientId: identityClientId
    keyVaultUri: keyVaultUri
    image: rabbitmqImage
    targetPort: 5672
    exposedPort: 5672
    transport: 'tcp'
    cpu: '0.5'
    memory: '1.0Gi'
    terminationGraceSeconds: 30
    probes: [
      { type: 'Startup', tcpSocket: { port: 5672 }, periodSeconds: 5, failureThreshold: 36 }
      { type: 'Liveness', tcpSocket: { port: 5672 }, periodSeconds: 10, failureThreshold: 3 }
    ]
    env: [{ name: 'RABBITMQ_DEFAULT_USER', value: 'exo' }]
    secrets: [{ name: 'rabbitmq-password', envVar: 'RABBITMQ_DEFAULT_PASS' }]
  }
}

module redis 'modules/containerapp.bicep' = if (deployApps) {
  name: 'app-redis'
  params: {
    name: 'redis'
    location: location
    tags: tags
    environmentId: acaEnv.id
    identityId: identityId
    identityClientId: identityClientId
    keyVaultUri: keyVaultUri
    image: redisImage
    targetPort: 6379
    exposedPort: 6379
    transport: 'tcp'
    command: ['sh', '-c']
    args: ['exec redis-server --requirepass "$REDIS_PASSWORD" --maxmemory 64mb --maxmemory-policy allkeys-lru --save "" --appendonly no']
    probes: [
      { type: 'Startup', tcpSocket: { port: 6379 }, periodSeconds: 3, failureThreshold: 20 }
      { type: 'Liveness', tcpSocket: { port: 6379 }, periodSeconds: 10, failureThreshold: 3 }
    ]
    secrets: [{ name: 'redis-password', envVar: 'REDIS_PASSWORD' }]
  }
}

// --- monitoring and alerts (Azure Monitor) --------------------------------------------------------------------------------------
// Logs of every container and of PostgreSQL are in the Log Analytics workspace; the rules below mail the owner.

resource actionGroup 'Microsoft.Insights/actionGroups@2023-01-01' = if (!empty(alertEmail)) {
  name: 'ag-${prefix}-owner'
  location: 'global'
  tags: tags
  properties: {
    groupShortName: 'exo-owner'
    enabled: true
    emailReceivers: [{ name: 'owner', emailAddress: alertEmail, useCommonAlertSchema: true }]
  }
}

resource webApp 'Microsoft.App/containerApps@2024-03-01' existing = if (deployApps) { name: 'web' }
resource gatewayApp 'Microsoft.App/containerApps@2024-03-01' existing = if (deployApps) { name: 'gateway' }

resource alertServerErrors 'Microsoft.Insights/metricAlerts@2018-03-01' = if (deployApps && !empty(alertEmail)) {
  name: 'alert-${prefix}-web-5xx'
  location: 'global'
  tags: tags
  dependsOn: [web]
  properties: {
    description: 'More than 5 server errors (HTTP 5xx) served by the public web app in 5 minutes.'
    severity: 2
    enabled: true
    scopes: [webApp.id]
    evaluationFrequency: 'PT5M'
    windowSize: 'PT5M'
    criteria: {
      'odata.type': 'Microsoft.Azure.Monitor.SingleResourceMultipleMetricCriteria'
      allOf: [
        {
          name: 'server-errors'
          criterionType: 'StaticThresholdCriterion'
          metricNamespace: 'Microsoft.App/containerApps'
          metricName: 'Requests'
          dimensions: [{ name: 'statusCodeCategory', operator: 'Include', values: ['5xx'] }]
          operator: 'GreaterThan'
          threshold: 5
          timeAggregation: 'Total'
        }
      ]
    }
    actions: [{ actionGroupId: actionGroup.id }]
  }
}

resource alertNoGateway 'Microsoft.Insights/metricAlerts@2018-03-01' = if (deployApps && !empty(alertEmail)) {
  name: 'alert-${prefix}-gateway-down'
  location: 'global'
  tags: tags
  dependsOn: [gateway]
  properties: {
    description: 'The gateway has no running replica for 5 minutes: the API is down.'
    severity: 1
    enabled: true
    scopes: [gatewayApp.id]
    evaluationFrequency: 'PT1M'
    windowSize: 'PT5M'
    criteria: {
      'odata.type': 'Microsoft.Azure.Monitor.SingleResourceMultipleMetricCriteria'
      allOf: [
        {
          name: 'replicas'
          criterionType: 'StaticThresholdCriterion'
          metricNamespace: 'Microsoft.App/containerApps'
          metricName: 'Replicas'
          operator: 'LessThan'
          threshold: 1
          timeAggregation: 'Minimum'
        }
      ]
    }
    actions: [{ actionGroupId: actionGroup.id }]
  }
}

resource alertDatabaseCpu 'Microsoft.Insights/metricAlerts@2018-03-01' = if (!empty(alertEmail)) {
  name: 'alert-${prefix}-db-cpu'
  location: 'global'
  tags: tags
  properties: {
    description: 'PostgreSQL CPU above 80 % for 15 minutes (a Burstable server runs out of CPU credits).'
    severity: 3
    enabled: true
    scopes: [postgres.id]
    evaluationFrequency: 'PT5M'
    windowSize: 'PT15M'
    criteria: {
      'odata.type': 'Microsoft.Azure.Monitor.SingleResourceMultipleMetricCriteria'
      allOf: [
        {
          name: 'cpu'
          criterionType: 'StaticThresholdCriterion'
          metricNamespace: 'Microsoft.DBforPostgreSQL/flexibleServers'
          metricName: 'cpu_percent'
          operator: 'GreaterThan'
          threshold: 80
          timeAggregation: 'Average'
        }
      ]
    }
    actions: [{ actionGroupId: actionGroup.id }]
  }
}

resource alertDatabaseStorage 'Microsoft.Insights/metricAlerts@2018-03-01' = if (!empty(alertEmail)) {
  name: 'alert-${prefix}-db-storage'
  location: 'global'
  tags: tags
  properties: {
    description: 'PostgreSQL storage above 80 % of its fixed 32 GB.'
    severity: 2
    enabled: true
    scopes: [postgres.id]
    evaluationFrequency: 'PT15M'
    windowSize: 'PT1H'
    criteria: {
      'odata.type': 'Microsoft.Azure.Monitor.SingleResourceMultipleMetricCriteria'
      allOf: [
        {
          name: 'storage'
          criterionType: 'StaticThresholdCriterion'
          metricNamespace: 'Microsoft.DBforPostgreSQL/flexibleServers'
          metricName: 'storage_percent'
          operator: 'GreaterThan'
          threshold: 80
          timeAggregation: 'Average'
        }
      ]
    }
    actions: [{ actionGroupId: actionGroup.id }]
  }
}

// --- cost guard ----------------------------------------------------------------------------------------------------------------------
resource budget 'Microsoft.Consumption/budgets@2023-05-01' = if (budgetAmount > 0 && !empty(alertEmail)) {
  name: 'budget-${prefix}'
  properties: {
    category: 'Cost'
    amount: budgetAmount
    timeGrain: 'Monthly'
    timePeriod: { startDate: budgetStartDate }
    notifications: {
      actual50: { enabled: true, operator: 'GreaterThan', threshold: 50, thresholdType: 'Actual', contactEmails: [alertEmail] }
      actual80: { enabled: true, operator: 'GreaterThan', threshold: 80, thresholdType: 'Actual', contactEmails: [alertEmail] }
      forecast100: { enabled: true, operator: 'GreaterThan', threshold: 100, thresholdType: 'Forecasted', contactEmails: [alertEmail] }
    }
  }
}

// --- outputs: addresses and names, never secrets ----------------------------------------------------------------------------------------
output webUrl string = webUrl
output postgresHost string = pgHost
output postgresServerName string = postgres.name
output environmentName string = acaEnv.name
output environmentDefaultDomain string = domain
output jobNames array = ['exo-dbinit', 'exo-migrate', 'exo-seed', 'exo-promote']
