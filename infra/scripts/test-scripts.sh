#!/bin/bash
# Tests the scripts of infra/scripts WITHOUT Azure: a fake `az` (written into a temporary directory, never into the repository)
# answers the way the real CLI is expected to and records every call. What is tested is the logic of OUR scripts: the order of
# steps, that secrets never reach a command line, that a failed migration stops the release before the apps change, that a failed
# verification rolls back to the previous tag, that teardown needs confirmation, that evidence is redacted. What the real Azure
# does with the commands is NOT tested here (docs/cloud/README.md lists it as untested until the first real deployment).
#   bash infra/scripts/test-scripts.sh      Needs: bash, node, curl, openssl; python3 for the local HTTPS checks of smoke-test.sh
#   (those four checks are skipped in Git Bash on Windows: there curl and Python do not take this script's POSIX paths;
#   CI runs them on Linux, job `infra`).
set -u
HERE="$(cd "$(dirname "$0")" && pwd)"
T=$(mktemp -d); trap 'kill $(jobs -p) 2>/dev/null; rm -rf "$T"' EXIT
ok=0; bad=0; skip=0
expect() { if [ "$2" = "$3" ]; then ok=$((ok+1)); echo "PASS  $1"; else bad=$((bad+1)); echo "FAIL  $1 (expected '$2', got '$3')"; fi; }
has() { if grep -qE -- "$2" "$3"; then ok=$((ok+1)); echo "PASS  $1"; else bad=$((bad+1)); echo "FAIL  $1 (pattern '$2' not found)"; fi; }
hasnt() { if grep -qE -- "$2" "$3"; then bad=$((bad+1)); echo "FAIL  $1 (pattern '$2' found)"; else ok=$((ok+1)); echo "PASS  $1"; fi; }

