#!/bin/bash
# Measures KPI K1 and K4 (BA Table 2.2) on the deployed instance: downloads the benchmark archive from Blob Storage, checks its
# SHA-256, unpacks it into a temporary folder and runs scripts/measure-kpi.mjs against the public URL. The evidence (JSON and
# Markdown, no token, password or e-mail address) is written to docs/cloud/evidence/.
#
#   EXO_CURATOR_EMAIL=<curator account> bash infra/scripts/measure-kpi.sh            # asks for the curator password
#
# Settings (environment): EXO_KPI_ARCHIVE (default abc-heldout-1000.tar.gz), EXO_KPI_N (default 1000), EXO_KPI_URL (default: the
# public URL of the web app), EXO_CURATOR_EMAIL and EXO_CURATOR_PASSWORD (K4 needs a curator: the export is a curator action;
# without them only K1 is measured), EXO_KPI_OUT (default docs/cloud/evidence). Needs: az (logged in), node 22, tar, sha256sum.
# The run takes about 10 min of uploads (rate limit of the gateway), the batch itself, and about 10 min of sharing.
# shellcheck source=lib.sh
. "$(dirname "$0")/lib.sh"
need node; need tar; need sha256sum
NAME=${EXO_KPI_ARCHIVE:-abc-heldout-1000.tar.gz}
BLOB="${NAME%.tar.gz}/$NAME"
ST=$(foundation_output storageAccountName)
CONTAINER=$(foundation_output datasetsContainerName 2>/dev/null || true)
[ -n "$CONTAINER" ] || die "the foundation has no 'datasets' container yet: run  bash infra/scripts/bootstrap.sh  again (safe to repeat)"
URL=${EXO_KPI_URL:-https://$("$AZ" containerapp show -g "$RG" -n web --query properties.configuration.ingress.fqdn -o tsv | tr -d '\r')}
CPU=$("$AZ" containerapp show -g "$RG" -n inference --query "properties.template.containers[0].resources.cpu" -o tsv 2>/dev/null | tr -d '\r' || true)

TMP=$(mktemp -d); trap 'rm -rf "$TMP"' EXIT
log "download $CONTAINER/$BLOB from $ST"
"$AZ" storage blob download --account-name "$ST" --container-name "$CONTAINER" --name "$BLOB" --file "$(azpath "$TMP/$NAME")" --auth-mode login -o none \
  || die "cannot download $CONTAINER/$BLOB (uploaded with infra/scripts/upload-datasets.sh?)"
want=$("$AZ" storage blob show --account-name "$ST" --container-name "$CONTAINER" --name "$BLOB" --auth-mode login --query metadata.sha256 -o tsv | tr -d '\r')
got=$(sha256sum "$TMP/$NAME" | cut -d' ' -f1)
[ -n "$want" ] && [ "$want" = "$got" ] || die "SHA-256 of the downloaded archive ($got) differs from the blob metadata ($want)"
mkdir "$TMP/data"; tar -xzf "$TMP/$NAME" -C "$TMP/data"
log "archive sha256 $got; inference app: ${CPU:-?} vCPU; target $URL"

if [ -n "${EXO_CURATOR_EMAIL:-}" ] && [ -z "${EXO_CURATOR_PASSWORD:-}" ] && [ -t 0 ]; then
  read -r -s -p "Password of the curator account: " EXO_CURATOR_PASSWORD; echo
fi
[ -n "${EXO_CURATOR_EMAIL:-}" ] || log "EXO_CURATOR_EMAIL is not set: only K1 is measured"
export EXO_CURATOR_EMAIL EXO_CURATOR_PASSWORD
OUT=${EXO_KPI_OUT:-$REPO_ROOT/docs/cloud/evidence}
args=(--base "$URL" --spectra "$(azpath "$TMP/data")" --n "${EXO_KPI_N:-1000}" --out "$(azpath "$OUT")" --archive-sha256 "$got" --inference-cpu "${CPU:-unknown}")
if [ -n "${MEASURE_SCRIPT:-}" ]; then "$MEASURE_SCRIPT" "${args[@]}"; else node "$(azpath "$REPO_ROOT/scripts/measure-kpi.mjs")" "${args[@]}"; fi
