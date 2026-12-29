#!/bin/bash
# Task times of the light usability test (docs/ux/research/light-version.md): reads the request log of the gateway from Log Analytics and
# prints, for every sign-in, the time until the first result page. Read-only; needs  az login  and node.
#   bash infra/scripts/ux-times.sh        the last 24 hours
#   bash infra/scripts/ux-times.sh 3      the last 3 hours
# shellcheck source=lib.sh
. "$(dirname "$0")/lib.sh"
HOURS=${1:-24}
[[ "$HOURS" =~ ^[1-9][0-9]{0,2}$ ]] || die "usage: ux-times.sh [hours]"
need node
WS=$("$AZ" monitor log-analytics workspace list -g "$RG" --query '[0].customerId' -o tsv)
[ -n "$WS" ] || die "no Log Analytics workspace in $RG"
QUERY="ContainerAppConsoleLogs_CL | where TimeGenerated between (ago(${HOURS}h) .. now()) and ContainerAppName_s == 'gateway'
| where Log_s contains '/api/identity/auth/login' or Log_s contains '/api/retrieval/' or Log_s contains '/api/registry/results/'
| extend j = parse_json(Log_s) | where tostring(j.message) == 'request'
| project ['time'] = tostring(j['time']), method = tostring(j.method), path = tostring(j.path), status = toint(j.status) | order by ['time'] asc"
"$AZ" monitor log-analytics query -w "$WS" --analytics-query "$(printf '%s' "$QUERY" | tr '\n' ' ')" -o json | node "$(azpath "$REPO_ROOT/scripts/ux-times.mjs")"
