#!/usr/bin/env bash
# Verifies every integrity artefact that is committed to the repository, with the Python and the Node verifier.
#   REQUIRE_PRODUCTION=1   demand that signatures come from a key whose purpose is "production" (demo keys refused)
# Exit code 0 when everything verifies, 1 on the first failed check.
set -euo pipefail
cd "$(dirname "$0")/../.."
export PYTHONPATH="$PWD/integrity${PYTHONPATH:+:$PYTHONPATH}"
EXO="python -m exo_integrity"
NODE_V="node integrity/verify/verify.mjs"
KEYS=integrity/keys/keys.json
PURPOSE=()
[ "${REQUIRE_PRODUCTION:-0}" = "1" ] && PURPOSE=(--require-purpose production)
RELEASE=$(ls integrity/manifests/release-*.json | grep -v '\.dsse\.json$' | sort | tail -1)
echo "== release manifest: ${RELEASE}"
$EXO manifest verify "$RELEASE" --root .
for env in integrity/manifests/*.dsse.json; do
  [ -e "$env" ] || continue
  echo "== signed manifest: $env"
  $EXO manifest verify-signed "$env" --keys "$KEYS" --root . "${PURPOSE[@]}"
done
LOG=integrity/log/experiment-log.jsonl
CP=integrity/log/checkpoint.dsse.json
if [ -e "$CP" ]; then
  echo "== experiment log with signed checkpoint"
  $EXO log verify "$LOG" --checkpoint "$CP" --keys "$KEYS" "${PURPOSE[@]}"
  $NODE_V checkpoint "$CP" "$LOG" --keys "$KEYS" "${PURPOSE[@]}"
else
  echo "== experiment log (no checkpoint committed)"
  $EXO log verify "$LOG"
  $NODE_V chain "$LOG"
fi
for res in docs/cryptography/evidence/*.result.dsse.json; do
  [ -e "$res" ] || continue
  echo "== signed result: $res"
  $EXO result verify "$res" --keys "$KEYS" --release "$RELEASE" "${PURPOSE[@]}"
  $NODE_V result "$res" --keys "$KEYS" --release "$RELEASE" "${PURPOSE[@]}"
done
echo "all integrity artefacts verified"