cat > "$T/az" <<'FAKE'
#!/bin/bash
# fake Azure CLI. State directory: $FAKE_STATE; call log: $FAKE_LOG
echo "az $*" >> "$FAKE_LOG"
a="$*"; S=$FAKE_STATE; mkdir -p "$S/secrets"
tagfile() { cat "$S/tag" 2>/dev/null || true; }
case "$a" in
  "account show --query id"*) echo 11111111-2222-3333-4444-555555555555 ;;
  "account show --query tenantId"*) echo aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee ;;
  "ad signed-in-user show"*) echo 99999999-8888-7777-6666-555555555555 ;;
  "provider register"*|"group create"*|"keyvault purge"*|"group delete"*) ;;
  "storage blob upload"*) n=$(echo "$a" | sed -E 's/.*--name ([^ ]+).*/\1/'); f=$(echo "$a" | sed -E 's/.*--file (.+) --auth-mode.*/\1/'); mkdir -p "$S/blobs/$(dirname "$n")"; cp "$f" "$S/blobs/$n"
    if [[ "$a" == *"--metadata sha256="* ]]; then echo "$a" | sed -E 's/.*--metadata sha256=([0-9a-f]+).*/\1/' > "$S/blobs/$n.sha256"; fi; echo "$n" >> "$S/uploads" ;;
  "storage blob show"*metadata.sha256*) n=$(echo "$a" | sed -E 's/.*--name ([^ ]+).*/\1/'); [ -f "$S/blobs/$n.sha256" ] || exit 3; cat "$S/blobs/$n.sha256" ;;
  "storage blob download"*) n=$(echo "$a" | sed -E 's/.*--name ([^ ]+).*/\1/'); f=$(echo "$a" | sed -E 's/.*--file (.+) --auth-mode.*/\1/'); [ -f "$S/blobs/$n" ] || exit 3; cp "$S/blobs/$n" "$f"
    [ -n "${FAKE_CORRUPT_DOWNLOAD:-}" ] && echo x >> "$f"; true ;;
  "provider show -n Microsoft.App"*) printf 'West Europe\tNorth Europe\tSweden Central\n' ;;
  "postgres flexible-server list-skus -l westeurope"*) echo '[{"name":"Standard_B1ms"}]' ;;
  "postgres flexible-server list-skus"*) echo '[]' ;;
  "group show"*) echo westeurope ;;
  "group exists"*) [ -f "$S/deleted" ] && echo false || echo true ;;
  "deployment group show"*keyVaultName*) echo kv-exo-test ;;
  "deployment group show"*storageAccountName*) echo stexotest ;;
  "deployment group show"*logAnalyticsName*) echo log-exo-test ;;
  "deployment group show"*appIdentityName*) echo id-exo-app ;;
  "deployment group show"*datasetsContainerName*) [ -n "${FAKE_NO_DATASETS:-}" ] || echo datasets ;;
  "deployment group show"*deployIdentityClientId*) echo 12121212-3434-5656-7878-909090909090 ;;
  "deployment group create"*foundation*) echo Succeeded ;;
  "deployment group create"*|"deployment group what-if"*)
    t=$(echo "$a" | sed -E 's/.*imageTag=([^ ]+).*/\1/'); apps=$(echo "$a" | sed -E 's/.*deployApps=([a-z]+).*/\1/')
    if [ "$apps" = true ] && [[ "$a" != *what-if* ]]; then echo "$t" > "$S/tag"; fi
    if [ "$apps" = true ] && [[ "$a" != *what-if* ]] && [ "$t" = "${FAKE_FAIL_APPS_TAG:-none}" ]; then echo "deployment failed" >&2; exit 1; fi
    echo Succeeded ;;
  "keyvault secret show"*) n=$(echo "$a" | sed -E 's/.*-n ([^ ]+).*/\1/'); [ -f "$S/secrets/$n" ] || exit 1; if [[ "$a" == *"--query value"* ]]; then cat "$S/secrets/$n"; else echo id; fi ;;
  "keyvault secret list"*) n=$(echo "$a" | sed -E "s/.*name==.([^']+).*/\\1/"); [ -f "$S/secrets/$n" ] && echo "$n" || true ;;
  "keyvault secret set"*) n=$(echo "$a" | sed -E 's/.*-n ([^ ]+).*/\1/'); f=$(echo "$a" | sed -E 's/.*--file ([^ ]+).*/\1/'); cp "$f" "$S/secrets/$n"; echo "$n" >> "$S/set-order" ;;
  "containerapp job start"*) j=$(echo "$a" | sed -E 's/.*-n ([^ ]+).*/\1/'); echo "exec-$j" ;;
  "containerapp job execution list"*) j=$(echo "$a" | sed -E 's/.*-n ([^ ]+).*/\1/'); [ "${FAKE_FAIL_JOB:-}" = "$j" ] && echo Failed || echo Succeeded ;;
  "containerapp job logs show"*) echo "job log line" ;;
  "containerapp show"*"template.containers[0].image"*) [ -z "$(tagfile)" ] && exit 1; echo "ghcr.io/owner/exo-app:$(tagfile)" ;;
  "containerapp show"*resources.cpu*) echo 0.25 ;;
  "containerapp show"*latestRevisionName*) echo "rev-$(tagfile)" ;;
  "containerapp show"*latestReadyRevisionName*) if [ "$(tagfile)" = "${FAKE_BAD_TAG:-none}" ]; then echo "rev-previous"; else echo "rev-$(tagfile)"; fi ;;
  "containerapp show"*ingress.fqdn*) echo web.test.example ;;
  "containerapp revision show"*) if [ "$(tagfile)" = "${FAKE_BAD_TAG:-none}" ]; then echo Unhealthy; else echo Healthy; fi ;;
  "containerapp revision restart"*) ;;
  "containerapp replica list"*) echo 1 ;;
  "containerapp list"*|"resource list"*|"containerapp job list"*|"postgres flexible-server list"*|"keyvault list"*|"storage account list"*|"role assignment list"*|"identity list"*|"monitor metrics alert list"*)
    echo "name  subscription 11111111-2222-3333-4444-555555555555 tenant aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee user me@example.org guest me_mail.example#EXT#@metenant.onmicrosoft.com" ;;
  "monitor log-analytics"*) echo "lines" ;;
  *) echo "fake az: unhandled: $a" >&2; exit 9 ;;
