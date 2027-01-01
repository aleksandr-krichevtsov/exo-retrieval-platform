#!/bin/bash
# End-to-end test of db/cloud/setup.mjs on a THROW-AWAY PostgreSQL server that imitates a managed one: the
# administrator (exo_pgadmin) is not a superuser, it only has CREATEROLE and CREATEDB, and it owns the database that
# the cloud template created. The test then runs what the Container Apps jobs run in the cloud:
#   init -> init again -> migrations -> test data -> the 40 database rules of verify.sh (the roles must be the same as
#   the roles of the Docker image) -> seed refuses to delete data -> seed --force -> promote.
#
#   I_AM_A_THROWAWAY_SERVER=yes PGHOST=127.0.0.1 PGPORT=5432 PG_SUPERUSER=postgres PG_SUPERUSER_PASSWORD=... \
#     bash db/cloud/test-cloud-setup.sh
#
# DANGER: it drops the database "exo" and the roles of the platform on that server (role names are cluster-wide).
set -euo pipefail
[ "${I_AM_A_THROWAWAY_SERVER:-}" = yes ] || { echo "refusing to run: set I_AM_A_THROWAWAY_SERVER=yes (the test drops database exo and the platform's roles)" >&2; exit 2; }
cd "$(dirname "$0")/.."   # db/
: "${PGHOST:?}" "${PGPORT:?}"
SU="${PG_SUPERUSER:-postgres}"
export PGPASSWORD_SU="${PG_SUPERUSER_PASSWORD:-}"
ADMIN_PW="Admin-test-pw-0Aa-$$"
export EXO_ADMIN_PASSWORD="test-exo-admin-pw" IDENTITY_APP_PASSWORD="test-identity-pw" CATALOG_APP_PASSWORD="test-catalog-pw"
export RETRIEVAL_APP_PASSWORD="test-retrieval-pw" REGISTRY_APP_PASSWORD="test-registry-pw" READONLY_PASSWORD="test-readonly-pw"

su_psql() { PGPASSWORD="$PGPASSWORD_SU" psql -h "$PGHOST" -p "$PGPORT" -U "$SU" -d postgres -v ON_ERROR_STOP=1 -qAt "$@"; }
as_admin() { PGPASSWORD="$EXO_ADMIN_PASSWORD" psql -h "$PGHOST" -p "$PGPORT" -U exo_admin -d exo -v ON_ERROR_STOP=1 -qAt "$@"; }
ok=0; bad=0
expect() { # expect <description> <expected> <actual>
  if [ "$2" = "$3" ]; then ok=$((ok+1)); echo "PASS  $1"; else bad=$((bad+1)); echo "FAIL  $1 (expected '$2', got '$3')"; fi
}

echo "== 0. A server like the managed one: administrator without superuser rights, empty database owned by it"
su_psql -c "DROP DATABASE IF EXISTS exo"
for r in exo_readonly registry_app retrieval_app catalog_app identity_app exo_admin app_read identity_rw catalog_rw retrieval_rw registry_rw exo_pgadmin; do
  su_psql -c "DROP ROLE IF EXISTS $r"
done
su_psql -c "CREATE ROLE exo_pgadmin LOGIN CREATEROLE CREATEDB NOSUPERUSER PASSWORD '$ADMIN_PW'"
su_psql -c "CREATE DATABASE exo OWNER exo_pgadmin"
# Like Azure Database for PostgreSQL: the schema public belongs to azure_pg_admin (not to pg_database_owner), and the
# server administrator is a member of azure_pg_admin.
su_psql -c "DO \$\$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='azure_pg_admin') THEN CREATE ROLE azure_pg_admin NOLOGIN; END IF; END \$\$"
su_psql -c "GRANT azure_pg_admin TO exo_pgadmin"
PGPASSWORD="$PGPASSWORD_SU" psql -h "$PGHOST" -p "$PGPORT" -U "$SU" -d exo -v ON_ERROR_STOP=1 -qAt -c "ALTER SCHEMA public OWNER TO azure_pg_admin"
expect "the schema public belongs to azure_pg_admin, as on Azure" "azure_pg_admin" "$(PGPASSWORD="$PGPASSWORD_SU" psql -h "$PGHOST" -p "$PGPORT" -U "$SU" -d exo -qAt -c "SELECT pg_get_userbyid(nspowner) FROM pg_namespace WHERE nspname='public'")"
expect "the administrator is not a superuser" "f" "$(su_psql -c "SELECT rolsuper FROM pg_roles WHERE rolname='exo_pgadmin'")"

echo "== 1. init as the server administrator (twice: it must be repeatable)"
export PGDATABASE=exo
PGUSER=exo_pgadmin PGPASSWORD="$ADMIN_PW" node cloud/setup.mjs init
PGUSER=exo_pgadmin PGPASSWORD="$ADMIN_PW" node cloud/setup.mjs init
expect "database owner is exo_admin" "exo_admin" "$(su_psql -c "SELECT pg_get_userbyid(datdba) FROM pg_database WHERE datname='exo'")"
expect "six login roles exist and none is a superuser" "6|0" \
  "$(su_psql -c "SELECT count(*), count(*) FILTER (WHERE rolsuper) FROM pg_roles WHERE rolname IN ('exo_admin','identity_app','catalog_app','retrieval_app','registry_app','exo_readonly')")"
