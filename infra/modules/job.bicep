// A manually started Azure Container Apps Job: runs to completion and stops (database setup, migrations, seed, promotion).
// Jobs are billed only while they run. They read their secrets from Key Vault with the same managed identity as the apps.

param name string
param location string
param tags object = {}
param environmentId string
param identityId string
param image string
@description('Replaces the CMD of the image (its ENTRYPOINT, which reads secret files, is kept).')
param args array
param env array = []
@description('[{ name: <Key Vault secret>, envVar: <variable> }]')
param secrets array = []
param keyVaultUri string
param timeoutSeconds int = 600

resource job 'Microsoft.App/jobs@2024-03-01' = {
  name: name
  location: location
  tags: tags
  identity: {
    type: 'UserAssigned'
    userAssignedIdentities: { '${identityId}': {} }
  }
  properties: {
    environmentId: environmentId
    workloadProfileName: 'Consumption'
    configuration: {
      triggerType: 'Manual'
      replicaTimeout: timeoutSeconds
      replicaRetryLimit: 0 // a failed migration is not repeated blindly: the pipeline reads the failure and stops
      manualTriggerConfig: { parallelism: 1, replicaCompletionCount: 1 }
      secrets: [for s in secrets: {
        name: s.name
        keyVaultUrl: '${keyVaultUri}secrets/${s.name}'
        identity: identityId
      }]
    }
    template: {
      containers: [
        {
          name: name
          image: image
          args: args
          resources: { cpu: json('0.25'), memory: '0.5Gi' }
          env: concat(env, map(secrets, s => { name: s.envVar, secretRef: s.name }))
        }
      ]
    }
  }
}

output name string = job.name