esac
FAKE
chmod +x "$T/az"
export AZ="$T/az" FAKE_LOG="$T/calls.log" FAKE_STATE="$T/state" EXO_RG=rg-test EXO_POLL_SECONDS=0 EXO_VERIFY_TRIES=2 EXO_MODEL_SHA256=abc EXO_ALERT_EMAIL=me@example.org
export EXO_GITHUB_SUBJECT="owner@11/name@22"   # no call to api.github.com in the tests (checked separately below with a stand-in curl)
mkdir -p "$FAKE_STATE"; : > "$FAKE_LOG"
printf '#!/bin/bash\necho "smoke called with $1 full=${SMOKE_FULL:-}" >> "%s/smoke.log"; [ -z "${FAKE_SMOKE_FAIL:-}" ]\n' "$T" > "$T/smoke"; chmod +x "$T/smoke"; export SMOKE_SCRIPT="$T/smoke"
export IMAGE_REPOSITORY=ghcr.io/owner

echo "== bootstrap"
head -c 1000 /dev/urandom > "$T/model.npz"
printf 'AIzaTestKey-not-real-0123456789\r\n' > "$T/gemini.key"
FAKE_STATE="$T/state-nokey" MODEL_FILE="$T/model.npz" bash "$HERE/bootstrap.sh" < /dev/null > "$T/bootstrap0.out" 2>&1; expect "bootstrap without a Gemini key and without a terminal stops" 1 $?
has "...and says how to give the key" "EXO_GEMINI_KEY_FILE" "$T/bootstrap0.out"
expect "...before any secret is written" 0 "$(cat "$T/state-nokey/set-order" 2>/dev/null | wc -l)"
EXO_GEMINI_KEY_FILE="$T/gemini.key" MODEL_FILE="$T/model.npz" GITHUB_REPOSITORY=owner/name bash "$HERE/bootstrap.sh" < /dev/null > "$T/bootstrap.out" 2>&1; expect "bootstrap succeeds" 0 $?
expect "thirteen secrets were written (twelve generated, the Gemini key given)" 13 "$(wc -l < "$FAKE_STATE/set-order")"
expect "the Gemini key is stored exactly, without the line end" "AIzaTestKey-not-real-0123456789" "$(cat "$FAKE_STATE/secrets/gemini-api-key")"
hasnt "the Gemini key is not on any command line" "AIzaTestKey" "$FAKE_LOG"
hasnt "...and not in the output" "AIzaTestKey" "$T/bootstrap.out"
expect "the analytics salt is generated (48 hex characters)" 1 "$(grep -c '^[0-9a-f]\{48\}$' "$FAKE_STATE/secrets/analytics-anon-salt")"
expect "pg admin password has three character classes" 1 "$(grep -c '^Aa1-[0-9a-f]\{48\}$' "$FAKE_STATE/secrets/pg-admin-password")"
expect "other secrets are 48 hex characters" 1 "$(grep -c '^[0-9a-f]\{48\}$' "$FAKE_STATE/secrets/jwt-secret")"
hasnt "no secret value appears on any command line or in the output" "$(cat "$FAKE_STATE/secrets/jwt-secret")" "$FAKE_LOG"
hasnt "no secret value in the bootstrap output" "$(cat "$FAKE_STATE/secrets/jwt-secret")" "$T/bootstrap.out"
has "bootstrap prints the sha-256 of the model" "$(sha256sum "$T/model.npz" | cut -d' ' -f1)" "$T/bootstrap.out"
has "bootstrap prints the OIDC client id for GitHub" "AZURE_CLIENT_ID +12121212" "$T/bootstrap.out"
has "providers are registered" "provider register -n Microsoft.App" "$FAKE_LOG"
has "the foundation also trusts the immutable OIDC subject" "githubSubjectRepository=owner@11/name@22" "$FAKE_LOG"
mkdir -p "$T/curlbin"
cat > "$T/curlbin/curl" <<'CURL'
#!/bin/bash
echo '{"id": 1456775758, "name": "exo-retrieval-platform", "owner": {"login": "aleksandr-krichevtsov", "id": 30922800}}'
CURL
chmod +x "$T/curlbin/curl"
(unset EXO_GITHUB_SUBJECT; PATH="$T/curlbin:$PATH" FAKE_LOG="$T/calls-ids.log" FAKE_STATE="$T/state-ids" EXO_GEMINI_KEY_FILE="$T/gemini.key" MODEL_FILE="$T/model.npz" bash "$HERE/bootstrap.sh" < /dev/null > "$T/bootstrap-ids.out" 2>&1); expect "bootstrap with the IDs from the GitHub API succeeds" 0 $?
has "...and passes the immutable subject built from them" "githubSubjectRepository=aleksandr-krichevtsov@30922800/exo-retrieval-platform@1456775758" "$T/calls-ids.log"
printf '#!/bin/bash\nexit 22\n' > "$T/curlbin/curl"
(unset EXO_GITHUB_SUBJECT; PATH="$T/curlbin:$PATH" FAKE_LOG="$T/calls-noids.log" FAKE_STATE="$T/state-noids" EXO_GEMINI_KEY_FILE="$T/gemini.key" MODEL_FILE="$T/model.npz" bash "$HERE/bootstrap.sh" < /dev/null > "$T/bootstrap-noids.out" 2>&1); expect "without the GitHub API bootstrap still succeeds" 0 $?
has "...and warns how to set the subject by hand" "EXO_GITHUB_SUBJECT" "$T/bootstrap-noids.out"
cp "$FAKE_STATE/secrets/jwt-secret" "$T/jwt-before"
MODEL_FILE="$T/model.npz" bash "$HERE/bootstrap.sh" < /dev/null > /dev/null 2>&1; expect "second bootstrap keeps the existing secrets (no key asked: the vault has it)" 0 "$(cmp -s "$T/jwt-before" "$FAKE_STATE/secrets/jwt-secret"; echo $?)"
expect "second bootstrap creates no new secret" 13 "$(wc -l < "$FAKE_STATE/set-order")"

