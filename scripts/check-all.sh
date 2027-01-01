#!/bin/bash
# WARNING: reloads the TEST DATA into the database DATABASE_URL points to (db/scripts/load-test-data.sh empties the
# tables first). Never point it at a database whose data you want to keep.
#
# Every automated check of the back end in one run, from fresh test data; prints a summary table, full output per
# step in logs/check-all/<step>.log. Used for the numbers in docs/backend/README.md (local run) and mirrors the CI
# workflow (.github/workflows/ci.yml).
#
#   bash scripts/check-all.sh
#
# Needs: Node.js 22 with `npm ci` done in services/, db/ and docs/api/tools/; Python 3.12 with
# services/inference/requirements*.txt and services/assistant/requirements*.txt installed (PYTHON, default python3); PostgreSQL with the roles and migrations
# (db/bootstrap, `npm run migrate` in db/), RabbitMQ and optionally Redis; the services of the stack NOT running.
# Environment as in .env: PGHOST, PGPORT, EXO_ADMIN_PASSWORD, IDENTITY_APP_PASSWORD, CATALOG_APP_PASSWORD,
# RETRIEVAL_APP_PASSWORD, REGISTRY_APP_PASSWORD, READONLY_PASSWORD, JWT_SECRET, INTERNAL_TOKEN, AMQP_URL [, REDIS_URL].
set -uo pipefail
cd "$(dirname "$0")/.."
ROOT=$(pwd); LOGS=$ROOT/logs/check-all; mkdir -p "$LOGS"
PYTHON=${PYTHON:-python3}
export DATABASE_URL="postgres://exo_admin:${EXO_ADMIN_PASSWORD:?}@${PGHOST:?}:${PGPORT:?}/${PGDATABASE:-exo}"
declare -a ROWS; FAILED=0

# step <name> <command...>: runs the command, keeps its output, records PASS/FAIL and the last summary line
step() {
  local name=$1; shift
  local log="$LOGS/$name.log"
  if (cd "$ROOT" && "$@") > "$log" 2>&1; then status=PASS; else status=FAIL; FAILED=$((FAILED + 1)); fi
  local summary
  summary=$(grep -E "Passed:|^# (pass|fail) |Coverage:|^TOTAL|found [0-9]+ vulnerabilities|No known vulnerabilities|Contract test|valid|problems|Ran [0-9]+ tests" "$log" | tail -n 3 | tr '\n' ' ' | cut -c1-170)
  ROWS+=("$(printf '%-22s %-5s %s' "$name" "$status" "$summary")")
  echo "$status  $name"
}
fresh_data() { bash db/scripts/load-test-data.sh > /dev/null; }

step build              bash -c 'cd services && npm run -s build'
step lint-node          bash -c 'cd services && npm run -s lint'
step unit-node          bash -c 'cd services && node scripts/coverage.mjs --min-lines 73 --min-branches 80 --min-functions 72'
step lint-python        bash -c "cd services/inference && $PYTHON -m pyflakes *.py"
step unit-python        bash -c "cd services/inference && $PYTHON -m coverage run -m unittest && $PYTHON -m coverage report"
step lint-assistant     bash -c "cd services/assistant && $PYTHON -m pyflakes *.py scripts tests"
step unit-assistant     bash -c "cd services/assistant && $PYTHON -m coverage run -m unittest discover -s tests -t . && $PYTHON -m coverage report"
step docs-assistant     bash -c "cd services/assistant && $PYTHON scripts/build_corpus.py --check && $PYTHON scripts/write_prompt_docs.py --check && $PYTHON scripts/ingest_papers.py --check && $PYTHON scripts/eval_retrieval.py --check"
step audit-services     bash -c 'cd services && npm audit'
step audit-db           bash -c 'cd db && npm audit --omit=dev'
step audit-python       bash -c "cd services/inference && $PYTHON -m pip_audit -r requirements.txt"
step audit-assistant    bash -c "cd services/assistant && $PYTHON -m pip_audit -r requirements.txt"
step db-migrate         bash -c 'cd db && npm run -s migrate'
fresh_data
step db-verify          bash db/scripts/verify.sh
fresh_data
step integration-node   bash -c 'cd services && node scripts/coverage.mjs --integration --min-lines 84 --min-branches 80 --min-functions 78'
cp services/coverage/summary.txt "$LOGS/coverage-node-all.txt" 2>/dev/null
fresh_data
if bash scripts/start-services.sh > "$LOGS/start-services.log" 2>&1; then
  step e2e              bash scripts/e2e.sh http://localhost:8080
  step contract         bash -c 'cd docs/api/tools && npm run -s contract'
  step asyncapi         bash -c 'cd docs/api/tools && npm run -s asyncapi'
else
  ROWS+=("$(printf '%-22s %-5s %s' start-services FAIL "see $LOGS/start-services.log")"); FAILED=$((FAILED + 1))
fi
bash scripts/stop-services.sh > /dev/null

echo
echo "Back-end checks $(date -u +%Y-%m-%dT%H:%MZ), commit $(git describe --always --dirty 2>/dev/null || echo "?")"
printf '%s\n' "${ROWS[@]}" | tee "$LOGS/summary.txt"
echo "Steps failed: $FAILED   (logs: logs/check-all/)"
[ "$FAILED" -eq 0 ]
