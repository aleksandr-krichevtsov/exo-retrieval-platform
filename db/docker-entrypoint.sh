#!/bin/sh
# Entrypoint of the migration image: when EXO_ADMIN_PASSWORD_FILE is set (Docker secret), the password is read from
# that file and handed to the PostgreSQL client library as PGPASSWORD, so DATABASE_URL needs no password.
set -eu
if [ -n "${EXO_ADMIN_PASSWORD_FILE:-}" ]; then
  PGPASSWORD="$(cat "$EXO_ADMIN_PASSWORD_FILE")"
  export PGPASSWORD
fi
# Backwards-compatible mapping: npm is removed from the runtime image, so map legacy `npm run migrate` calls directly.
if [ "${1:-}" = "npm" ] && [ "${2:-}" = "run" ] && [ "${3:-}" = "migrate" ]; then
  set -- ./node_modules/.bin/node-pg-migrate up --migrations-dir migrations --migrations-table schema_migrations --migrations-schema public
fi
exec "$@"
