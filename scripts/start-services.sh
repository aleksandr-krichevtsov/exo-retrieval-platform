#!/bin/bash
# Starts the services WITHOUT Docker (CI and checks): the six Node services from services/*/dist and the inference
# service (Python). Infrastructure (PostgreSQL with migrations, RabbitMQ, optionally Redis) must already run.
#
#   bash scripts/start-services.sh        # then: bash scripts/e2e.sh http://localhost:8080
#   bash scripts/stop-services.sh
#
# Configuration from the environment (the same names as .env): PGHOST, PGPORT, IDENTITY_APP_PASSWORD,
# CATALOG_APP_PASSWORD, RETRIEVAL_APP_PASSWORD, REGISTRY_APP_PASSWORD, JWT_SECRET, INTERNAL_TOKEN, AMQP_URL,
# optional REDIS_URL, PYTHON (default python3), LOG_DIR (default logs/services). Ports: identity 3001, catalog 3002,
# retrieval 3003, registry 3004, analytics 3005, gateway 8080, inference 8000, assistant 8100 (optional); metrics 9461-9466.
set -euo pipefail
cd "$(dirname "$0")/.."
: "${PGHOST:?}" "${PGPORT:?}" "${JWT_SECRET:?}" "${INTERNAL_TOKEN:?}" "${AMQP_URL:?}"
: "${IDENTITY_APP_PASSWORD:?}" "${CATALOG_APP_PASSWORD:?}" "${RETRIEVAL_APP_PASSWORD:?}" "${REGISTRY_APP_PASSWORD:?}"
LOG_DIR=${LOG_DIR:-logs/services}; PYTHON=${PYTHON:-python3}
mkdir -p "$LOG_DIR"; : > "$LOG_DIR/pids"
db() { echo "postgres://$1:$2@$PGHOST:$PGPORT/${PGDATABASE:-exo}"; }
start() { # name, then the command; the PID is kept for stop-services.sh
  local name=$1; shift
  "$@" > "$LOG_DIR/$name.log" 2>&1 &
  echo "$! $name" >> "$LOG_DIR/pids"
}
export JWT_SECRET INTERNAL_TOKEN AMQP_URL CATALOG_URL=http://127.0.0.1:3002 REGISTRY_URL=http://127.0.0.1:3004
[ -n "${REDIS_URL:-}" ] && export REDIS_URL
start identity  env SERVICE=identity  PORT=3001 METRICS_PORT=9461 DATABASE_URL="$(db identity_app "$IDENTITY_APP_PASSWORD")" \
  SMTP_HOST="${SMTP_HOST:-}" SMTP_PORT="${SMTP_PORT:-1025}" node services/identity/dist/main.js
start catalog   env SERVICE=catalog   PORT=3002 METRICS_PORT=9462 DATABASE_URL="$(db catalog_app "$CATALOG_APP_PASSWORD")" node services/catalog/dist/main.js
start retrieval env SERVICE=retrieval PORT=3003 METRICS_PORT=9463 DATABASE_URL="$(db retrieval_app "$RETRIEVAL_APP_PASSWORD")" node services/retrieval/dist/main.js
start registry  env SERVICE=registry  PORT=3004 METRICS_PORT=9464 DATABASE_URL="$(db registry_app "$REGISTRY_APP_PASSWORD")" node services/registry/dist/main.js
start analytics env SERVICE=analytics PORT=3005 METRICS_PORT=9466 node services/analytics/dist/main.js
start inference env -C services/inference PORT=8000 OTEL_SERVICE_NAME=inference MODEL_BACKEND="${MODEL_BACKEND:-stub}" "$PYTHON" main.py
# The AI assistant is optional (START_ASSISTANT=1; its Python packages: services/assistant/requirements.txt). Without it the gateway
# has no /api/assistant route.
ASSISTANT_ENV=()
if [ "${START_ASSISTANT:-0}" = 1 ]; then
  start assistant env -C services/assistant PORT=8100 OTEL_SERVICE_NAME=assistant DATA_DIR="${ASSISTANT_DATA_DIR:-/tmp/exo-assistant}" \
    PLATFORM_API_URL=http://127.0.0.1:8080 GEMINI_API_KEY="${GEMINI_API_KEY:-}" "$PYTHON" main.py
  ASSISTANT_ENV=(ASSISTANT_URL=http://127.0.0.1:8100)
fi
start gateway   env SERVICE=gateway ${ASSISTANT_ENV[@]+"${ASSISTANT_ENV[@]}"} ANALYTICS_URL=http://127.0.0.1:3005 PORT=8080 METRICS_PORT=9465 IDENTITY_URL=http://127.0.0.1:3001 CATALOG_URL=http://127.0.0.1:3002 \
  RETRIEVAL_URL=http://127.0.0.1:3003 REGISTRY_URL=http://127.0.0.1:3004 RATE_LIMIT_PER_MINUTE=600 RATE_LIMIT_BURST=100 node services/gateway/dist/main.js

for i in $(seq 1 60); do
  if curl -sf --noproxy '*' http://127.0.0.1:8080/health/ready > /dev/null && curl -sf --noproxy '*' http://127.0.0.1:8000/health/ready > /dev/null; then
    echo "services ready (logs in $LOG_DIR)"; exit 0
  fi
  sleep 1
done
echo "services NOT ready after 60 s; last log lines:"; tail -n 5 "$LOG_DIR"/*.log; exit 1
