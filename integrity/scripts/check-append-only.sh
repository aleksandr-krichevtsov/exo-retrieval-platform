#!/usr/bin/env bash
# The experiment log may only grow: the version of integrity/log/experiment-log.jsonl at <base-ref> must be a byte
# prefix of the working-tree version. This catches a rewrite that recomputes every hash (the chain alone cannot).
# Usage: integrity/scripts/check-append-only.sh <base-ref-or-commit>      exit 0 ok, 1 violated, 2 usage/git error
set -euo pipefail
BASE="${1:?usage: check-append-only.sh <base-ref>}"
LOG="integrity/log/experiment-log.jsonl"
cd "$(dirname "$0")/../.."
if ! git rev-parse --verify --quiet "${BASE}^{commit}" >/dev/null; then echo "error: unknown ref ${BASE}" >&2; exit 2; fi
if ! git cat-file -e "${BASE}:${LOG}" 2>/dev/null; then echo "ok: ${LOG} does not exist at ${BASE} (new file)"; exit 0; fi
OLD_SIZE=$(git cat-file -s "${BASE}:${LOG}")
[ -f "$LOG" ] || { echo "FAIL: ${LOG} existed at ${BASE} and is gone"; exit 1; }
if git show "${BASE}:${LOG}" | cmp -s -n "$OLD_SIZE" - "$LOG" && [ "$(wc -c < "$LOG")" -ge "$OLD_SIZE" ]; then
  echo "ok: ${LOG} extends the version at ${BASE} ($OLD_SIZE -> $(wc -c < "$LOG") bytes)"
else
  echo "FAIL: ${LOG} is not an extension of the version at ${BASE}"; exit 1
fi
