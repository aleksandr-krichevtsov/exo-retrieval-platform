#!/usr/bin/env bash
# End to end on a running local stack (MODEL_BACKEND=surrogate): produce a real result of the trained model, make it
# public under the identifier given here (a database update by an administrator; the export by a curator also makes a
# result public, but with the identifier exo.<result ID>),
# fetch it from the public API, sign it, verify it with both verifiers, then tamper with it and show the refusal.
#
#   API=http://localhost:8080 DATABASE_URL=<exo_admin URL> KEY=<private key file> [EXO_KEY_PASSPHRASE=...] \
#     integrity/scripts/e2e-publish.sh <public-identifier> <output-directory>
#
# Writes into <output-directory>: <id>.public-result.json (as served), <id>.result.dsse.json (signed) and a transcript
# on standard output. Run on a THROWAWAY database only (it registers a user and changes a visibility).
set -euo pipefail
API="${API:-http://localhost:8080}"
PID="${1:?public identifier, e.g. exo.abc.heldout-planet-4}"
OUT="${2:?output directory}"
: "${DATABASE_URL:?exo_admin connection string of the local database}" "${KEY:?private key file}"
cd "$(dirname "$0")/../.."
export PYTHONPATH="$PWD/integrity${PYTHONPATH:+:$PYTHONPATH}"
mkdir -p "$OUT"
G=(curl -s --noproxy '*' -f)
js() { node -e "const d=JSON.parse(require('fs').readFileSync(0,'utf8'));console.log($1)"; }

EMAIL="integrity-e2e-$(date +%s)@example.org"
"${G[@]}" -X POST "$API/api/identity/auth/register" -H 'content-type: application/json' -d "{\"email\":\"$EMAIL\",\"fullName\":\"Integrity E2E\",\"password\":\"Long-password-42\"}" >/dev/null
TOKEN=$("${G[@]}" -X POST "$API/api/identity/auth/login" -H 'content-type: application/json' -d "{\"email\":\"$EMAIL\",\"password\":\"Long-password-42\"}" | js d.accessToken)
A="authorization: Bearer $TOKEN"
MV=$("${G[@]}" "$API/api/catalog/model-versions?usable=true" -H "$A" | js 'd[0].id')
SPEC=$("${G[@]}" -X POST "$API/api/retrieval/spectra" -H "$A" -F "source=Simulation: ABC database, Zenodo 6770103 (CC BY 4.0)" -F "reductionPipeline=None: TauREx 3 forward model with Gaussian noise of one sigma added" -F "targetName=ABC Planet_4" -F file=@docs/ml/examples/abc_heldout_planet_4.csv | js d.id)
JOB=$("${G[@]}" -X POST "$API/api/retrieval/jobs" -H "$A" -H 'content-type: application/json' -d "{\"spectrumId\":\"$SPEC\",\"modelVersionId\":\"$MV\"}" | js d.id)
for _ in $(seq 1 60); do
  ST=$("${G[@]}" "$API/api/retrieval/jobs/$JOB" -H "$A" | js d.status)
  [ "$ST" = succeeded ] && break
  [ "$ST" = failed ] && { echo "job failed"; exit 1; }
  sleep 0.5
done
[ "$ST" = succeeded ] || { echo "job did not finish"; exit 1; }
RID=$("${G[@]}" "$API/api/registry/results" -H "$A" | js 'd.items[0].id')
"${G[@]}" -X POST "$API/api/registry/results/$RID/share" -H "$A" >/dev/null
echo "result $RID shared (frozen by the database)"
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -q -c "UPDATE registry.results SET visibility_id = 3, public_identifier = '$PID' WHERE result_id = '$RID'"
echo "curator step done: public identifier $PID"

python -m exo_integrity result publish --api "$API" --id "$PID" --key "$KEY" \
  --release "$(ls integrity/manifests/release-*.json | grep -v '\.dsse\.json$' | sort | tail -1)" \
  --log integrity/log/experiment-log.jsonl --out "$OUT/$PID.result.dsse.json"
"${G[@]}" "$API/api/registry/public/results/$PID" > "$OUT/$PID.public-result.json"
echo "--- Python verifier"
RELEASE=$(ls integrity/manifests/release-*.json | grep -v '\.dsse\.json$' | sort | tail -1)
python -m exo_integrity result verify "$OUT/$PID.result.dsse.json" --keys integrity/keys/keys.json --release "$RELEASE"
echo "--- Node verifier"
node integrity/verify/verify.mjs result "$OUT/$PID.result.dsse.json" --keys integrity/keys/keys.json --release "$RELEASE"
echo "--- tampering: one published number changed"
TMP=$(mktemp)
python - "$OUT/$PID.result.dsse.json" "$TMP" <<'PY'
import base64, json, sys
env = json.load(open(sys.argv[1]))
payload = json.loads(base64.b64decode(env["payload"]))
payload["result"]["parameters"][0]["median"] += 1
env["payload"] = base64.b64encode(json.dumps(payload).encode()).decode()
json.dump(env, open(sys.argv[2], "w"))
PY
if python -m exo_integrity result verify "$TMP" --keys integrity/keys/keys.json --release "$RELEASE"; then echo "ERROR: tampered result accepted"; rm -f "$TMP"; exit 1; fi
if node integrity/verify/verify.mjs result "$TMP" --keys integrity/keys/keys.json --release "$RELEASE"; then echo "ERROR: tampered result accepted by node"; rm -f "$TMP"; exit 1; fi
rm -f "$TMP"
echo "tampered result refused by both verifiers"
