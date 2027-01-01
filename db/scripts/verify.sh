#!/bin/bash
# Checks that the database enforces its rules: access rights, constraints and triggers.
# Every statement runs inside a transaction that is rolled back, so the data stay unchanged.
# Requires the test data (db/scripts/load-test-data.sh).
#
# Usage (passwords as in your .env):
#   PGHOST=localhost PGPORT=5432 PGDATABASE=exo \
#   EXO_ADMIN_PASSWORD=... IDENTITY_APP_PASSWORD=... CATALOG_APP_PASSWORD=... \
#   RETRIEVAL_APP_PASSWORD=... REGISTRY_APP_PASSWORD=... READONLY_PASSWORD=... db/scripts/verify.sh
set -uo pipefail
: "${PGHOST:=localhost}" "${PGPORT:=5432}" "${PGDATABASE:=exo}"
export PGHOST PGPORT PGDATABASE

pass=0; fail=0

# check <role> <password> <ok|deny> <description> <sql>
check() {
  local role="$1" pw="$2" expect="$3" desc="$4" sql="$5" out status
  out=$(PGPASSWORD="$pw" psql -U "$role" -v ON_ERROR_STOP=1 -qAt -c "BEGIN; $sql; ROLLBACK;" 2>&1)
  status=$?
  if { [ "$expect" = ok ] && [ $status -eq 0 ]; } || { [ "$expect" = deny ] && [ $status -ne 0 ]; }; then
    pass=$((pass+1)); printf 'PASS  %-13s %s\n' "$role" "$desc"
  else
    fail=$((fail+1)); printf 'FAIL  %-13s %s\n      %s\n' "$role" "$desc" "$(echo "$out" | head -2)"
  fi
}

A="$EXO_ADMIN_PASSWORD"; I="$IDENTITY_APP_PASSWORD"; C="$CATALOG_APP_PASSWORD"
R="$RETRIEVAL_APP_PASSWORD"; G="$REGISTRY_APP_PASSWORD"; O="$READONLY_PASSWORD"
U1="00000000-0000-4000-8000-000000000001"
HASH='$argon2id$v=19$m=65536,t=3,p=4$c2FsdHNhbHQ$aGFzaGhhc2hoYXNo'

echo "== 1. Roles: nobody is a superuser; each service works only in its own schema"
check exo_admin "$A" ok   "no login role is a superuser" \
  "DO \$\$ BEGIN IF EXISTS (SELECT 1 FROM pg_roles WHERE rolsuper AND rolname IN ('exo_admin','identity_app','catalog_app','retrieval_app','registry_app','exo_readonly')) THEN RAISE EXCEPTION 'superuser found'; END IF; END \$\$"
check identity_app  "$I" ok   "reads its own table identity.users"            "SELECT count(*) FROM identity.users"
check identity_app  "$I" deny "cannot read registry.results"                  "SELECT count(*) FROM registry.results"
check catalog_app   "$C" ok   "writes its own table catalog.models"           "INSERT INTO catalog.models (code, name, stage) VALUES ('tmp-model', 'Tmp', 2)"
check catalog_app   "$C" deny "cannot read identity.users"                    "SELECT count(*) FROM identity.users"
check retrieval_app "$R" deny "cannot write registry.results"                 "DELETE FROM registry.results"
check registry_app  "$G" deny "cannot read retrieval.jobs"                    "SELECT count(*) FROM retrieval.jobs"
check registry_app  "$G" deny "cannot create tables (no DDL rights)"          "CREATE TABLE registry.tmp (x int)"
check exo_readonly  "$O" ok   "reads registry.results"                        "SELECT count(*) FROM registry.results"
check exo_readonly  "$O" deny "cannot change registry.results"                "UPDATE registry.results SET ood_score = 0"
check exo_readonly  "$O" deny "cannot read identity.users (personal data)"    "SELECT email FROM identity.users"
check exo_readonly  "$O" ok   "reads the masked view identity.users_masked"   "SELECT email_masked FROM identity.users_masked"
check exo_readonly  "$O" deny "cannot read identity.action_log"               "SELECT count(*) FROM identity.action_log"