echo "== pick-region"
bash "$HERE/pick-region.sh" > "$T/region.out" 2>&1; has "westeurope offered" "^OK +westeurope" "$T/region.out"; has "northeurope has no B1ms" "skip +northeurope" "$T/region.out"

echo "== deploy first"
: > "$FAKE_LOG"
bash "$HERE/deploy.sh" first sha-aaaaaaaaaaaa > "$T/first.out" 2>&1; expect "first deployment succeeds" 0 $?
expect "order: stage 1, dbinit, migrate, seed, apps" "stage1 dbinit migrate seed apps" "$(grep -oE 'deployment group create.*-n (stage1|apps)-|job start.*-n exo-(dbinit|migrate|seed)' "$FAKE_LOG" | sed -E 's/.*-n (stage1|apps)-.*/\1/; s/.*exo-//' | tr '\n' ' ' | sed 's/ $//')"
has "stage 1 deploys without apps" "deployApps=false" "$FAKE_LOG"
PGPW=$(cat "$FAKE_STATE/secrets/pg-admin-password")
hasnt "the database password is not on a command line" "$PGPW" "$FAKE_LOG"
grep -v '^::add-mask::' "$T/first.out" > "$T/first.nomask"
hasnt "the database password is not in the output (the runner's mask command excepted)" "$PGPW" "$T/first.nomask"
GITHUB_ACTIONS=true bash "$HERE/run-logged.sh" "$T/kept.log" bash "$HERE/deploy.sh" plan sha-aaaaaaaaaaaa > "$T/runner.out" 2>&1; expect "run-logged keeps the exit code" 0 $?
has "on a GitHub runner the password is announced for masking" "^::add-mask::" "$T/runner.out"
hasnt "the saved log does not contain the password" "$PGPW" "$T/kept.log"
FAKE_SMOKE_FAIL=1 bash "$HERE/run-logged.sh" "$T/kept2.log" bash "$HERE/deploy.sh" verify sha-aaaaaaaaaaaa > /dev/null 2>&1; expect "run-logged passes a failing exit code on" 1 $?
has "verify ran the smoke test with the end-to-end check" "smoke called with https://web.test.example full=1" "$T/smoke.log"
expect "previous-tag reports the running tag" sha-aaaaaaaaaaaa "$(bash "$HERE/deploy.sh" previous-tag)"

