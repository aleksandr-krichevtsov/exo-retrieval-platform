// Layer 1 of the Azure deployment: the resources that hold SECRETS, DATA and IDENTITIES. It is run once, by the student
// (an Owner of the subscription), with infra/scripts/bootstrap.sh, because it creates role assignments. The continuous
// deployment (GitHub Actions) has only the Contributor role, which cannot assign roles, so it cannot run this file and
// cannot give itself more rights: that is the least-privilege design (docs/cloud/README.md, "Security").
//
//   Log Analytics workspace   logs and metrics of everything below, with a daily volume cap
//   Key Vault (RBAC)          every secret of the platform; no secret is in the repository, in a workflow or in a template
//   Storage account           object storage (no shared key, no public access): container "models" holds the model artifact,
//                             container "datasets" the benchmark input of KPI K1 / K4 (ABC held-out spectra, CC BY 4.0)
//   id-exo-app                managed identity of the container apps: reads Key Vault secrets and the model blob, nothing else
//   id-exo-deploy             identity of the GitHub Actions deployment (OIDC federation: no stored password or key)
//
// Resource group scope. Create the group first (az group create) or let bootstrap.sh do it.
targetScope = 'resourceGroup'

@description('Azure region. Parametrised because some regions are closed for new resources on student subscriptions (infra/scripts/pick-region.sh).')
param location string = resourceGroup().location

@description('Short prefix of all names.')
@minLength(2)
@maxLength(8)
param prefix string = 'exo'

@description('GitHub repository that may deploy, as owner/name.')
param githubRepository string = 'aleksandr-krichevtsov/exo-retrieval-platform'

@description('GitHub Environment whose jobs may use the deployment identity (it carries the manual approval).')
param githubEnvironment string = 'production'

@description('Branch whose jobs without an environment (plan / what-if) may use the deployment identity.')
param githubBranch string = 'main'

@description('Immutable form of the repository for the OIDC subject, "owner@ownerId/repo@repoId" (GitHub uses it by default for repositories created after 15 July 2026, and this one is such a repository). Empty = only the name-based subjects. bootstrap.sh reads the two IDs from the GitHub API.')
param githubSubjectRepository string = ''

@description('Object id of the person who runs bootstrap.sh: gets the right to write secrets and the model blob.')
param operatorObjectId string

@description('Days the workspace keeps logs (30 is the shortest that is free of extra charges for most tables; check the Azure Monitor pricing page).')
@minValue(30)
@maxValue(90)
param logRetentionDays int = 30

@description('Daily cap on log ingestion, in GB. Logging stops for the rest of the day when it is reached (protects the student budget).')
param logDailyCapGb int = 1

var suffix = uniqueString(resourceGroup().id)
var tags = {
  project: 'exo-retrieval-platform'
  purpose: 'diploma-demo'
}

// Built-in role definitions (IDs verified on learn.microsoft.com/azure/role-based-access-control/built-in-roles)
var roles = {
  contributor: 'b24988ac-6180-42a0-ab88-20f7382dd24c'
  keyVaultSecretsUser: '4633458b-17de-408a-b874-0445c86b69e6'
  keyVaultSecretsOfficer: 'b86a8fe4-44ce-4948-aee5-eccb2c155cd7'
  storageBlobDataReader: '2a2b9908-6ea1-4ae2-8e65-a410df84e7d1'
  storageBlobDataContributor: 'ba92f5b4-2d11-453d-a403-e96b0029c9fe'
}

resource logs 'Microsoft.OperationalInsights/workspaces@2023-09-01' = {
  name: 'log-${prefix}-${suffix}'
  location: location
  tags: tags
  properties: {
    sku: { name: 'PerGB2018' }
    retentionInDays: logRetentionDays
    workspaceCapping: { dailyQuotaGb: logDailyCapGb }
  }
}

