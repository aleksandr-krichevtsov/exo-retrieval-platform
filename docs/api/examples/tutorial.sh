#!/usr/bin/env bash
# The integration tutorial (docs/api/guides/tutorial-retrieval-to-export.md) with curl, step by step.
#
#   bash tutorial.sh [gateway URL, default http://localhost:8080]
#
# Needs bash, curl and Node.js (used only to read values from the JSON answers; jq works as well). On Windows run it
# in Git Bash. Needs the local stack with the test data (docker compose, root README).
set -euo pipefail
BASE="${1:-http://localhost:8080}"
PASSWORD='Test-password-1'   # documented password of the invented test users, not a secret
# Work in the folder of this script, so the example file is found by a relative path (also in Git Bash on Windows).
cd "$(dirname "$0")"

# Every call stops the script on an HTTP error and prints the error body to the terminal (stderr), also when the
# answer is piped into json (curl --fail-with-body needs curl 7.76 or later).
api() {
  local out
  out=$(curl -sS --fail-with-body "$@") || { echo "   request failed: $out" >&2; exit 1; }
  printf '%s' "$out"
}

# Reads one value from the JSON on standard input, e.g.  ... | json accessToken  or  ... | json '[0].id';
# stops if the value is missing.
json() { node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>{let v;try{v=JSON.parse(s)}catch{process.exit(1)}for(const k of process.argv[1].match(/[^.[\\]]+/g))v=v?.[k];if(v===undefined){console.error('missing '+process.argv[1]+' in '+s.slice(0,200));process.exit(1)}console.log(typeof v==='object'?JSON.stringify(v):v)})" "$1"; }

echo "1. Sign in as a researcher"
TOKEN=$(api -X POST "$BASE/api/identity/auth/login" -H 'Content-Type: application/json' \
  -d "{\"email\":\"tom.novak@example.org\",\"password\":\"$PASSWORD\"}" | json accessToken)

echo "2. Choose a usable model version"
MODEL=$(api "$BASE/api/catalog/model-versions?usable=true" -H "Authorization: Bearer $TOKEN" | json '[0].id')
echo "   model version $MODEL"

echo "3. Upload the example spectrum (409 if you uploaded this exact file before: then the stored copy is used)"
UPLOAD=$(curl -sS -w '\n%{http_code}' -X POST "$BASE/api/retrieval/spectra" -H "Authorization: Bearer $TOKEN" \
  -F "source=Simulation, example file" -F "reductionPipeline=none: forward model" -F "targetName=Example planet b" \
  -F "file=@spectrum-example.csv")
STATUS=$(echo "$UPLOAD" | tail -n1); BODY=$(echo "$UPLOAD" | sed '$d')
if [ "$STATUS" = "201" ]; then
  SPECTRUM=$(echo "$BODY" | json id)
elif [ "$STATUS" = "409" ]; then
  # The message names the stored spectrum: "You have already uploaded this file (spectrum <id>). ..."
  SPECTRUM=$(echo "$BODY" | json message | sed -E 's/.*spectrum ([0-9a-f-]{36}).*/\1/')
else
  echo "   upload failed ($STATUS): $BODY" >&2; exit 1
fi
echo "   spectrum $SPECTRUM"

echo "4. Start the retrieval (repeating this call returns the same job)"
JOB=$(api -X POST "$BASE/api/retrieval/jobs" -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
  -d "{\"spectrumId\":\"$SPECTRUM\",\"modelVersionId\":\"$MODEL\"}" | json id)

echo "5. Wait for the job"
for _ in $(seq 1 60); do
  STATE=$(api "$BASE/api/retrieval/jobs/$JOB" -H "Authorization: Bearer $TOKEN" | json status)
  [ "$STATE" = "succeeded" ] || [ "$STATE" = "failed" ] && break
  sleep 1
done
echo "   job $JOB: $STATE"
[ "$STATE" = "succeeded" ] || exit 1

echo "6. Find the result of the job"
RESULT=$(api "$BASE/api/registry/results?limit=100" -H "Authorization: Bearer $TOKEN" | \
  node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>{const r=JSON.parse(s).items.find(r=>r.jobId==='$JOB');if(!r){console.error('   no result for job $JOB yet');process.exit(1)}console.log(r.id)})")
api "$BASE/api/registry/results/$RESULT" -H "Authorization: Bearer $TOKEN"; echo

echo "7. Share it with the registry (cannot be undone)"
echo "   HTTP $(api -o /dev/null -w '%{http_code}' -X POST "$BASE/api/registry/results/$RESULT/share" -H "Authorization: Bearer $TOKEN")"

echo "8. A curator exports it as CSV"
CURATOR=$(api -X POST "$BASE/api/identity/auth/login" -H 'Content-Type: application/json' \
  -d "{\"email\":\"anna.weber@example.org\",\"password\":\"$PASSWORD\"}" | json accessToken)
api -X POST "$BASE/api/registry/exports" -H "Authorization: Bearer $CURATOR" -H 'Content-Type: application/json' \
  -d "{\"resultIds\":[\"$RESULT\"],\"format\":\"csv\"}" | json content
