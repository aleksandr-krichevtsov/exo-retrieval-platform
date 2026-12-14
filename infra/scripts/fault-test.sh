#!/bin/bash
# FAULT-TOLERANCE TEST of the running deployment (criterion Cloud: "basic fault tolerance test"). It restarts one app of the
# platform while a client uses the PUBLIC address once a second, and reports what that client saw.
#
#   EXO_RG=rg-exo bash infra/scripts/fault-test.sh <app> [seconds]       app: catalog (default), identity, retrieval, registry, gateway, web, inference
#
# What happens: t = 0 baseline probes; t = 10 s the latest revision of <app> is restarted (az containerapp revision restart: the
# containers are stopped and started again, as after a crash); probing continues until <seconds> (default 150) have passed.
# A probe is "up" when the answer is HTTP 200 (authenticated API call) or, for web, 200 from /healthz; anything else, including
# 502/503/504 and timeouts, is "down". Then the script waits until the app is ready and healthy again and runs the smoke test.
# The result (counts, longest outage, time to recovery) is printed as a table and is the evidence: save it with
#   bash infra/scripts/fault-test.sh catalog | tee docs/cloud/evidence/fault-test-catalog-$(date -u +%F).txt
# The probe user is a throw-away researcher account registered through the public API (no Azure access is needed for that part).
# shellcheck source=lib.sh
. "$(dirname "$0")/lib.sh"
need curl; need node
APP=${1:-catalog}; DURATION=${2:-150}
case "$APP" in catalog|identity|retrieval|registry|gateway|web|inference) ;; *) die "app must be one of: catalog identity retrieval registry gateway web inference" ;; esac
URL="https://$("$AZ" containerapp show -g "$RG" -n web --query properties.configuration.ingress.fqdn -o tsv)"
BODY=$(mktemp); trap 'rm -f "$BODY"' EXIT
EMAIL="fault-probe-$(date +%s)@example.org"; PASSWORD="Long-password-42"
curl -s --max-time 20 -o "$BODY" -X POST "$URL/api/identity/auth/register" -H 'content-type: application/json' \
  -d "{\"email\":\"$EMAIL\",\"fullName\":\"Fault Probe\",\"password\":\"$PASSWORD\"}" >/dev/null
TOKEN=$(curl -s --max-time 20 -X POST "$URL/api/identity/auth/login" -H 'content-type: application/json' -d "{\"email\":\"$EMAIL\",\"password\":\"$PASSWORD\"}" \
  | node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>{try{process.stdout.write(JSON.parse(s).accessToken||'')}catch{}})")
[ -n "$TOKEN" ] || die "cannot sign in the probe user at $URL"
mask "$TOKEN"
probe() { # prints the HTTP status
  if [ "$APP" = web ]; then curl -s --max-time 5 -o /dev/null -w '%{http_code}' "$URL/healthz" || echo 000
  else curl -s --max-time 5 -o /dev/null -w '%{http_code}' "$URL/api/catalog/model-versions?usable=true" -H "authorization: Bearer $TOKEN" || echo 000; fi
}
REV=$("$AZ" containerapp show -g "$RG" -n "$APP" --query properties.latestReadyRevisionName -o tsv)
REPLICAS_BEFORE=$("$AZ" containerapp replica list -g "$RG" -n "$APP" --revision "$REV" --query "length(@)" -o tsv 2>/dev/null || echo "?")
echo "fault test of '$APP' (revision $REV, $REPLICAS_BEFORE replica(s)) through $URL, $DURATION s"
total=0; up=0; down=0; run=0; longest=0; first_down=""; last_down=""; restart_at=10; restarted=0
START=$(date +%s)
while :; do
  now=$(( $(date +%s) - START )); [ "$now" -ge "$DURATION" ] && break
  if [ "$restarted" = 0 ] && [ "$now" -ge "$restart_at" ]; then
    "$AZ" containerapp revision restart -g "$RG" -n "$APP" --revision "$REV" -o none && echo "t=${now}s  restart of $APP ($REV) requested" || die "restart failed"
    restarted=1
  fi
  c=$(probe); total=$((total+1))
  if [ "$c" = 200 ]; then up=$((up+1)); run=0
  else down=$((down+1)); run=$((run+1)); [ "$run" -gt "$longest" ] && longest=$run; [ -z "$first_down" ] && first_down=$now; last_down=$now; echo "t=${now}s  down (HTTP $c)"; fi
  sleep "${PROBE_INTERVAL:-1}"
done
echo
echo "app                          $APP"
echo "probes                       $total (1 per second)"
echo "answered 200                 $up"
echo "failed                       $down"
echo "longest run of failures      ${longest} s"
echo "first / last failure at      ${first_down:-none} / ${last_down:-none} s after the start (restart requested at ${restart_at} s)"
log "waiting until $APP is ready and healthy again"
for i in $(seq 1 "$VERIFY_TRIES"); do
  latest=$("$AZ" containerapp show -g "$RG" -n "$APP" --query properties.latestRevisionName -o tsv); ready=$("$AZ" containerapp show -g "$RG" -n "$APP" --query properties.latestReadyRevisionName -o tsv)
  health=$("$AZ" containerapp revision show -g "$RG" -n "$APP" --revision "$latest" --query properties.healthState -o tsv 2>/dev/null || true)
  [ "$latest" = "$ready" ] && [ "$health" = Healthy ] && { echo "recovered                    yes ($latest healthy)"; break; }
  [ "$i" = "$VERIFY_TRIES" ] && { echo "recovered                    NO after $((VERIFY_TRIES * 10)) s"; exit 1; }
  sleep "$POLL"
done
bash "${SMOKE_SCRIPT:-$(dirname "$0")/smoke-test.sh}" "$URL"
