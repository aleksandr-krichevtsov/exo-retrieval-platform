#!/bin/sh
# Entrypoint of the migration image: when EXO_ADMIN_PASSWORD_FILE is set (Docker secret), the password is read from
# that file and handed to the PostgreSQL client library as PGPASSWORD, so DATABASE_URL needs no password.
set -eu
if [ -n "${EXO_ADMIN_PASSWORD_FILE:-}" ]; then
  PGPASSWORD="$(cat "$EXO_ADMIN_PASSWORD_FILE")"
  export PGPASSWORD
fi
exec "$@"
