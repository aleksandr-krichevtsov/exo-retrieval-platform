-- Up Migration
-- Views: masked personal data for read-only access, and ready-made queries for the registry.

-- Masking: the read-only role never sees real e-mail addresses or names.
CREATE VIEW identity.users_masked AS
SELECT u.user_id,
       left(u.email, 1) || '***@' || split_part(u.email, '@', 2) AS email_masked,
       left(u.full_name, 1) || '.'                               AS name_initial,
       u.is_active,
       u.created_at
FROM identity.users AS u;
COMMENT ON VIEW identity.users_masked IS 'Users with masked e-mail and name. The read-only role gets this view instead of the table.';

GRANT USAGE ON SCHEMA identity TO app_read;
GRANT SELECT ON identity.users_masked TO app_read;
GRANT SELECT ON identity.roles, identity.user_roles, identity.action_types TO app_read;
-- app_read has NO access to identity.users, identity.deletion_requests or identity.action_log.
-- Default privileges of schema identity grant nothing to app_read, so new tables stay closed.

-- Shared and public results in one flat row per parameter (used by search and export, UC-2).
CREATE VIEW registry.shared_result_values AS
SELECT r.result_id,
       r.public_identifier,
       v.code                AS visibility,
       r.model_version_id,
       r.is_in_distribution,
       r.ood_reason,
       r.shared_at,
       p.parameter_id,
       p.median,
       p.ci68_low, p.ci68_high,
       p.ci95_low, p.ci95_high,
       pr.spectrum_sha256,
       pr.model_artifact_sha256,
       pr.dataset_version_id,
       pr.software_version
FROM registry.results            AS r
JOIN registry.visibilities       AS v  ON v.visibility_id = r.visibility_id
JOIN registry.result_parameters  AS p  ON p.result_id = r.result_id
JOIN registry.provenance_records AS pr ON pr.result_id = r.result_id
WHERE r.visibility_id > 1;
COMMENT ON VIEW registry.shared_result_values IS 'Shared and public results with their values and provenance; private results are excluded.';

-- Progress of a batch (US-2.2): how many jobs are in each state.
CREATE VIEW retrieval.batch_progress AS
SELECT b.batch_id,
       b.owner_user_id,
       b.label,
       b.submitted_at,
       count(j.job_id)                                   AS jobs_total,
       count(j.job_id) FILTER (WHERE s.code = 'succeeded') AS jobs_succeeded,
       count(j.job_id) FILTER (WHERE s.code = 'failed')    AS jobs_failed,
       count(j.job_id) FILTER (WHERE NOT s.is_final)       AS jobs_open,
       max(j.finished_at)                                AS last_finished_at
FROM retrieval.batches AS b
LEFT JOIN retrieval.jobs AS j ON j.batch_id = b.batch_id
LEFT JOIN retrieval.job_statuses AS s ON s.job_status_id = j.job_status_id
GROUP BY b.batch_id;
COMMENT ON VIEW retrieval.batch_progress IS 'Number of jobs per state for every batch.';

-- Down Migration
DROP VIEW retrieval.batch_progress;
DROP VIEW registry.shared_result_values;
REVOKE SELECT ON identity.roles, identity.user_roles, identity.action_types FROM app_read;
DROP VIEW identity.users_masked;
REVOKE USAGE ON SCHEMA identity FROM app_read;
