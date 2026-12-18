#!/bin/bash
# Set-up of the Azure side, run by the student (Owner of the subscription) after `az login`, once per resource group (again after teardown.sh):
#   registers the resource providers, creates the resource group, deploys infra/foundation.bicep (Key Vault, Storage,
#   Log Analytics, the two managed identities with their roles and the GitHub OIDC trust), generates the random secrets of the
#   platform INTO Key Vault (the values are never printed, never written to the repository), uploads the model artifact and
#   prints the GitHub settings to create.   Safe to run again: existing secrets and the existing model blob are kept.
#
#   bash infra/scripts/bootstrap.sh
#   EXO_RG=rg-exo EXO_LOCATION=westeurope GITHUB_REPOSITORY=owner/name bash infra/scripts/bootstrap.sh
# The Gemini API key of the AI assistant is the one secret that is not generated: the script asks for it (typing is not shown) or
# reads it from the file named by EXO_GEMINI_KEY_FILE, and stores it in Key Vault as gemini-api-key. Asked only when the vault
# does not have it yet; a new key is written later with  az keyvault secret set --vault-name <vault> -n gemini-api-key --file <file>.
# Needs: az (logged in), node (secret generation), sha256sum. Works in Azure Cloud Shell, Linux, macOS and Git Bash.
# shellcheck source=lib.sh
. "$(dirname "$0")/lib.sh"
need node; need sha256sum
REPO=${GITHUB_REPOSITORY:-aleksandr-krichevtsov/exo-retrieval-platform}
MODEL_FILE=${MODEL_FILE:-$REPO_ROOT/services/inference/models/surrogate-abc-v1.npz}
MODEL_BLOB=${MODEL_BLOB:-surrogate-abc-v1.npz}
[ -f "$MODEL_FILE" ] || die "model file not found: $MODEL_FILE"

SECRETS="pg-admin-password exo-admin-password identity-app-password catalog-app-password retrieval-app-password registry-app-password readonly-password jwt-secret internal-token rabbitmq-password redis-password analytics-anon-salt"

log "1/7 account"
SUB=$("$AZ" account show --query id -o tsv) || die "not logged in: run  az login"
TENANT=$("$AZ" account show --query tenantId -o tsv)
OPERATOR=$("$AZ" ad signed-in-user show --query id -o tsv) || die "cannot read the signed-in user (needed to give you the Key Vault role)"
log "    subscription $SUB, group $RG, region $LOCATION"

log "2/7 resource providers (a new subscription has most of them unregistered)"
for p in Microsoft.App Microsoft.OperationalInsights Microsoft.DBforPostgreSQL Microsoft.KeyVault Microsoft.Storage Microsoft.ManagedIdentity Microsoft.Network Microsoft.Insights Microsoft.Consumption; do
  "$AZ" provider register -n "$p" --wait >/dev/null
done

log "3/7 resource group"
"$AZ" group create -n "$RG" -l "$LOCATION" --tags project=exo-retrieval-platform purpose=diploma-demo -o none

log "4/7 foundation (Key Vault, Storage, Log Analytics, identities, roles, GitHub OIDC trust)"
# GitHub presents the immutable OIDC subject repo:<owner>@<owner id>/<repo>@<repo id>:... for repositories created after
# 15 July 2026. EXO_GITHUB_SUBJECT=<owner>@<id>/<repo>@<id> sets it by hand; otherwise the two IDs come from the public GitHub API.
SUBJECT_REPO=${EXO_GITHUB_SUBJECT:-}
if [ -z "$SUBJECT_REPO" ]; then
  SUBJECT_REPO=$(curl -fsS --max-time 15 "https://api.github.com/repos/$REPO" 2>/dev/null \
    | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{try{const r=JSON.parse(s);if(r.id&&r.owner&&r.owner.id)process.stdout.write(`${r.owner.login}@${r.owner.id}/${r.name}@${r.id}`)}catch{}})' || true)
fi
if [ -n "$SUBJECT_REPO" ]; then log "    OIDC subject also trusted in its immutable form: repo:$SUBJECT_REPO:..."
else log "    WARNING: the repository IDs could not be read from api.github.com; only name-based OIDC subjects are trusted (set EXO_GITHUB_SUBJECT=<owner>@<id>/<repo>@<id> and run again if azure/login reports AADSTS700213)"; fi
"$AZ" deployment group create -g "$RG" -n foundation -f "$(azpath "$INFRA_DIR/foundation.bicep")" \
  -p location="$LOCATION" githubRepository="$REPO" githubSubjectRepository="$SUBJECT_REPO" operatorObjectId="$OPERATOR" -o none
KV=$(foundation_output keyVaultName); ST=$(foundation_output storageAccountName)
DEPLOY_CLIENT=$(foundation_output deployIdentityClientId)