echo "== deploy release: good, bad migration, bad version"
: > "$FAKE_LOG"; bash "$HERE/deploy.sh" release sha-bbbbbbbbbbbb > "$T/r1.out" 2>&1; expect "release of a good version succeeds" 0 $?
expect "now running sha-bbbbbbbbbbbb" sha-bbbbbbbbbbbb "$(cat "$FAKE_STATE/tag")"
: > "$FAKE_LOG"; FAKE_FAIL_JOB=exo-migrate bash "$HERE/deploy.sh" release sha-cccccccccccc > "$T/r2.out" 2>&1; expect "a failed migration fails the release" 1 $?
expect "...and the apps still run the old version" sha-bbbbbbbbbbbb "$(cat "$FAKE_STATE/tag")"
hasnt "...no app deployment was started" "-n apps-sha-cccc" "$FAKE_LOG"
: > "$FAKE_LOG"; FAKE_BAD_TAG=sha-dddddddddddd bash "$HERE/deploy.sh" release sha-dddddddddddd > "$T/r3.out" 2>&1; expect "a version that does not become healthy fails the release" 1 $?
has "...and it was rolled back" "rolling back to sha-bbbbbbbbbbbb" "$T/r3.out"
expect "...the previous version runs again" sha-bbbbbbbbbbbb "$(cat "$FAKE_STATE/tag")"
FAKE_SMOKE_FAIL=1 bash "$HERE/deploy.sh" release sha-eeeeeeeeeeee > "$T/r4.out" 2>&1; expect "a failing smoke test fails the release" 1 $?
has "...and rolls back as well" "rolling back to sha-bbbbbbbbbbbb" "$T/r4.out"
FAKE_FAIL_APPS_TAG=sha-999999999999 bash "$HERE/deploy.sh" release sha-999999999999 > "$T/r6.out" 2>&1; expect "a failed apps deployment fails the release" 1 $?
has "...and is rolled back as well" "rolling back to sha-bbbbbbbbbbbb" "$T/r6.out"
expect "...the previous version runs again after a half-done apps deployment" sha-bbbbbbbbbbbb "$(cat "$FAKE_STATE/tag")"
bash "$HERE/deploy.sh" release 'bad tag;rm -rf' > "$T/r5.out" 2>&1; expect "an invalid tag is refused" 1 $?
: > "$FAKE_LOG"; bash "$HERE/deploy.sh" plan sha-ffffffffffff > /dev/null 2>&1; has "plan uses what-if" "deployment group what-if" "$FAKE_LOG"; expect "plan changes nothing" sha-bbbbbbbbbbbb "$(cat "$FAKE_STATE/tag")"