echo "== 2. Constraints"
check identity_app  "$I" deny "e-mail must be unique regardless of case" \
  "INSERT INTO identity.users (email, full_name, password_hash) VALUES ('TOM.NOVAK@example.org', 'Copy', '$HASH')"
check identity_app  "$I" deny "plain-text password is rejected" \
  "INSERT INTO identity.users (email, full_name, password_hash) VALUES ('new@example.org', 'New User', 'secret123')"
check identity_app  "$I" deny "malformed e-mail is rejected" \
  "INSERT INTO identity.users (email, full_name, password_hash) VALUES ('not-an-email', 'New User', '$HASH')"
check identity_app  "$I" deny "only one open deletion request per user" \
  "INSERT INTO identity.deletion_requests (user_id) VALUES ('00000000-0000-4000-8000-000000000005')"
check identity_app  "$I" deny "erasure deadline cannot exceed 30 days" \
  "INSERT INTO identity.deletion_requests (user_id, due_at) VALUES ('$U1', now() + interval '45 days')"
check catalog_app   "$C" deny "an instance cannot be in two splits" \
  "INSERT INTO catalog.split_instances VALUES ('00000000-0000-4000-8000-000000000111', 'instance-0001', '00000000-0000-4000-8000-000000000123')"
check catalog_app   "$C" deny "an instance cannot join a split of another dataset version" \
  "INSERT INTO catalog.split_instances VALUES ('00000000-0000-4000-8000-000000000111', 'instance-9999', '00000000-0000-4000-8000-000000000125')"
check catalog_app   "$C" deny "checksum must be 64 hex characters" \
  "INSERT INTO catalog.dataset_versions (dataset_id, version_label, checksum_sha256, instance_count) VALUES ('00000000-0000-4000-8000-000000000101', 'bad', 'xyz', 1)"
check retrieval_app "$R" deny "same user cannot upload the same file twice" \
  "INSERT INTO retrieval.spectra (owner_user_id, grid_id, original_filename, checksum_sha256, source, reduction_pipeline) SELECT owner_user_id, grid_id, 'again.csv', checksum_sha256, source, reduction_pipeline FROM retrieval.spectra WHERE spectrum_id = '00000000-0000-4000-8000-000000000301'"
check retrieval_app "$R" deny "a spectrum without its source is rejected (US-5.1)" \
  "INSERT INTO retrieval.spectra (owner_user_id, grid_id, original_filename, checksum_sha256, source, reduction_pipeline) VALUES ('$U1', 1, 'x.csv', repeat('d', 64), NULL, 'none')"
check retrieval_app "$R" deny "a blank reduction pipeline is rejected (US-5.1)" \
  "INSERT INTO retrieval.spectra (owner_user_id, grid_id, original_filename, checksum_sha256, source, reduction_pipeline) VALUES ('$U1', 1, 'x.csv', repeat('d', 64), 'Simulation', '  ')"
check registry_app  "$G" deny "a provenance record without its source is rejected (US-5.1)" \
  "UPDATE registry.provenance_records SET spectrum_source = NULL WHERE result_id = (SELECT result_id FROM registry.results WHERE visibility_id = 1 LIMIT 1)"
check registry_app  "$G" deny "a blank reduction pipeline in a provenance record is rejected (US-5.1)" \
  "UPDATE registry.provenance_records SET reduction_pipeline = ' ' WHERE result_id = (SELECT result_id FROM registry.results WHERE visibility_id = 1 LIMIT 1)"
check retrieval_app "$R" deny "a point outside the grid is rejected" \
  "INSERT INTO retrieval.spectrum_points VALUES ('00000000-0000-4000-8000-000000000301', 1, 99, 0.01, 0.0001)"
check retrieval_app "$R" deny "uncertainty must be positive" \
  "UPDATE retrieval.spectrum_points SET depth_uncertainty = 0 WHERE spectrum_id = '00000000-0000-4000-8000-000000000301'"
check retrieval_app "$R" deny "a job cannot finish before it starts" \
  "UPDATE retrieval.jobs SET finished_at = started_at - interval '1 second' WHERE job_id = '00000000-0000-4000-8000-000000000501'"
check registry_app  "$G" deny "one result per job" \
  "INSERT INTO registry.results (job_id, owner_user_id, model_version_id, is_in_distribution, ood_score) VALUES ('00000000-0000-4000-8000-000000000501', '$U1', '00000000-0000-4000-8000-000000000211', true, 1)"