expect "exo_admin may create in the schema public (migration table)" "t" "$(PGPASSWORD="$PGPASSWORD_SU" psql -h "$PGHOST" -p "$PGPORT" -U "$SU" -d exo -qAt -c "SELECT has_schema_privilege('exo_admin','public','CREATE')")"
expect "PUBLIC cannot connect to the database" "f" "$(su_psql -c "SELECT has_database_privilege('public','exo','CONNECT')" 2>/dev/null || echo f)"

echo "== 2. migrations as exo_admin (the migration job)"
DATABASE_URL="postgres://exo_admin@${PGHOST}:${PGPORT}/exo" PGPASSWORD="$EXO_ADMIN_PASSWORD" npm run -s migrate >/dev/null
expect "all migrations applied (version of the last one)" "0011_protect_ood_threshold" "$(as_admin -c "SELECT name FROM public.schema_migrations ORDER BY id DESC LIMIT 1")"

echo "== 3. the roles behave as the roles of the Docker image (verify.sh, 40 checks, on the test data)"
DATABASE_URL="postgres://exo_admin:${EXO_ADMIN_PASSWORD}@${PGHOST}:${PGPORT}/exo" bash scripts/load-test-data.sh >/dev/null
PGDATABASE=exo bash scripts/verify.sh | tail -1 | tee /tmp/cloud-verify.out
expect "verify.sh: all checks pass" "Passed: 40  Failed: 0" "$(sed 's/ \+/ /g; s/Passed: 40 Failed: 0/Passed: 40  Failed: 0/' /tmp/cloud-verify.out | head -1)"
rm -f /tmp/cloud-verify.out

echo "== 4. seed refuses to delete data without --force, then loads the model, grid and parameters"
if PGUSER=exo_admin PGPASSWORD="$EXO_ADMIN_PASSWORD" node cloud/setup.mjs seed 2>/tmp/cloud-seed.err; then expect "seed without --force refused" "refused" "ran"; else expect "seed without --force refused" "refused" "refused"; fi
grep -q -- "--force" /tmp/cloud-seed.err && expect "the refusal names --force" yes yes || expect "the refusal names --force" yes no
rm -f /tmp/cloud-seed.err
PGUSER=exo_admin PGPASSWORD="$EXO_ADMIN_PASSWORD" node cloud/setup.mjs seed --force
# the 5 accounts are the test data of step 3: the seed adds none (demo accounts are cut out of it, see setup.test.mjs)
expect "seed: 6 parameters, 1 model version, 52 grid bins, no account added" "6|1|52|5" \
  "$(as_admin -c "SELECT (SELECT count(*) FROM catalog.parameters), (SELECT count(*) FROM catalog.model_versions), (SELECT count(*) FROM retrieval.grid_bins), (SELECT count(*) FROM identity.users)")"
expect "seed again on the now empty tables works without --force" "ok" "$(PGUSER=exo_admin PGPASSWORD="$EXO_ADMIN_PASSWORD" node cloud/setup.mjs seed >/dev/null && echo ok || echo failed)"

echo "== 5. promote an account that registered through the web interface"
as_admin -c "INSERT INTO identity.users (email, full_name, password_hash) VALUES ('new.user@example.org','New User','\$argon2id\$v=19\$m=65536,t=3,p=4\$c2FsdHNhbHQ\$aGFzaGhhc2hoYXNo')"
as_admin -c "INSERT INTO identity.user_roles (user_id, role_id) SELECT user_id, 1 FROM identity.users WHERE email='new.user@example.org'"
run_promote() { PGUSER=exo_admin PGPASSWORD="$EXO_ADMIN_PASSWORD" node cloud/setup.mjs promote "$@" 2>&1 || true; }
expect "promote to curator" "promote: granted" "$(run_promote --email New.User@example.org --role curator)"
expect "promote again is harmless (e-mail and role from the environment, as the cloud job gets them)" "promote: already-had-role-or-account-inactive" "$(PROMOTE_EMAIL=new.user@example.org PROMOTE_ROLE=curator run_promote)"
expect "the account has researcher and curator" "curator,researcher" \
  "$(as_admin -c "SELECT string_agg(r.code, ',' ORDER BY r.code) FROM identity.user_roles ur JOIN identity.roles r USING (role_id) JOIN identity.users u USING (user_id) WHERE u.email='new.user@example.org'")"
case "$(run_promote --email nobody@example.org --role admin)" in *"no account"*) expect "unknown e-mail is an error" yes yes;; *) expect "unknown e-mail is an error" yes no;; esac
case "$(run_promote --email new.user@example.org --role superuser)" in *"usage"*) expect "unknown role is an error" yes yes;; *) expect "unknown role is an error" yes no;; esac

echo
echo "Passed: $ok  Failed: $bad"
[ "$bad" -eq 0 ]