echo "== benchmark data in Blob Storage, KPI measurement (K1, K4)"
mkdir -p "$T/kpi src"; echo "wavelength_um,depth,depth_err" > "$T/kpi src/x.csv"; echo '{"files":[]}' > "$T/kpi src/manifest.json"
tar -czf "$T/kpi src/abc-heldout-3.tar.gz" -C "$T/kpi src" x.csv manifest.json
KSHA=$(sha256sum "$T/kpi src/abc-heldout-3.tar.gz" | cut -d' ' -f1)
: > "$FAKE_LOG"; rm -f "$FAKE_STATE/uploads"; bash "$HERE/upload-datasets.sh" "$T/kpi src/abc-heldout-3.tar.gz" > "$T/ud1.out" 2>&1; expect "upload of the benchmark archive succeeds" 0 $?
expect "...to container datasets, folder named after the archive" "abc-heldout-3/abc-heldout-3.tar.gz" "$(cat "$FAKE_STATE/uploads")"
expect "...with its sha-256 as metadata" "$KSHA" "$(cat "$FAKE_STATE/blobs/abc-heldout-3/abc-heldout-3.tar.gz.sha256")"
has "...signed in with Entra ID, no account key" "storage blob upload .*--auth-mode login" "$FAKE_LOG"
bash "$HERE/upload-datasets.sh" "$T/kpi src/abc-heldout-3.tar.gz" > "$T/ud2.out" 2>&1; expect "a second upload of the same archive succeeds" 0 $?
expect "...without uploading again" 1 "$(wc -l < "$FAKE_STATE/uploads")"
cp "$T/kpi src/x.csv" "$T/kpi src/other.tar.gz"; bash "$HERE/upload-datasets.sh" "$T/kpi src/other.tar.gz" > /dev/null 2>&1; expect "a file that is not an exported archive is refused" 1 $?
FAKE_NO_DATASETS=1 bash "$HERE/upload-datasets.sh" "$T/kpi src/abc-heldout-3.tar.gz" > "$T/ud3.out" 2>&1; expect "without the datasets container the upload stops" 1 $?
has "...and says to run bootstrap again" "bootstrap.sh" "$T/ud3.out"
printf '#!/bin/bash\nprintf "%%s\\n" "$@" > "%s/measure.args"; ls "$4" > "%s/measure.ls"; echo "curator=${EXO_CURATOR_EMAIL:-none}" >> "%s/measure.args"\n' "$T" "$T" "$T" > "$T/measure"; chmod +x "$T/measure"
EXO_KPI_ARCHIVE=abc-heldout-3.tar.gz EXO_CURATOR_EMAIL=c@example.org EXO_CURATOR_PASSWORD=p MEASURE_SCRIPT="$T/measure" bash "$HERE/measure-kpi.sh" < /dev/null > "$T/mk1.out" 2>&1; expect "the measurement runs on the downloaded, checked archive" 0 $?
has "...against the public URL of the web app" "^https://web.test.example$" "$T/measure.args"
has "...with the archive sha-256 recorded" "^$KSHA$" "$T/measure.args"
has "...and the vCPU of the inference app recorded" "^0.25$" "$T/measure.args"
has "...the archive was unpacked for it" "^manifest.json$" "$T/measure.ls"
has "...the curator account is passed in the environment" "^curator=c@example.org$" "$T/measure.args"
hasnt "...the curator password is not on the command line" "^p$" "$T/measure.args"
rm -f "$T/measure.args"; EXO_KPI_ARCHIVE=abc-heldout-3.tar.gz FAKE_CORRUPT_DOWNLOAD=1 MEASURE_SCRIPT="$T/measure" bash "$HERE/measure-kpi.sh" < /dev/null > "$T/mk2.out" 2>&1; expect "a corrupted download stops the measurement" 1 $?
expect "...before the benchmark starts" no "$([ -f "$T/measure.args" ] && echo yes || echo no)"

echo "== Git Bash on Windows: file paths given to az are converted (cygpath -w)"
mkdir -p "$T/winbin"; printf '#!/bin/bash\n[ "$1" = -w ] && printf "W:%%s" "$2"\n' > "$T/winbin/cygpath"; chmod +x "$T/winbin/cygpath"
expect "azpath converts with cygpath when it exists" "W:/x y/f.bicep" "$(PATH="$T/winbin:$PATH" bash -c '. "$1/lib.sh"; azpath "/x y/f.bicep"' _ "$HERE")"
expect "...and passes the path unchanged with EXO_AZPATH=off" "/x y/f.bicep" "$(EXO_AZPATH=off bash -c '. "$1/lib.sh"; azpath "/x y/f.bicep"' _ "$HERE")"
: > "$FAKE_LOG"; PATH="$T/winbin:$PATH" bash "$HERE/deploy.sh" plan sha-ffffffffffff > /dev/null 2>&1
has "deploy gives az the template as a Windows path" "what-if .* -f W:/" "$FAKE_LOG"
has "...and the parameter file as well" "--parameters @W:/" "$FAKE_LOG"