check registry_app  "$G" deny "a flagged result needs a reason" \
  "INSERT INTO registry.results (job_id, owner_user_id, model_version_id, is_in_distribution, ood_score) VALUES (gen_random_uuid(), '$U1', '00000000-0000-4000-8000-000000000211', false, 9)"
check registry_app  "$G" deny "interval bounds must be nested around the median" \
  "UPDATE registry.result_parameters SET ci68_low = median + 1 WHERE result_id = (SELECT result_id FROM registry.results WHERE job_id = '00000000-0000-4000-8000-000000000501')"
check registry_app  "$G" deny "a refused export needs a reason" \
  "INSERT INTO registry.exports (requested_by_user_id, export_format_id, is_refused) VALUES ('$U1', 1, true)"

echo "== 3. Triggers and procedures"
check registry_app  "$G" ok   "a private result can still be corrected" \
  "UPDATE registry.results SET ood_score = 1.2 WHERE job_id = '00000000-0000-4000-8000-000000000501'"
check registry_app  "$G" ok   "sharing sets shared_at automatically" \
  "UPDATE registry.results SET visibility_id = 2 WHERE job_id = '00000000-0000-4000-8000-000000000501'; DO \$\$ BEGIN IF (SELECT shared_at FROM registry.results WHERE job_id = '00000000-0000-4000-8000-000000000501') IS NULL THEN RAISE EXCEPTION 'shared_at not set'; END IF; END \$\$"
check registry_app  "$G" deny "a shared result cannot be changed" \
  "UPDATE registry.results SET ood_score = 0 WHERE job_id = '00000000-0000-4000-8000-000000000502'"
check registry_app  "$G" deny "the threshold of a shared result cannot be changed" \
  "UPDATE registry.results SET ood_threshold = COALESCE(ood_threshold, 0) + 1 WHERE job_id = '00000000-0000-4000-8000-000000000502'"
check registry_app  "$G" deny "a shared result cannot be made private again" \
  "UPDATE registry.results SET visibility_id = 1, shared_at = NULL WHERE job_id = '00000000-0000-4000-8000-000000000502'"
check registry_app  "$G" deny "a shared result cannot be deleted" \
  "DELETE FROM registry.results WHERE job_id = '00000000-0000-4000-8000-000000000502'"
check registry_app  "$G" deny "values of a shared result cannot be changed" \
  "UPDATE registry.result_parameters SET median = median WHERE result_id = (SELECT result_id FROM registry.results WHERE job_id = '00000000-0000-4000-8000-000000000502')"
check registry_app  "$G" deny "a public identifier cannot be replaced" \
  "UPDATE registry.results SET public_identifier = 'exo.test.other-0002' WHERE public_identifier = 'exo.test.result-0001'"
check identity_app  "$I" ok   "updated_at is refreshed by the trigger" \
  "UPDATE identity.users SET full_name = 'Tom J. Novak' WHERE user_id = '$U1'; DO \$\$ BEGIN IF (SELECT updated_at = created_at FROM identity.users WHERE user_id = '$U1') THEN RAISE EXCEPTION 'updated_at not refreshed'; END IF; END \$\$"
check identity_app  "$I" ok   "anonymize_user erases personal data and closes the request" \
  "CALL identity.anonymize_user('00000000-0000-4000-8000-000000000005'); DO \$\$ BEGIN IF EXISTS (SELECT 1 FROM identity.users WHERE user_id = '00000000-0000-4000-8000-000000000005' AND (email LIKE 'leaving%' OR is_active)) OR EXISTS (SELECT 1 FROM identity.deletion_requests WHERE user_id = '00000000-0000-4000-8000-000000000005' AND completed_at IS NULL) THEN RAISE EXCEPTION 'not anonymised'; END IF; END \$\$"
check identity_app  "$I" ok   "purge_action_log removes entries older than 12 months" \
  "DO \$\$ BEGIN IF identity.purge_action_log() <> 1 THEN RAISE EXCEPTION 'expected exactly one old entry'; END IF; END \$\$"

echo
echo "Passed: $pass   Failed: $fail"
[ "$fail" -eq 0 ]
