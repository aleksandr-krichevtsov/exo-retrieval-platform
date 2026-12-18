// One Azure Container App. All the apps of the platform are built from this module so that they share the same
// hardening, identity, probes and secret handling; main.bicep only says what differs.

param name string
param location string
param tags object = {}
param environmentId string

@description('Resource id of the user-assigned managed identity that reads Key Vault (and Blob Storage in the inference app).')
param identityId string
@description('Client id of that identity. The inference app needs it to ask the identity endpoint for a Storage token.')
param identityClientId string

param image string

@description('Container port that receives traffic. 0 = the app has no ingress (nothing can call it; a background worker).')
param targetPort int = 0
@description('true: reachable from the internet (HTTPS, platform-managed certificate). false: reachable only from inside the environment.')
param external bool = false
@allowed(['http', 'tcp'])
param transport string = 'http'
@description('TCP ingress only: the port other apps of the environment use.')
param exposedPort int = 0
@description('Internal http apps are called as http://<name> inside the environment; false would redirect that to https and break the call. Default: true for internal apps, false for the public one (HTTP is redirected to HTTPS).')
param allowInsecure bool = !external

@description('Consumption profile combinations: 0.25 vCPU / 0.5Gi, 0.5 / 1.0Gi, 0.75 / 1.5Gi, 1.0 / 2.0Gi.')
param cpu string = '0.25'
param memory string = '0.5Gi'
param minReplicas int = 1
param maxReplicas int = 1
@description('Add replicas when one replica gets more than this many concurrent HTTP requests. 0 = no scale rule.')
param httpConcurrency int = 0

param command array = []
param args array = []

@description('Plain environment variables: [{ name, value }]. Never put a secret here.')
param env array = []
@description('Secrets: [{ name: <name of the Key Vault secret>, envVar: <variable that receives it> }]. Each is a Key Vault reference read with the managed identity.')
param secrets array = []
param keyVaultUri string

@description('Probes of the container, in the Container Apps format.')
param probes array = []
param terminationGraceSeconds int = 30

var hasIngress = targetPort > 0

resource app 'Microsoft.App/containerApps@2024-03-01' = {
  name: name
  location: location
  tags: tags
  identity: {
    type: 'UserAssigned'
    userAssignedIdentities: { '${identityId}': {} }
  }
  properties: {
    managedEnvironmentId: environmentId
    workloadProfileName: 'Consumption'
    configuration: {
      activeRevisionsMode: 'Single' // a new revision replaces the old one only when it is healthy; the old one keeps serving until then
      maxInactiveRevisions: 3
      secrets: [for s in secrets: {
        name: s.name // the name of a Container Apps secret allows lower-case letters, digits and "-": the same as the Key Vault name
        keyVaultUrl: '${keyVaultUri}secrets/${s.name}'
        identity: identityId
      }]
      // No property is sent as null: the Container Apps API refused the TCP apps (rabbitmq, redis) with "Invalid request body ...
      // Does not conform to Container App schema" when allowInsecure was null (first real deployment, 18.12.2026). A TCP app gets
      // exposedPort, an HTTP app gets allowInsecure, and neither gets the other.
      ingress: hasIngress ? union({
        external: external
        targetPort: targetPort
        transport: transport
        traffic: [{ latestRevision: true, weight: 100 }]
      }, transport == 'tcp' ? { exposedPort: exposedPort } : { allowInsecure: allowInsecure }) : null
    }
    template: {
      terminationGracePeriodSeconds: terminationGraceSeconds
      containers: [
        {
          name: name
          image: image
          command: empty(command) ? null : command
          args: empty(args) ? null : args
          resources: { cpu: json(cpu), memory: memory }
          env: concat(env, map(secrets, s => { name: s.envVar, secretRef: s.name }), [
            { name: 'AZURE_CLIENT_ID', value: identityClientId }
          ])
          probes: probes
        }
      ]
      scale: {
        minReplicas: minReplicas
        maxReplicas: maxReplicas
        rules: httpConcurrency > 0 ? [
          { name: 'http', http: { metadata: { concurrentRequests: string(httpConcurrency) } } }
        ] : []
      }
    }
  }
}

output name string = app.name
output fqdn string = hasIngress ? app.properties.configuration.ingress.fqdn : ''
output latestRevision string = app.properties.latestRevisionName
