#!/bin/bash
# Checks the PUBLIC address of the platform. No credentials, no Azure access: anyone (an expert, the uptime workflow) can run it.
#
#   bash infra/scripts/smoke-test.sh https://web.<environment>.<region>.azurecontainerapps.io
#   SMOKE_FULL=1 bash infra/scripts/smoke-test.sh <url>   also runs ml/scripts/platform_surrogate_check.sh (register, upload a
#                                                         spectrum, retrieval job over RabbitMQ, result with provenance: every
#                                                         component, the database and the model artifact are used)
# Exit code 0 only when every check passed. Needs curl (and node for SMOKE_FULL).
set -u
URL=${1:-}; [ -n "$URL" ] || { echo "usage: smoke-test.sh <https url>" >&2; exit 2; }
URL=${URL%/}
HOST=${URL#https://}
HERE="$(cd "$(dirname "$0")" && pwd)"
PASS=0; FAIL=0; BODY=$(mktemp); trap 'rm -f "$BODY"' EXIT
ok() { PASS=$((PASS+1)); echo "PASS  $1"; }
no() { FAIL=$((FAIL+1)); echo "FAIL  $1: $2"; }
code() { curl -s --max-time 20 -o "$BODY" -w '%{http_code}' "$@" || echo 000; }
expect() { [ "$2" = "$3" ] && ok "$1" || no "$1" "got $2, expected $3"; }

[ "${URL#https://}" != "$URL" ] || { echo "the address must start with https://" >&2; exit 2; }
expect "web interface health (nginx)" "$(code "$URL/healthz")" 200
expect "the TLS certificate is valid (curl without -k)" "$(code "$URL/")" 200
grep -q '<div id="root"' <(curl -s --max-time 20 "$URL/") && ok "the single-page application is served" || no "single-page application" "no root element in $URL/"
loc=$(curl -s --max-time 20 -o /dev/null -w '%{http_code} %{redirect_url}' "${SMOKE_HTTP_URL:-http://$HOST/}")
case "$loc" in 30[12378]\ https://*) ok "plain HTTP is redirected to HTTPS ($loc)" ;; *) no "HTTP redirects to HTTPS" "$loc" ;; esac
expect "the API refuses a request without a token (web -> gateway -> JWT check)" "$(code "$URL/api/catalog/datasets")" 401
# The two optional routes of the gateway exist only when the gateway was configured with them: their API description is public,
# so a 200 with an OpenAPI document proves web -> gateway -> assistant / analytics without an account (a missing route gives 404).
c=$(code "$URL/api/assistant/openapi.json"); grep -q '"openapi"' "$BODY" 2>/dev/null && [ "$c" = 200 ] && ok "the AI assistant answers through the gateway (its API description)" || no "AI assistant route" "got $c, expected 200 with an OpenAPI document"
c=$(code "$URL/api/analytics/openapi.json"); grep -q '"openapi"' "$BODY" 2>/dev/null && [ "$c" = 200 ] && ok "the analytics service answers through the gateway (its API description)" || no "analytics route" "got $c, expected 200 with an OpenAPI document"
expect "the analytics stream refuses a request without a token" "$(code "$URL/api/analytics/v1/stream")" 401
c=$(code -X POST "$URL/api/registry/internal/results" -H 'content-type: application/json' -d '{}')
case "$c" in 401|404) ok "an internal endpoint is not reachable from outside (HTTP $c)" ;; *) no "internal endpoint is blocked" "got $c, expected 401 or 404" ;; esac
if [ "${SMOKE_FULL:-0}" = 1 ]; then
  if bash "$HERE/../../ml/scripts/platform_surrogate_check.sh" "$URL" > "$BODY.full" 2>&1; then ok "end-to-end check through the public URL ($(tail -1 "$BODY.full"))"; else no "end-to-end check" "$(tail -3 "$BODY.full" | tr '\n' ' ')"; fi
  cat "$BODY.full"; rm -f "$BODY.full"
fi
echo "Passed: $PASS  Failed: $FAIL"
[ "$FAIL" -eq 0 ]