log "5/7 secrets into Key Vault $KV (role assignments can need a minute to take effect: retrying)"
TMP=$(mktemp); trap 'rm -f "$TMP"' EXIT; chmod 600 "$TMP"
random_hex() { node -e "process.stdout.write(require('crypto').randomBytes(24).toString('hex'))"; }
# The Gemini key (not generated): from EXO_GEMINI_KEY_FILE or typed at a hidden prompt. Read BEFORE anything is written, so a
# missing key stops the script while nothing has changed in the vault yet.
gemini_from() {
  if [ -n "${EXO_GEMINI_KEY_FILE:-}" ]; then
    [ -r "$EXO_GEMINI_KEY_FILE" ] || die "EXO_GEMINI_KEY_FILE=$EXO_GEMINI_KEY_FILE cannot be read"
    tr -d '\r\n \t' < "$EXO_GEMINI_KEY_FILE"
  elif [ -t 0 ]; then
    local k=""; read -r -s -p "Gemini API key of the assistant (Google AI Studio; typing is not shown): " k || true; echo >&2; printf '%s' "$k"
  fi
}
vault_has() { # 0 = the secret exists, 1 = it certainly does not; dies when the vault cannot be listed
  local s=$1 found="" try
  for try in 1 2 3 4 5 6 7 8; do
    if found=$("$AZ" keyvault secret list --vault-name "$KV" --query "[?name=='$s'].name | [0]" -o tsv 2>/dev/null); then break; fi
    [ "$try" = 8 ] && die "cannot list the secrets of $KV (is the role 'Key Vault Secrets Officer' assigned to you yet?)"
    sleep 15
  done
  [ -n "$found" ]
}
GEMINI_NEEDED=""
if ! vault_has gemini-api-key; then
  GEMINI_NEEDED=1
  gemini_from > "$TMP"
  [ -s "$TMP" ] || die "no Gemini API key: run in a terminal (it asks for the key) or set EXO_GEMINI_KEY_FILE=<file with the key>"
  cp "$TMP" "$TMP.gemini"; chmod 600 "$TMP.gemini"; : > "$TMP"
  trap 'rm -f "$TMP" "$TMP.gemini"' EXIT
fi
for s in $SECRETS; do
  # Only a certain "does not exist" may lead to a write: a failed lookup (no permission yet, network) must not create a NEW version
  # of a secret that exists (the database password would then differ from the one the server has).
  found=""
  for try in 1 2 3 4 5 6 7 8; do
    if found=$("$AZ" keyvault secret list --vault-name "$KV" --query "[?name=='$s'].name | [0]" -o tsv 2>/dev/null); then break; fi
    [ "$try" = 8 ] && die "cannot list the secrets of $KV (is the role 'Key Vault Secrets Officer' assigned to you yet?)"
    sleep 15
  done
  if [ -n "$found" ]; then log "    $s: exists, kept"; continue; fi
  v=$(random_hex); [ "$s" = pg-admin-password ] && v="Aa1-$v"   # the server demands three character classes
  printf '%s' "$v" > "$TMP"
  for try in 1 2 3 4 5 6 7 8; do
    if "$AZ" keyvault secret set --vault-name "$KV" -n "$s" --file "$(azpath "$TMP")" --encoding utf-8 -o none 2>/dev/null; then log "    $s: created"; break; fi
    [ "$try" = 8 ] && die "cannot write secret $s to $KV (is the role 'Key Vault Secrets Officer' assigned to you yet?)"
    sleep 15
  done
done
if [ -n "$GEMINI_NEEDED" ]; then
  for try in 1 2 3 4 5 6 7 8; do
    if "$AZ" keyvault secret set --vault-name "$KV" -n gemini-api-key --file "$(azpath "$TMP.gemini")" --encoding utf-8 -o none 2>/dev/null; then log "    gemini-api-key: stored"; break; fi
    [ "$try" = 8 ] && die "cannot write secret gemini-api-key to $KV"
    sleep 15
  done
  : > "$TMP.gemini"; rm -f "$TMP.gemini"
else
  log "    gemini-api-key: exists, kept"
fi
: > "$TMP"

log "6/7 model artifact into Blob Storage"
SHA=$(sha256sum "$MODEL_FILE" | cut -d' ' -f1)
for try in 1 2 3 4 5 6 7 8; do
  if "$AZ" storage blob upload --account-name "$ST" --container-name models --name "$MODEL_BLOB" --file "$(azpath "$MODEL_FILE")" \
       --auth-mode login --overwrite -o none 2>/dev/null; then break; fi
  [ "$try" = 8 ] && die "cannot upload the model to $ST (role 'Storage Blob Data Contributor' not active yet?)"
  sleep 15
done
log "    uploaded $MODEL_BLOB, SHA-256 $SHA"

log "7/7 done. Create these settings in GitHub (repository -> Settings -> Secrets and variables -> Actions)."
cat <<OUT

  Secrets (tab "Secrets"; they are identifiers, not passwords: with OIDC no cloud password exists, but the official sample of
  azure/login keeps them as secrets and so do we):
    AZURE_CLIENT_ID        $DEPLOY_CLIENT
    AZURE_TENANT_ID        $TENANT
    AZURE_SUBSCRIPTION_ID  $SUB

  Variables (tab "Variables"):
    EXO_RG                 $RG
    EXO_MODEL_SHA256       $SHA
    EXO_ALERT_EMAIL        <your e-mail for the alerts>
  Optional variables: EXO_BUDGET (monthly budget in the subscription currency, 0 = none), EXO_PG_SSLMODE (require | no-verify).

  and a GitHub Environment named  production  (Settings -> Environments) with yourself as required reviewer.
Next: docs/cloud/README.md, section "Deployment", step "first deployment".
OUT
