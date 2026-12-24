#!/bin/bash
# Shared by the scripts of infra/scripts. Sourced, never run. All settings come from the environment (nothing is hard-coded
# except defaults), and the Azure CLI is called through $AZ so that the tests can put a fake one in its place.
#
#   EXO_RG          resource group (default rg-exo)             EXO_LOCATION  region of the group (default westeurope)
#   AZ              the Azure CLI command (default az)         EXO_NO_COLOR  set to 1 for plain logs
# shellcheck disable=SC2034  # the variables are used by the scripts that source this file
set -euo pipefail
export MSYS_NO_PATHCONV=1   # Git Bash on Windows must not turn "/subscriptions/..." into "C:/Program Files/Git/subscriptions/..."
AZ=${AZ:-az}
# The Azure CLI on Windows ends every line of its output with CR LF, and the CR would stay inside every captured value (a
# resource name, a revision, a sha-256). Under Git Bash (cygpath exists there) every call therefore goes through a filter.
# AZ_BIN keeps the real command, so that a script started by another script does not wrap the wrapper.
az_without_cr() { "$AZ_BIN" "$@" | tr -d '\r'; }
if command -v cygpath >/dev/null 2>&1; then
  [ "$AZ" = az_without_cr ] || AZ_BIN=$AZ
  export AZ_BIN
  AZ=az_without_cr
fi
RG=${EXO_RG:-rg-exo}
LOCATION=${EXO_LOCATION:-westeurope}
INFRA_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
REPO_ROOT="$(cd "$INFRA_DIR/.." && pwd)"
POLL=${EXO_POLL_SECONDS:-10}          # seconds between two checks of a job or an app (tests set 0)
VERIFY_TRIES=${EXO_VERIFY_TRIES:-40}  # checks per app before it is declared unhealthy (40 x 10 s = 400 s)
APPS="rabbitmq redis identity catalog retrieval registry analytics inference assistant gateway web"   # start order is irrelevant: probes gate traffic

log() { echo "[$(date -u +%H:%M:%S)] $*"; }
die() { echo "ERROR: $*" >&2; exit 1; }
need() { command -v "$1" >/dev/null 2>&1 || die "'$1' is required but was not found on PATH"; }
mask() { [ -n "${GITHUB_ACTIONS:-}" ] && echo "::add-mask::$1" || true; }
# A file path as a native Windows program needs it. On Git Bash (Windows) `az` and `node` are Windows programs and
# MSYS_NO_PATHCONV=1 (above) stops Git Bash from converting arguments, so every FILE given to them goes through this
# (cygpath -w: /c/x -> C:\x).
# Elsewhere (Linux, macOS, Cloud Shell, the CI runner) there is no cygpath and the path is passed unchanged.
# EXO_AZPATH=off passes paths unchanged even where cygpath exists (used by the tests).
azpath() { if [ "${EXO_AZPATH:-auto}" != off ] && command -v cygpath >/dev/null 2>&1; then cygpath -w "$1"; else printf '%s' "$1"; fi; }

# A value of the foundation deployment (outputs of infra/foundation.bicep): foundation_output keyVaultName
foundation_output() {
  "$AZ" deployment group show -g "$RG" -n foundation --query "properties.outputs.$1.value" -o tsv
}

# Waits until a Container Apps job execution ends: wait_job <job> <execution> [timeout seconds]. Returns 0 only for Succeeded.
wait_job() {
  local job=$1 exec=$2 timeout=${3:-900} waited=0 status=""
  while [ "$waited" -lt "$timeout" ]; do
    status=$("$AZ" containerapp job execution list -g "$RG" -n "$job" --query "[?name=='$exec'].properties.status | [0]" -o tsv 2>/dev/null || true)
    case "$status" in
      Succeeded) log "job $job: $exec Succeeded"; return 0 ;;
      Failed|Stopped|Degraded) log "job $job: $exec ended as $status"; return 1 ;;
    esac
    sleep "$POLL"; waited=$((waited + 10))
  done
  log "job $job: $exec did not finish in ${timeout}s (last status: ${status:-unknown})"; return 1
}

# Starts a job and waits for it: run_job <job>. Prints the logs of the execution (best effort) and fails when the job fails.
run_job() {
  local job=$1 exec
  exec=$("$AZ" containerapp job start -g "$RG" -n "$job" --query name -o tsv)
  [ -n "$exec" ] || die "job $job did not return an execution name"
  log "job $job started: $exec"
  local rc=0
  wait_job "$job" "$exec" "${2:-900}" || rc=1
  "$AZ" containerapp job logs show -g "$RG" -n "$job" --container "$job" --execution "$exec" --format text 2>/dev/null | tail -n 40 || true
  return "$rc"
}