echo "== Git Bash on Windows: the CR that az adds to every line is removed"
# the same fake az, with CR LF line ends as the Windows program writes them
printf '#!/bin/bash\nset -o pipefail\n"%s/az" "$@" | sed "s/$/\\r/"\n' "$T" > "$T/winbin/az-crlf"; chmod +x "$T/winbin/az-crlf"
crlf() { PATH="$T/winbin:$PATH" AZ="$T/winbin/az-crlf" "$@"; }
expect "the stand-in really writes CR LF" 1 "$("$T/winbin/az-crlf" containerapp show -n web --query properties.latestRevisionName -o tsv | grep -c $'\r')"
expect "a captured value has no CR" "kv-exo-test" "$(crlf bash -c '. "$1/lib.sh"; foundation_output keyVaultName' _ "$HERE")"
rc=0; PATH="$T/winbin:$PATH" AZ=bash bash -c '. "$1/lib.sh"; "$AZ" -c "exit 7"' _ "$HERE" > /dev/null 2>&1 || rc=$?
expect "a failing az still fails through the filter" 7 "$rc"
expect "a script started by a script does not wrap the wrapper" "kv-exo-test" "$(crlf bash -c '. "$1/lib.sh"; export AZ; timeout 20 bash -c ". \"\$1/lib.sh\"; foundation_output keyVaultName" _ "$1"' _ "$HERE")"
: > "$FAKE_LOG"; rm -f "$FAKE_STATE/uploads"
crlf bash "$HERE/upload-datasets.sh" "$T/kpi src/abc-heldout-3.tar.gz" > "$T/ud-cr.out" 2>&1; expect "with CR LF a repeated upload still recognises the same sha-256" 0 $?
expect "...and does not upload again" no "$([ -f "$FAKE_STATE/uploads" ] && echo yes || echo no)"

echo "== teardown"
bash "$HERE/teardown.sh" < /dev/null > "$T/td1.out" 2>&1; expect "teardown without confirmation fails" 1 $?
hasnt "...and deletes nothing" "group delete" "$FAKE_LOG"
echo "wrong" | bash "$HERE/teardown.sh" > /dev/null 2>&1; expect "teardown with a wrong name fails" 1 $?
: > "$FAKE_LOG"; touch "$FAKE_STATE/deleted"; TEARDOWN_CONFIRM=rg-test bash "$HERE/teardown.sh" > "$T/td2.out" 2>&1; expect "teardown with the group name succeeds" 0 $?
has "...the group is deleted" "group delete -n rg-test --yes" "$FAKE_LOG"; has "...and the vault is purged" "keyvault purge --name kv-exo-test" "$FAKE_LOG"

echo "== collect-evidence"
bash "$HERE/collect-evidence.sh" > "$T/ev.out" 2>&1; expect "evidence collected" 0 $?
hasnt "subscription id is redacted" "11111111-2222" "$T/ev.out"; has "guids are replaced" "<guid>" "$T/ev.out"
hasnt "e-mail addresses are redacted" "me@example.org" "$T/ev.out"; has "...and replaced by a marker" "<email>" "$T/ev.out"
hasnt "a guest account name (with #EXT#) is redacted" "metenant" "$T/ev.out"; hasnt "...including the part before #EXT#" "me_mail" "$T/ev.out"

