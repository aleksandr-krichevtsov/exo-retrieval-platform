#!/bin/bash
# Puts the K1 / K4 benchmark input into Blob Storage (container "datasets"), so that the measurement on the deployed instance
# uses exactly the files that are named in the evidence. Run by the student (role Storage Blob Data Contributor, given by
# foundation.bicep) after `az login`. Safe to run again: a blob with the same SHA-256 is left as it is.
#
#   python ml/scripts/export_heldout_csv.py --processed <dir with dataset.npz> --out <dir> --n 1000 --archive
#   bash infra/scripts/upload-datasets.sh <dir>/abc-heldout-1000.tar.gz
#
# The archive holds 1,000 ABC held-out spectra as platform CSV files and manifest.json (ABC: CC BY 4.0, attribution in the
# manifest and in THIRD_PARTY_NOTICES.md). Kaggle ADC data must never be uploaded here (CC BY-NC 4.0 and the competition rules).
# Blob name: datasets/<archive name without .tar.gz>/<archive name>, with metadata sha256=<hex>.
# shellcheck source=lib.sh
. "$(dirname "$0")/lib.sh"
need sha256sum
ARCHIVE=${1:-}
[ -n "$ARCHIVE" ] && [ -f "$ARCHIVE" ] || die "usage: upload-datasets.sh <abc-heldout-N.tar.gz>"
NAME=$(basename "$ARCHIVE")
case "$NAME" in abc-heldout-*.tar.gz) ;; *) die "expected an archive written by ml/scripts/export_heldout_csv.py (abc-heldout-<N>.tar.gz), got $NAME" ;; esac
BLOB="${NAME%.tar.gz}/$NAME"
SHA=$(sha256sum "$ARCHIVE" | cut -d' ' -f1)
ST=$(foundation_output storageAccountName)
CONTAINER=$(foundation_output datasetsContainerName 2>/dev/null || true)
[ -n "$CONTAINER" ] || die "the foundation has no 'datasets' container yet: run  bash infra/scripts/bootstrap.sh  again (safe to repeat)"

log "storage $ST, container $CONTAINER, blob $BLOB, sha256 $SHA"
current=$("$AZ" storage blob show --account-name "$ST" --container-name "$CONTAINER" --name "$BLOB" --auth-mode login --query metadata.sha256 -o tsv 2>/dev/null || true)
if [ "$current" = "$SHA" ]; then
  log "the same archive is already uploaded: nothing to do"
  exit 0
fi
for try in 1 2 3 4 5 6 7 8; do
  if "$AZ" storage blob upload --account-name "$ST" --container-name "$CONTAINER" --name "$BLOB" --metadata "sha256=$SHA" \
       --file "$(azpath "$ARCHIVE")" --auth-mode login --overwrite -o none 2>/dev/null; then
    break
  fi
  [ "$try" = 8 ] && die "upload failed (is the role 'Storage Blob Data Contributor' assigned to you yet?)"
  sleep "$POLL"
done
check=$("$AZ" storage blob show --account-name "$ST" --container-name "$CONTAINER" --name "$BLOB" --auth-mode login --query metadata.sha256 -o tsv)
[ "$check" = "$SHA" ] || die "the uploaded blob does not carry the expected SHA-256 (got '$check')"
log "uploaded: $CONTAINER/$BLOB  sha256 $SHA"