resource vault 'Microsoft.KeyVault/vaults@2023-07-01' = {
  name: 'kv-${prefix}-${suffix}'
  location: location
  tags: tags
  properties: {
    tenantId: tenant().tenantId
    sku: { family: 'A', name: 'standard' }
    enableRbacAuthorization: true // permissions only through roles, no access policies
    enableSoftDelete: true
    softDeleteRetentionInDays: 7
    // Purge protection is deliberately NOT enabled: it cannot be switched off again and would block the clean-up after the review.
    publicNetworkAccess: 'Enabled' // the container apps read secrets over the public endpoint, authorised by role; see docs/cloud "Known limitations"
    networkAcls: { defaultAction: 'Allow', bypass: 'AzureServices' }
  }
}

resource storage 'Microsoft.Storage/storageAccounts@2023-05-01' = {
  name: take('st${prefix}${suffix}', 24)
  location: location
  tags: tags
  sku: { name: 'Standard_LRS' }
  kind: 'StorageV2'
  properties: {
    accessTier: 'Hot'
    allowBlobPublicAccess: false
    allowSharedKeyAccess: false // no account key exists to leak: only Entra ID tokens work
    minimumTlsVersion: 'TLS1_2'
    supportsHttpsTrafficOnly: true
    defaultToOAuthAuthentication: true
  }
}

resource blobService 'Microsoft.Storage/storageAccounts/blobServices@2023-05-01' = {
  parent: storage
  name: 'default'
}

resource modelsContainer 'Microsoft.Storage/storageAccounts/blobServices/containers@2023-05-01' = {
  parent: blobService
  name: 'models'
  properties: { publicAccess: 'None' }
}

// Datasets used on the deployed instance: the 1,000 held-out ABC spectra of the K1 / K4 measurement (infra/scripts/upload-datasets.sh,
// measure-kpi.sh). Only data whose licence allows redistribution go here; Kaggle ADC data (CC BY-NC 4.0, competition rules) never do.
resource datasetsContainer 'Microsoft.Storage/storageAccounts/blobServices/containers@2023-05-01' = {
  parent: blobService
  name: 'datasets'
  properties: { publicAccess: 'None' }
}

// --- identities ---------------------------------------------------------------------------------------------------

resource appIdentity 'Microsoft.ManagedIdentity/userAssignedIdentities@2023-01-31' = {
  name: 'id-${prefix}-app'
  location: location
  tags: tags
}

resource deployIdentity 'Microsoft.ManagedIdentity/userAssignedIdentities@2023-01-31' = {
  name: 'id-${prefix}-deploy'
  location: location
  tags: tags
}

// GitHub Actions presents a short-lived OIDC token; Azure accepts it only for these subjects. Credentials of one identity
// must be created one after the other, hence dependsOn.
resource federatedProduction 'Microsoft.ManagedIdentity/userAssignedIdentities/federatedIdentityCredentials@2023-01-31' = {
  parent: deployIdentity
  name: 'github-environment-${githubEnvironment}'
  properties: {
    issuer: 'https://token.actions.githubusercontent.com'
    subject: 'repo:${githubRepository}:environment:${githubEnvironment}'
    audiences: ['api://AzureADTokenExchange']
  }
}

resource federatedBranch 'Microsoft.ManagedIdentity/userAssignedIdentities/federatedIdentityCredentials@2023-01-31' = {
  parent: deployIdentity
  name: 'github-branch-${githubBranch}'
  dependsOn: [federatedProduction]
  properties: {
    issuer: 'https://token.actions.githubusercontent.com'
    subject: 'repo:${githubRepository}:ref:refs/heads/${githubBranch}'
    audiences: ['api://AzureADTokenExchange']
  }
}

