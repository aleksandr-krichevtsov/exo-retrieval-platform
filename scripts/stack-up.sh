#!/usr/bin/env bash
# One-command stack startup enforcing the explicit boot sequence:
#   1. Start PostgreSQL (`db`) and wait until healthy
#   2. Apply idempotent database migrations (`migrate`)
#   3. Development only: load synthetic test data if the database is empty (or when `--reload-test-data` is passed)
#   4. Start the application and observability containers and wait until healthy
#
#   bash scripts/stack-up.sh                     development stack (uses .env)
#   bash scripts/stack-up.sh --build             development stack, rebuilding images first
#   bash scripts/stack-up.sh --reload-test-data  development stack, explicitly resetting synthetic test data
#   bash scripts/stack-up.sh --prod              production-like stack (uses ./secrets/ and EXO_VERSION; never loads test data)
set -euo pipefail
cd "$(dirname "$0")/.."

MODE=dev
BUILD=0
RELOAD_TEST_DATA=0

while [ $# -gt 0 ]; do
  case "$1" in
    --prod) MODE=prod ;;
    --build) BUILD=1 ;;
    --reload-test-data) RELOAD_TEST_DATA=1 ;;
    *) echo "unknown option: $1" >&2; exit 2 ;;
  esac
  shift
done

if [ "$MODE" = "prod" ]; then
  if [ "$RELOAD_TEST_DATA" = "1" ]; then
    echo "error: --reload-test-data is not allowed with --prod" >&2
    exit 2
  fi
  : "${EXO_VERSION:?Set EXO_VERSION (e.g. export EXO_VERSION=$(tr -d '[:space:]' < VERSION)) before --prod}"
  if [ ! -d "secrets" ]; then
    echo "error: ./secrets/ not found; run 'node scripts/make-secrets.mjs' first" >&2
    exit 2
  fi
  COMPOSE=(docker compose -f docker-compose.yml -f docker-compose.prod.yml)
else
  if [ ! -f ".env" ]; then
    echo "error: .env not found; copy .env.example to .env and set your own passwords first" >&2
    exit 2
  fi
  COMPOSE=(docker compose)
fi

BUILD_ARGS=()
if [ "$BUILD" = "1" ]; then
  BUILD_ARGS=(--build)
fi

echo "== 1/4 Starting PostgreSQL (db) and waiting for healthcheck"
"${COMPOSE[@]}" up -d --wait db

echo "== 2/4 Running database migrations (migrate)"
if [ "$BUILD" = "1" ]; then
  "${COMPOSE[@]}" --profile tools build migrate
fi
"${COMPOSE[@]}" --profile tools run --rm migrate

if [ "$MODE" = "dev" ]; then
  user_count="$("${COMPOSE[@]}" exec -T db psql -U postgres -d exo -tAc 'SELECT count(*) FROM identity.users' | tr -d '[:space:]')"
  if [ "$RELOAD_TEST_DATA" = "1" ] || [ "${user_count:-0}" = "0" ]; then
    echo "== 3/4 Loading development test data (dbtools)"
    "${COMPOSE[@]}" --profile tools run --rm dbtools bash db/scripts/load-test-data.sh
  else
    echo "== 3/4 Skipping test data load (database already contains ${user_count} user(s); pass --reload-test-data to reset)"
  fi
else
  echo "== 3/4 Skipping test data load (production mode)"
fi

echo "== 4/4 Starting platform services and waiting until healthy"
"${COMPOSE[@]}" up -d ${BUILD_ARGS[@]+"${BUILD_ARGS[@]}"} --wait

if [ "$MODE" = "prod" ]; then
  echo "Stack is healthy (production mode). Web: http://127.0.0.1:${WEB_PORT:-8081}  Grafana: http://127.0.0.1:${GRAFANA_PORT:-3000}"
else
  echo "Stack is healthy (development mode). Web: http://localhost:${WEB_PORT:-8081}  Gateway: http://localhost:${GATEWAY_PORT:-8080}  Grafana: http://localhost:${GRAFANA_PORT:-3000}"
fi
