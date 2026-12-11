#!/bin/bash
# Loads the real 52-bin ABC wavelength grid (`abc-52`), the six ABC atmospheric parameters, the `abc-v1` dataset
# version with its SHA-256 manifest, and the trained neural surrogate model version into PostgreSQL for running
# the platform with `MODEL_BACKEND=surrogate` (instead of the 8-bin `demo-8` test fixture of `load-test-data.sh`).
#
# Usage (as exo_admin, after migrations):
#   docker compose run --rm dbtools bash db/scripts/load-abc-model.sh          # no local psql needed
#   DATABASE_URL=postgres://exo_admin:...@127.0.0.1:5432/exo bash db/scripts/load-abc-model.sh   # host psql
# WARNING: the seed empties the data tables (TRUNCATE of spectra, jobs, results, exports and provenance records, with
# the protection triggers switched off for the load) — run it only on a test or new database.
# The seed replaces the 8-bin test fixture: db/scripts/verify.sh and scripts/e2e.sh check that fixture, so run
# db/scripts/load-test-data.sh again (with MODEL_BACKEND=stub) before using them.
#
# Cache: the services cache the grid, parameters and model versions in Redis (TTL up to 300 s), because reference
# data normally change only by migrations. After a reseed the old entries must go, otherwise the gateway serves the
# old grid and jobs use the old model version until the TTL ends. With REDIS_URL set and redis-cli available, this
# script deletes the platform's keys (exo:*); otherwise it prints the command to run (the same applies after
# load-test-data.sh when switching back).
set -euo pipefail
cd "$(dirname "$0")/.."
: "${DATABASE_URL:?Set DATABASE_URL to the exo_admin connection string}"
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f seeds/01_abc_surrogate.sql
echo "Loaded 52-bin ABC wavelength grid, 6 parameters and trained surrogate model version."
if [ -n "${REDIS_URL:-}" ] && command -v redis-cli >/dev/null 2>&1; then
  n=$(redis-cli -u "$REDIS_URL" --no-auth-warning --scan --pattern 'exo:*' | xargs -r redis-cli -u "$REDIS_URL" --no-auth-warning del | awk '{s+=$1} END {print s+0}')
  echo "Deleted $n cached entries (exo:*) from Redis."
else
  echo "Now clear the services' cache: docker compose restart redis   (or wait 5 minutes for the TTLs to expire)."
fi
