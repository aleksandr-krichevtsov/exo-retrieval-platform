#!/bin/bash
# Deletes EVERYTHING the platform created in Azure (the resource group and so every resource in it), then purges the soft-deleted
# Key Vault so that the name is free and nothing is left that could cost money. Run it after each evaluation window (docs/cloud/README.md,
# "Operating schedule"). The GitHub variables and the environment are not touched: remove them by hand if the repository stays public.
#   bash infra/scripts/teardown.sh            asks you to type the name of the group
# shellcheck source=lib.sh
. "$(dirname "$0")/lib.sh"
KV=$(foundation_output keyVaultName 2>/dev/null || true)
LOCATION_OF_VAULT=$("$AZ" group show -n "$RG" --query location -o tsv 2>/dev/null || true)
echo "This deletes resource group '$RG' with ALL resources in it (database, secrets, storage, logs, apps). It cannot be undone."
if [ "${TEARDOWN_CONFIRM:-}" != "$RG" ]; then read -r -p "Type the name of the group to confirm: " answer; [ "$answer" = "$RG" ] || die "not confirmed"; fi
"$AZ" group delete -n "$RG" --yes
log "group $RG deleted"
if [ -n "$KV" ]; then
  "$AZ" keyvault purge --name "$KV" --location "$LOCATION_OF_VAULT" 2>/dev/null && log "Key Vault $KV purged" || log "Key Vault $KV: nothing to purge or already purged"
fi
"$AZ" group exists -n "$RG" | grep -qi false && log "check: group $RG no longer exists" || die "group $RG still exists"
echo "Remaining by hand: the budget (if you created one outside the group) and, in GitHub, the variables AZURE_* / EXO_* and the environment 'production'."