// The same two trusts for the immutable subject that GitHub actually presents for this repository
// (repo:<owner>@<owner id>/<repo>@<repo id>:...). The names are those used by the manual fix of the first deployment, so a
// re-run updates them in place instead of creating a second credential with the same subject.
resource federatedProductionImmutable 'Microsoft.ManagedIdentity/userAssignedIdentities/federatedIdentityCredentials@2023-01-31' = if (!empty(githubSubjectRepository)) {
  parent: deployIdentity
  name: 'github-production-immutable'
  dependsOn: [federatedBranch]
  properties: {
    issuer: 'https://token.actions.githubusercontent.com'
    subject: 'repo:${githubSubjectRepository}:environment:${githubEnvironment}'
    audiences: ['api://AzureADTokenExchange']
  }
}

resource federatedBranchImmutable 'Microsoft.ManagedIdentity/userAssignedIdentities/federatedIdentityCredentials@2023-01-31' = if (!empty(githubSubjectRepository)) {
  parent: deployIdentity
  name: 'github-main-immutable'
  dependsOn: [federatedProductionImmutable]
  properties: {
    issuer: 'https://token.actions.githubusercontent.com'
    subject: 'repo:${githubSubjectRepository}:ref:refs/heads/${githubBranch}'
    audiences: ['api://AzureADTokenExchange']
  }
}

// --- role assignments (least privilege) -----------------------------------------------------------------------------

// The apps: read secrets of this vault and read blobs of this storage account. Nothing else, nowhere else.
resource appReadsSecrets 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  scope: vault
  name: guid(vault.id, appIdentity.id, roles.keyVaultSecretsUser)
  properties: {
    principalId: appIdentity.properties.principalId
    principalType: 'ServicePrincipal'
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', roles.keyVaultSecretsUser)
  }
}

resource appReadsModels 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  scope: storage
  name: guid(storage.id, appIdentity.id, roles.storageBlobDataReader)
  properties: {
    principalId: appIdentity.properties.principalId
    principalType: 'ServicePrincipal'
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', roles.storageBlobDataReader)
  }
}

// The deployment: Contributor on THIS resource group only (it cannot assign roles, touch other groups or the subscription),
// read secrets (the database administrator password for the first-time setup), and upload a new model version.
resource deployContributor 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  name: guid(resourceGroup().id, deployIdentity.id, roles.contributor)
  properties: {
    principalId: deployIdentity.properties.principalId
    principalType: 'ServicePrincipal'
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', roles.contributor)
  }
}

resource deployReadsSecrets 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  scope: vault
  name: guid(vault.id, deployIdentity.id, roles.keyVaultSecretsUser)
  properties: {
    principalId: deployIdentity.properties.principalId
    principalType: 'ServicePrincipal'
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', roles.keyVaultSecretsUser)
  }
}

resource deployWritesModels 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  scope: storage
  name: guid(storage.id, deployIdentity.id, roles.storageBlobDataContributor)
  properties: {
    principalId: deployIdentity.properties.principalId
    principalType: 'ServicePrincipal'
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', roles.storageBlobDataContributor)
  }
}

// The person who bootstraps: writes the secrets and uploads the first model.
resource operatorWritesSecrets 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  scope: vault
  name: guid(vault.id, operatorObjectId, roles.keyVaultSecretsOfficer)
  properties: {
    principalId: operatorObjectId
    principalType: 'User'
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', roles.keyVaultSecretsOfficer)
  }
}

resource operatorWritesModels 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  scope: storage
  name: guid(storage.id, operatorObjectId, roles.storageBlobDataContributor)
  properties: {
    principalId: operatorObjectId
    principalType: 'User'
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', roles.storageBlobDataContributor)
  }
}

// --- outputs: names and ids, never secrets ---------------------------------------------------------------------------
output keyVaultName string = vault.name
output keyVaultUri string = vault.properties.vaultUri
output storageAccountName string = storage.name
output modelsContainerName string = modelsContainer.name
output datasetsContainerName string = datasetsContainer.name
output logAnalyticsName string = logs.name
output appIdentityName string = appIdentity.name
output appIdentityClientId string = appIdentity.properties.clientId
output deployIdentityName string = deployIdentity.name
output deployIdentityClientId string = deployIdentity.properties.clientId
output tenantId string = tenant().tenantId
