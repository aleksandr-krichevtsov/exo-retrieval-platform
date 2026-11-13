#!/bin/bash
# Loads the test data (db/test-data/*.sql) as exo_admin. Repeatable.
# Usage: DATABASE_URL=postgres://exo_admin:<password>@localhost:5432/exo db/scripts/load-test-data.sh
set -euo pipefail
: "${DATABASE_URL:?Set DATABASE_URL to the exo_admin connection string}"
cd "$(dirname "$0")/.."
for f in test-data/*.sql; do
  echo "Loading $f"
  psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -q -f "$f"
done
echo "Test data loaded."
