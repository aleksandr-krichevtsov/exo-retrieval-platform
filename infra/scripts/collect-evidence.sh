#!/bin/bash
# Collects READ-ONLY facts about the deployment into one text file for the criterion documentation: what exists, how it is
# configured, who has which role, which alerts exist, whether logs arrive. Subscription and tenant ids and the object ids of
# identities are replaced by <guid>, e-mail addresses (role assignments show the user name; a guest account's name
# contains '#', as in name_mail.com#EXT#@tenant.onmicrosoft.com) by <email>; no secret value is ever read.
#   bash infra/scripts/collect-evidence.sh > docs/cloud/evidence/azure-resources-$(date -u +%F).txt
# shellcheck source=lib.sh
. "$(dirname "$0")/lib.sh"
redact() { sed -E 's/[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}/<guid>/g; s/[A-Za-z0-9._%+#-]+@[A-Za-z0-9.-]+/<email>/g'; }
section() { echo; echo "=== $1"; shift; "$@" 2>&1 || echo "(command failed: $*)"; }
{
echo "Evidence collected $(date -u +%FT%TZ) for resource group $RG"
section "resources in the group" "$AZ" resource list -g "$RG" --query "[].{name:name,type:type,location:location}" -o table
section "container apps: image, replicas, ingress, identity" "$AZ" containerapp list -g "$RG" \
  --query "[].{name:name,image:properties.template.containers[0].image,cpu:properties.template.containers[0].resources.cpu,memory:properties.template.containers[0].resources.memory,min:properties.template.scale.minReplicas,max:properties.template.scale.maxReplicas,external:properties.configuration.ingress.external,port:properties.configuration.ingress.targetPort,revisions:properties.configuration.activeRevisionsMode}" -o table
echo; echo "=== revision health (latest revision of every app)"
for a in $APPS; do
  rev=$("$AZ" containerapp show -g "$RG" -n "$a" --query properties.latestRevisionName -o tsv 2>&1 || true)
  echo "$a  $rev  $("$AZ" containerapp revision show -g "$RG" -n "$a" --revision "$rev" --query '[properties.healthState, properties.runningState, properties.replicas]' -o tsv 2>&1 | tr '\n' ' ' || true)"
done
section "jobs" "$AZ" containerapp job list -g "$RG" --query "[].{name:name,trigger:properties.configuration.triggerType,image:properties.template.containers[0].image}" -o table
section "which secrets the apps read (names of Key Vault references, no values)" "$AZ" containerapp show -g "$RG" -n retrieval --query "properties.configuration.secrets[].{name:name,keyVaultUrl:keyVaultUrl}" -o table
section "PostgreSQL: size, version, network, backup, high availability" "$AZ" postgres flexible-server list -g "$RG" \
  --query "[].{name:name,sku:sku.name,tier:sku.tier,version:version,storageGb:storage.storageSizeGb,publicAccess:network.publicNetworkAccess,backupDays:backup.backupRetentionDays,ha:highAvailability.mode,state:state}" -o table
section "Key Vault: permission model and soft delete" "$AZ" keyvault list -g "$RG" --query "[].{name:name,rbac:properties.enableRbacAuthorization,softDelete:properties.enableSoftDelete,purgeProtection:properties.enablePurgeProtection}" -o table
section "Storage: no shared key, no public blob access" "$AZ" storage account list -g "$RG" --query "[].{name:name,sharedKey:allowSharedKeyAccess,publicBlob:allowBlobPublicAccess,minTls:minimumTlsVersion,https:enableHttpsTrafficOnly}" -o table
section "role assignments in the group (who may do what)" "$AZ" role assignment list -g "$RG" --include-inherited --query "[].{principal:principalName,type:principalType,role:roleDefinitionName,scope:scope}" -o table
section "managed identities" "$AZ" identity list -g "$RG" --query "[].{name:name}" -o table
section "alert rules" "$AZ" monitor metrics alert list -g "$RG" --query "[].{name:name,enabled:enabled,severity:severity,description:description}" -o table
section "Log Analytics: containers' log lines in the last 24 h" "$AZ" monitor log-analytics query -w "$("$AZ" monitor log-analytics workspace list -g "$RG" --query '[0].customerId' -o tsv)" \
  --analytics-query "ContainerAppConsoleLogs_CL | where TimeGenerated > ago(24h) | summarize lines=count() by ContainerAppName_s | order by lines desc" -o table
} | redact