echo "== smoke-test against a local HTTPS server with a self-signed certificate"
case "$(uname -s)" in MINGW*|MSYS*|CYGWIN*) on_windows=1 ;; *) on_windows= ;; esac
if [ -n "$on_windows" ] || ! command -v python3 >/dev/null 2>&1; then
  skip=$((skip+4)); HPORT=9
  echo "SKIP  4 checks against a local HTTPS server (need Linux or macOS with python3; CI job \`infra\` runs them)"
else
openssl req -x509 -newkey rsa:2048 -nodes -keyout "$T/k.pem" -out "$T/c.pem" -days 2 -subj "/CN=localhost" -addext "subjectAltName=DNS:localhost,IP:127.0.0.1" 2>/dev/null
HPORT=$(python3 -c 'import socket;s=socket.socket();s.bind(("127.0.0.1",0));print(s.getsockname()[1])'); RPORT=$(python3 -c 'import socket;s=socket.socket();s.bind(("127.0.0.1",0));print(s.getsockname()[1])')
cat > "$T/srv.py" <<PY
import http.server, ssl, threading, sys
class H(http.server.BaseHTTPRequestHandler):
    def reply(self, code, body=b"", ctype="text/plain"):
        self.send_response(code); self.send_header("Content-Type", ctype); self.send_header("Content-Length", str(len(body))); self.end_headers(); self.wfile.write(body)
    def do_GET(self):
        if self.path == "/healthz": self.reply(200, b"ok\n")
        elif self.path == "/": self.reply(200, b'<html><div id="root"></div></html>', "text/html")
        elif self.path in ("/api/assistant/openapi.json", "/api/analytics/openapi.json"): self.reply(200, b'{"openapi":"3.1.0"}', "application/json")
        elif self.path.startswith("/api/"): self.reply(401, b"{}", "application/json")
        else: self.reply(404)
    def do_POST(self):
        self.reply(404, b"{}")
    def log_message(self, *a): pass
class R(http.server.BaseHTTPRequestHandler):
    def do_GET(self):
        self.send_response(308); self.send_header("Location", "https://127.0.0.1:$HPORT/"); self.send_header("Content-Length", "0"); self.end_headers()
    def log_message(self, *a): pass
s = http.server.HTTPServer(("127.0.0.1", $HPORT), H)
ctx = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER); ctx.load_cert_chain("$T/c.pem", "$T/k.pem"); s.socket = ctx.wrap_socket(s.socket, server_side=True)
threading.Thread(target=http.server.HTTPServer(("127.0.0.1", $RPORT), R).serve_forever, daemon=True).start()
s.serve_forever()
PY
python3 "$T/srv.py" & sleep 1
SMOKE_HTTP_URL="http://127.0.0.1:$RPORT/" bash "$HERE/smoke-test.sh" "https://127.0.0.1:$HPORT" > "$T/sm1.out" 2>&1; expect "an untrusted certificate fails the smoke test" 1 $?
has "...and the TLS check is the one that fails" "FAIL  the TLS certificate is valid" "$T/sm1.out"
CURL_CA_BUNDLE="$T/c.pem" SMOKE_HTTP_URL="http://127.0.0.1:$RPORT/" bash "$HERE/smoke-test.sh" "https://127.0.0.1:$HPORT" > "$T/sm2.out" 2>&1; expect "with the certificate trusted every check passes" 0 $?
has "...nine checks" "Passed: 9  Failed: 0" "$T/sm2.out"
[ -n "${SHOW_SMOKE:-}" ] && cat "$T/sm2.out"
fi
bash "$HERE/smoke-test.sh" "http://127.0.0.1:$HPORT" > /dev/null 2>&1; expect "an http address is refused" 2 $?
expect "unreachable address fails" 1 "$(bash "$HERE/smoke-test.sh" https://127.0.0.1:9 >/dev/null 2>&1; echo $?)"

echo; if [ "$skip" -gt 0 ]; then echo "Passed: $ok  Failed: $bad  Skipped: $skip"; else echo "Passed: $ok  Failed: $bad"; fi; [ "$bad" -eq 0 ]
