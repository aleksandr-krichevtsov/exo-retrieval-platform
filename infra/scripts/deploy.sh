#!/bin/bash
# The deployment sequence. GitHub Actions (.github/workflows/cd.yml) and the student call the same script, so what the pipeline
# does can be repeated by hand and tested without the pipeline.
#
#   deploy.sh plan <tag>        validate main.bicep and show what would change (az deployment group what-if); changes nothing
#   deploy.sh previous-tag      the image tag that runs now (empty before the first deployment): the target of a rollback
#   deploy.sh release <tag>     migrate-then-deploy, with checks (see below)
#   deploy.sh apps <tag>        only the apps (used by release and by rollback)
#   deploy.sh verify <tag>      every app runs the tag, its latest revision is ready and healthy; then the smoke test
#   deploy.sh first <tag>       the first deployment ever: infrastructure, database setup, migrations, seed, apps
#
# release = 1. infrastructure + jobs with the new tag (deployApps=false: the running apps are not touched)
#           2. job exo-migrate (SQL migrations as exo_admin); a failure stops here, the old apps keep running
#           3. the apps with the new tag (Single revision mode: the old revision keeps serving until the new one is ready)
#           4. verify; when the apps deployment or the verification fails, the previous tag is deployed again (rollback) and the script exits with an error
#
# Settings (environment): EXO_RG, IMAGE_REPOSITORY (default ghcr.io/aleksandr-krichevtsov, lower case), EXO_MODEL_SHA256,
# EXO_ALERT_EMAIL, EXO_BUDGET (0 = none), EXO_PG_SSLMODE (require | no-verify), EXO_INFERENCE_CPU (0.25 | 0.5 | 0.75 | 1.0, default 0.25),
# SMOKE_FULL (1 = also run the end-to-end check through the public URL).
# shellcheck source=lib.sh
. "$(dirname "$0")/lib.sh"
need node
IMAGE_REPOSITORY=$(printf %s "${IMAGE_REPOSITORY:-ghcr.io/aleksandr-krichevtsov}" | tr 'A-Z' 'a-z')   # registry names are lower case
cmd=${1:-}; tag=${2:-}
TAG_RE='^[A-Za-z0-9_][A-Za-z0-9_.-]{0,127}$'
case "${EXO_INFERENCE_CPU:-0.25}" in 0.25|0.5|0.75|1.0) ;; *) die "EXO_INFERENCE_CPU must be 0.25, 0.5, 0.75 or 1.0" ;; esac
[ -n "$cmd" ] || die "usage: deploy.sh plan|previous-tag|release|apps|verify|first <tag>"
if [ "$cmd" != previous-tag ]; then
  [[ "$tag" =~ $TAG_RE ]] || die "image tag '$tag' is not a valid tag"
fi

# bicep_deploy <deployment name> <deployApps true|false> <tag> [what-if]
bicep_deploy() {
  local name=$1 apps=$2 t=$3 mode=${4:-create}
  local kv pw params
  kv=$(foundation_output keyVaultName)
  pw=$("$AZ" keyvault secret show --vault-name "$kv" -n pg-admin-password --query value -o tsv)
  [ -n "$pw" ] || die "secret pg-admin-password is empty or unreadable in $kv"
  mask "$pw"
  params=$(mktemp); trap 'rm -f "$params"' RETURN; chmod 600 "$params"   # a file, so the password is not on a command line
  PGW="$pw" node -e 'process.stdout.write(JSON.stringify({"$schema":"https://schema.management.azure.com/schemas/2019-04-01/deploymentParameters.json#","contentVersion":"1.0.0.0","parameters":{pgAdminPassword:{value:process.env.PGW}}}))' > "$params"
  local common=(-g "$RG" -n "$name" -f "$(azpath "$INFRA_DIR/main.bicep")" --parameters "@$(azpath "$params")"
    imageTag="$t" deployApps="$apps" imageRepository="$IMAGE_REPOSITORY"
    keyVaultName="$kv" storageAccountName="$(foundation_output storageAccountName)"
    logAnalyticsName="$(foundation_output logAnalyticsName)" appIdentityName="$(foundation_output appIdentityName)"
    modelSha256="${EXO_MODEL_SHA256:-}" pgSslMode="${EXO_PG_SSLMODE:-require}" alertEmail="${EXO_ALERT_EMAIL:-}" budgetAmount="${EXO_BUDGET:-0}" inferenceCpu="${EXO_INFERENCE_CPU:-0.25}")
  if [ "$mode" = what-if ]; then
    "$AZ" deployment group what-if "${common[@]}" --result-format ResourceIdOnly
  else
    "$AZ" deployment group create "${common[@]}" --query properties.provisioningState -o tsv
  fi
}

