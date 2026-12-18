#!/bin/bash
# Lists the regions where BOTH Azure Container Apps and a PostgreSQL Burstable B1ms server are offered to this subscription,
# in the order of preference. Student subscriptions are often limited to a few regions; use the first one that bootstrap.sh accepts.
#   bash infra/scripts/pick-region.sh            then:  EXO_LOCATION=<region> bash infra/scripts/bootstrap.sh
# shellcheck source=lib.sh
. "$(dirname "$0")/lib.sh"
CANDIDATES=${CANDIDATES:-"westeurope northeurope swedencentral germanywestcentral francecentral polandcentral italynorth norwayeast uksouth switzerlandnorth spaincentral"}
norm() { tr 'A-Z' 'a-z' | tr -d ' '; }
APP_REGIONS=$("$AZ" provider show -n Microsoft.App --query "resourceTypes[?resourceType=='managedEnvironments'].locations | [0]" -o tsv | tr '\t' '\n' | norm)
found=0
for r in $CANDIDATES; do
  echo "$APP_REGIONS" | grep -qx "$r" || { echo "skip  $r  (Container Apps not offered)"; continue; }
  skus=$("$AZ" postgres flexible-server list-skus -l "$r" -o json 2>/dev/null || true)   # captured first: grep -q on a pipe can end it with SIGPIPE
  if grep -q '"Standard_B1ms"' <<< "$skus"; then
    echo "OK    $r"; found=$((found+1))
  else
    echo "skip  $r  (PostgreSQL Standard_B1ms not available to this subscription there)"
  fi
done
[ "$found" -gt 0 ] || die "no candidate region offers both services; check the subscription offer and the allowed-locations policy"
echo "Note: OK means both services are listed for the region. A region may still refuse NEW subscriptions ('RequestDisallowedByAzure ... not accepting new customers'): then delete the empty group (az group delete -n \${EXO_RG:-rg-exo} --yes) and run bootstrap.sh with the next OK region."
