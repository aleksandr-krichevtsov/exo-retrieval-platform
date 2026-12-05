#!/bin/bash
# Bootstrap: runs ONCE, as the PostgreSQL superuser, when the database volume is first created
# (the official postgres image executes /docker-entrypoint-initdb.d/*.sh).
# It creates the roles and hands the database over to a non-superuser owner.
# All later structure changes are done by versioned migrations (db/migrations) as exo_admin.
# Passwords come from environment variables (.env, never committed).
set -euo pipefail

# Docker secrets: NAME_FILE (a path) fills NAME, as the official image does for POSTGRES_PASSWORD_FILE.
for name in EXO_ADMIN_PASSWORD IDENTITY_APP_PASSWORD CATALOG_APP_PASSWORD RETRIEVAL_APP_PASSWORD REGISTRY_APP_PASSWORD READONLY_PASSWORD; do
  file_var="${name}_FILE"
  if [ -n "${!file_var:-}" ]; then export "$name"="$(cat "${!file_var}")"; fi
done

: "${POSTGRES_DB:?}" "${EXO_ADMIN_PASSWORD:?}" "${IDENTITY_APP_PASSWORD:?}" "${CATALOG_APP_PASSWORD:?}"
: "${RETRIEVAL_APP_PASSWORD:?}" "${REGISTRY_APP_PASSWORD:?}" "${READONLY_PASSWORD:?}"

psql -v ON_ERROR_STOP=1 --username "${POSTGRES_USER:-postgres}" --dbname "$POSTGRES_DB" \
  -v db="$POSTGRES_DB" \
  -v admin_pw="$EXO_ADMIN_PASSWORD" \
  -v identity_pw="$IDENTITY_APP_PASSWORD" \
  -v catalog_pw="$CATALOG_APP_PASSWORD" \
  -v retrieval_pw="$RETRIEVAL_APP_PASSWORD" \
  -v registry_pw="$REGISTRY_APP_PASSWORD" \
  -v readonly_pw="$READONLY_PASSWORD" <<'SQL'
-- Group roles (no login): privileges are granted to groups, logins only inherit them.
CREATE ROLE app_read NOLOGIN;           -- read-only access for reporting
CREATE ROLE identity_rw NOLOGIN;        -- read/write inside schema identity
CREATE ROLE catalog_rw NOLOGIN;         -- read/write inside schema catalog
CREATE ROLE retrieval_rw NOLOGIN;       -- read/write inside schema retrieval
CREATE ROLE registry_rw NOLOGIN;        -- read/write inside schema registry

-- Admin role: owns the database objects and runs migrations. NOT a superuser.
CREATE ROLE exo_admin LOGIN PASSWORD :'admin_pw' NOSUPERUSER NOCREATEDB NOCREATEROLE;

-- One login per service: a service can touch only its own schema.
CREATE ROLE identity_app  LOGIN PASSWORD :'identity_pw'  NOSUPERUSER NOCREATEDB NOCREATEROLE IN ROLE identity_rw;
CREATE ROLE catalog_app   LOGIN PASSWORD :'catalog_pw'   NOSUPERUSER NOCREATEDB NOCREATEROLE IN ROLE catalog_rw;
CREATE ROLE retrieval_app LOGIN PASSWORD :'retrieval_pw' NOSUPERUSER NOCREATEDB NOCREATEROLE IN ROLE retrieval_rw;
CREATE ROLE registry_app  LOGIN PASSWORD :'registry_pw'  NOSUPERUSER NOCREATEDB NOCREATEROLE IN ROLE registry_rw;
CREATE ROLE exo_readonly  LOGIN PASSWORD :'readonly_pw'  NOSUPERUSER NOCREATEDB NOCREATEROLE IN ROLE app_read;

-- The database belongs to exo_admin; nobody connects or creates objects by default.
ALTER DATABASE :"db" OWNER TO exo_admin;
REVOKE ALL ON DATABASE :"db" FROM PUBLIC;
REVOKE ALL ON SCHEMA public FROM PUBLIC;
GRANT CONNECT ON DATABASE :"db"
  TO exo_admin, identity_app, catalog_app, retrieval_app, registry_app, exo_readonly;
SQL
