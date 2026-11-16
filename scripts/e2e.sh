#!/bin/bash
# End-to-end check of the whole stack through the gateway. Needs the test data (db/scripts/load-test-data.sh),
# curl and Node.js. Usage: bash scripts/e2e.sh http://localhost:8080
set -u
G=${1:-http://localhost:8080}
pass=0; fail=0
ok() { pass=$((pass+1)); echo "PASS  $1"; }
no() { fail=$((fail+1)); echo "FAIL  $1  => $2"; }
expect() { [ "$2" = "$3" ] && ok "$1" || no "$1" "got $2, expected $3"; }
BODY=$(mktemp)
code() { curl -s -o "$BODY" -w '%{http_code}' "$@"; }
# json <expression on d>: evaluates a JavaScript expression on the last response body (Node.js is required)
json() { node -e "const d=JSON.parse(require('fs').readFileSync(process.argv[1],'utf8')); const v=($1); if (v===false) process.exit(1); if (v!==true) console.log(v)" "$BODY"; }

EMAIL="e2e.$(date +%s)@example.org"
expect "register a new researcher" "$(code -X POST $G/api/identity/auth/register -H 'content-type: application/json' -d "{\"email\":\"$EMAIL\",\"fullName\":\"E2E Tester\",\"password\":\"Long-password-42\"}")" 201
expect "register again with the same e-mail (any case) is a conflict" "$(code -X POST $G/api/identity/auth/register -H 'content-type: application/json' -d "{\"email\":\"${EMAIL^^}\",\"fullName\":\"X\",\"password\":\"Long-password-42\"}")" 409
expect "weak password is rejected with 400" "$(code -X POST $G/api/identity/auth/register -H 'content-type: application/json' -d '{"email":"weak@example.org","fullName":"W","password":"short"}')" 400
expect "wrong password gives 401" "$(code -X POST $G/api/identity/auth/login -H 'content-type: application/json' -d "{\"email\":\"$EMAIL\",\"password\":\"wrong-password-1\"}")" 401
expect "sign in" "$(code -X POST $G/api/identity/auth/login -H 'content-type: application/json' -d "{\"email\":\"$EMAIL\",\"password\":\"Long-password-42\"}")" 200
T=$(json "d.accessToken")
A="authorization: Bearer $T"
expect "no token gives 401 at the gateway" "$(code $G/api/catalog/datasets)" 401
expect "forged token gives 401" "$(code $G/api/catalog/datasets -H 'authorization: Bearer abc.def.ghi')" 401
expect "who am I" "$(code $G/api/identity/users/me -H "$A")" 200
expect "internal endpoint is blocked at the gateway" "$(code -X POST $G/api/registry/internal/results -H "$A" -H 'content-type: application/json' -d '{}')" 404
expect "list usable model versions" "$(code "$G/api/catalog/model-versions?usable=true" -H "$A")" 200
MV=$(json "d[0].id")
json "d.length===1 && d[0].calibrationPassed && d[0].status==='active'" && ok "only active, calibrated versions are listed" || no "usable filter" "unexpected list"

GOOD=$(mktemp --suffix=.csv 2>/dev/null || echo /tmp/e2e_good.csv); BAD=$(mktemp --suffix=.csv 2>/dev/null || echo /tmp/e2e_bad.csv)
# A spectrum on the 8-bin demo grid of the test data; the depth is made unique so the upload is not a duplicate.
printf 'wavelength_um,depth,depth_err\n' > "$GOOD"; for w in 1.0 1.9 2.8 3.7 4.6 5.5 6.4 7.3; do printf '%s,0.010%04d,0.00005\n' "$w" $((RANDOM % 10000)) >> "$GOOD"; done
head -5 "$GOOD" > "$BAD"
expect "upload a file with the wrong number of bins: 422" "$(code -X POST $G/api/retrieval/spectra -H "$A" -F file=@"$BAD")" 422
grep -q "has 4 wavelength bins" "$BODY" && ok "the message names the problem" || no "message" "$(cat "$BODY")"
expect "upload a valid spectrum" "$(code -X POST $G/api/retrieval/spectra -H "$A" -F file=@"$GOOD")" 201
S=$(json "d.id")
expect "the same file twice is a conflict" "$(code -X POST $G/api/retrieval/spectra -H "$A" -F file=@"$GOOD")" 409
expect "a candidate model version cannot be used" "$(code -X POST $G/api/retrieval/jobs -H "$A" -H 'content-type: application/json' -d "{\"spectrumId\":\"$S\",\"modelVersionId\":\"00000000-0000-4000-8000-000000000212\"}")" 422
expect "start a retrieval job" "$(code -X POST $G/api/retrieval/jobs -H "$A" -H 'content-type: application/json' -H 'x-correlation-id: 11111111-2222-4333-8444-555555555555' -d "{\"spectrumId\":\"$S\",\"modelVersionId\":\"$MV\"}")" 201
J=$(json "d.id")
for i in 1 2 3 4 5 6 7 8 9 10; do sleep 0.5; code $G/api/retrieval/jobs/$J -H "$A" >/dev/null; st=$(json "d.status"); [ "$st" = succeeded -o "$st" = failed ] && break; done
expect "the job succeeds" "$st" succeeded
expect "the result is in my results" "$(code $G/api/registry/results -H "$A")" 200
R=$(json "d.items[0].id")
json "d.items[0].visibility==='private' && d.items[0].parameters.length===3 && d.items[0].provenance.softwareVersion==='stub-0.1.0'" && ok "result is private, has 3 parameters and provenance" || no "result content" "$(head -c 300 "$BODY")"
expect "a researcher cannot search the registry" "$(code $G/api/registry/registry/results -H "$A")" 403
expect "share the result" "$(code -X POST $G/api/registry/results/$R/share -H "$A")" 200
grep -q '"visibility":"shared"' "$BODY" && ok "the result is now shared" || no "share" "$(head -c 200 "$BODY")"

expect "curator signs in" "$(code -X POST $G/api/identity/auth/login -H 'content-type: application/json' -d '{"email":"anna.weber@example.org","password":"Test-password-1"}')" 200
C="authorization: Bearer $(json "d.accessToken")"
expect "curator searches the registry" "$(code "$G/api/registry/registry/results?inDistribution=true&limit=5" -H "$C")" 200
expect "curator cannot upload spectra" "$(code -X POST $G/api/retrieval/spectra -H "$C" -F file=@"$GOOD")" 403
expect "export the new shared result as CSV" "$(code -X POST $G/api/registry/exports -H "$C" -H 'content-type: application/json' -d "{\"resultIds\":[\"$R\"],\"format\":\"csv\"}")" 201
json "d.included.length===1 && d.included[0]==='$R' && d.refused.length===0 && d.content.startsWith('result_id,')" && ok "CSV contains the result" || no "export content" "$(head -c 300 "$BODY")"
rm -f "$BODY" "$GOOD" "$BAD"
echo "Passed: $pass   Failed: $fail"
[ "$fail" -eq 0 ]