previous_tag() {
  local image
  image=$("$AZ" containerapp show -g "$RG" -n web --query "properties.template.containers[0].image" -o tsv 2>/dev/null || true)
  [ -n "$image" ] && echo "${image##*:}" || true
}

verify() {
  local t=$1 app latest ready image health rc=0
  for app in $APPS; do
    for _ in $(seq 1 "$VERIFY_TRIES"); do
      latest=$("$AZ" containerapp show -g "$RG" -n "$app" --query properties.latestRevisionName -o tsv)
      ready=$("$AZ" containerapp show -g "$RG" -n "$app" --query properties.latestReadyRevisionName -o tsv)
      image=$("$AZ" containerapp show -g "$RG" -n "$app" --query "properties.template.containers[0].image" -o tsv)
      health=$("$AZ" containerapp revision show -g "$RG" -n "$app" --revision "$latest" --query properties.healthState -o tsv 2>/dev/null || true)
      case "$app" in rabbitmq|redis) want_tag=1 ;; *) want_tag=0 ;; esac
      if [ "$latest" = "$ready" ] && [ "$health" = Healthy ] && { [ "$want_tag" = 1 ] || [ "${image##*:}" = "$t" ]; }; then
        log "app $app: revision $latest ready and healthy ($image)"; continue 2
      fi
      sleep "$POLL"
    done
    log "app $app: NOT healthy after $((VERIFY_TRIES * 10)) s (latest=$latest ready=$ready health=${health:-?} image=$image)"; rc=1
  done
  [ "$rc" = 0 ] || return 1
  local url
  url="https://$("$AZ" containerapp show -g "$RG" -n web --query properties.configuration.ingress.fqdn -o tsv)"
  log "smoke test of $url"
  SMOKE_FULL=${SMOKE_FULL:-1} bash "${SMOKE_SCRIPT:-$INFRA_DIR/scripts/smoke-test.sh}" "$url"
}

case "$cmd" in
  plan)         bicep_deploy "plan-${tag:0:20}" true "$tag" what-if ;;
  previous-tag) previous_tag ;;
  apps)         bicep_deploy "apps-${tag:0:20}" true "$tag" ;;
  verify)       verify "$tag" ;;
  first)
    bicep_deploy "stage1-${tag:0:20}" false "$tag"
    for j in exo-dbinit exo-migrate exo-seed; do run_job "$j" || die "job $j failed: the apps are NOT deployed"; done
    bicep_deploy "apps-${tag:0:20}" true "$tag"
    verify "$tag" ;;
  release)
    prev=$(previous_tag)
    log "release $tag (running now: ${prev:-nothing})"
    bicep_deploy "stage1-${tag:0:20}" false "$tag"
    run_job exo-migrate || die "migration failed: the apps keep running the previous version (${prev:-none}); fix the migration and release again"
    if ! { bicep_deploy "apps-${tag:0:20}" true "$tag" && verify "$tag"; }; then   # a failed apps deployment is rolled back too
      if [ -n "$prev" ] && [ "$prev" != "$tag" ]; then
        log "verification FAILED: rolling back to $prev"
        bicep_deploy "rollback-${prev:0:20}" true "$prev"
        verify "$prev" && log "rollback to $prev succeeded" || log "rollback to $prev did not verify either: look at the logs"
      else
        log "verification FAILED and there is no previous version to roll back to"
      fi
      exit 1
    fi
    log "release $tag deployed and verified" ;;
  *) die "unknown command '$cmd'" ;;
esac
