#!/bin/bash
# End-to-end check of the trained surrogate through the whole platform (gateway -> retrieval -> RabbitMQ ->
# inference with MODEL_BACKEND=surrogate -> registry), on the real 52-bin ABC grid of db/seeds/01_abc_surrogate.sql.
#
#   1. database migrated, then:  DATABASE_URL=<exo_admin URL> bash db/scripts/load-abc-model.sh
#   2. services started with MODEL_BACKEND=surrogate (docker compose: MODEL_BACKEND=surrogate in .env)
#   3. bash ml/scripts/platform_surrogate_check.sh http://localhost:8080
#
# Registers a new researcher, uploads docs/ml/examples/abc_heldout_planet_4.csv (a held-out ABC spectrum), runs a
# retrieval job with the usable model version and checks the stored result: six parameters with ordered 68/95 %
# intervals, provenance naming the surrogate software version and the bundle SHA-256, and the reliability score.
# Prints "Passed: N  Failed: M"; exit code 1 when a check fails. Needs curl and Node.js. Files reach Node on standard
# input and curl gets paths relative to the repository, so the script also works in Git Bash on Windows (a Windows
# node.exe does not understand /c/... or /tmp/... paths written inside its code).
set -u
G=${1:-http://localhost:8080}
ROOT=$(cd "$(dirname "$0")/../.." && pwd)
cd "$ROOT" || exit 1
BODY=$(mktemp); PASS=0; FAIL=0
ok() { PASS=$((PASS + 1)); echo "PASS  $1"; }
no() { FAIL=$((FAIL + 1)); echo "FAIL  $1: $2"; }
code() { curl -s --noproxy '*' -o "$BODY" -w '%{http_code}' "$@"; }
json() { node -e "const d=JSON.parse(require('fs').readFileSync(0,'utf8'));const v=($1);if(v===false)process.exit(1);if(v!==true)console.log(v)" < "$BODY"; }
expect() { [ "$2" = "$3" ] && ok "$1" || no "$1" "got $2, expected $3: $(head -c 300 "$BODY")"; }

BUNDLE_SHA=$(node -e "const c=require('crypto'),f=require('fs');console.log(c.createHash('sha256').update(f.readFileSync(0)).digest('hex'))" < services/inference/models/surrogate-abc-v1.npz)
EMAIL="surrogate-check-$(date +%s)@example.org"
expect "register a researcher" "$(code -X POST $G/api/identity/auth/register -H 'content-type: application/json' -d "{\"email\":\"$EMAIL\",\"fullName\":\"Surrogate Check\",\"password\":\"Long-password-42\"}")" 201
expect "sign in" "$(code -X POST $G/api/identity/auth/login -H 'content-type: application/json' -d "{\"email\":\"$EMAIL\",\"password\":\"Long-password-42\"}")" 200
A="authorization: Bearer $(json "d.accessToken")"
expect "the active grid is the 52-bin ABC grid" "$(code $G/api/retrieval/grid -H "$A")" 200
json "d.bins.length===52" && ok "grid has 52 bins" || no "grid" "$(head -c 200 "$BODY")"
expect "list usable model versions" "$(code "$G/api/catalog/model-versions?usable=true" -H "$A")" 200
MV=$(json "d[0].id")
expect "upload the held-out ABC example spectrum" "$(code -X POST $G/api/retrieval/spectra -H "$A" -F "source=Simulation: ABC database, Zenodo 6770103 (CC BY 4.0)" -F "reductionPipeline=None: TauREx 3 forward model with Gaussian noise of one sigma added" -F "targetName=ABC Planet_4" -F file=@docs/ml/examples/abc_heldout_planet_4.csv)" 201
S=$(json "d.id")
expect "start a retrieval job" "$(code -X POST $G/api/retrieval/jobs -H "$A" -H 'content-type: application/json' -d "{\"spectrumId\":\"$S\",\"modelVersionId\":\"$MV\"}")" 201
J=$(json "d.id"); st=""
T0=$(date +%s.%N)
for i in $(seq 1 60); do sleep 0.5; code $G/api/retrieval/jobs/$J -H "$A" >/dev/null; st=$(json "d.status"); [ "$st" = succeeded -o "$st" = failed ] && break; done
echo "      job finished in $(node -e "console.log((($(date +%s.%N))-$T0).toFixed(1))") s (polling every 0.5 s)"
expect "the job succeeds" "$st" succeeded
expect "the result is stored in the registry" "$(code $G/api/registry/results -H "$A")" 200
json "d.items[0].parameters.length===6" && ok "six parameters" || no "parameters" "$(head -c 300 "$BODY")"
json "d.items[0].parameters.every(p=>p.ci95Low<=p.ci68Low&&p.ci68Low<=p.median&&p.median<=p.ci68High&&p.ci68High<=p.ci95High)" \
  && ok "intervals ordered 95 % <= 68 % <= median" || no "interval order" "$(head -c 400 "$BODY")"
json "d.items[0].provenance.softwareVersion.startsWith('surrogate-')" && ok "provenance names the surrogate ($(json "d.items[0].provenance.softwareVersion"))" || no "software version" "$(head -c 400 "$BODY")"
json "d.items[0].provenance.modelArtifactSha256==='$BUNDLE_SHA'" && ok "provenance carries the bundle SHA-256" || no "artifact SHA-256" "$(json "d.items[0].provenance.modelArtifactSha256")"
RES=$(cat "$BODY"); code $G/api/catalog/parameters >/dev/null; NAMES=$(json "JSON.stringify(Object.fromEntries(d.map(p=>[p.id,p.code])))")
echo "$RES" > "$BODY"
echo "      result (median [68 % interval]): $(json "d.items[0].parameters.map(p=>($NAMES)[p.parameterId]+'='+p.median+' ['+p.ci68Low+', '+p.ci68High+']').join('; ')")"
echo "      reliability: score $(json "d.items[0].oodScore") (threshold $(json "d.items[0].oodThreshold"))"
echo "Passed: $PASS  Failed: $FAIL"
rm -f "$BODY"
[ "$FAIL" -eq 0 ]
