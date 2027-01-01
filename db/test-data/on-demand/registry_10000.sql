-- Fills the registry up to 10,000 results that a curator can find (BA US-5.2 and NFR-2: a search over 10,000 results in
-- at most 2 s). Invented values, for a throw-away local database only; load-test-data.sh does not load this folder. Run as the owner of the schema after
-- 01_test_data.sql:  psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f db/test-data/on-demand/registry_10000.sql
-- Then: node scripts/registry-search-check.mjs --base http://localhost:8080
-- Three parameters per result, as in the test data; 20 target names; every tenth result is flagged.
BEGIN;
CREATE TEMPORARY TABLE new_results ON COMMIT DROP AS
SELECT gen_random_uuid() AS result_id, gen_random_uuid() AS job_id, i
FROM generate_series(1, 10000 - (SELECT count(*) FROM registry.results WHERE visibility_id > 1)::int) AS i;

INSERT INTO registry.results (result_id, job_id, owner_user_id, model_version_id, is_in_distribution, ood_score,
                              ood_threshold, ood_reason, created_at)
SELECT result_id, job_id, '00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000211',
       i % 10 <> 0, CASE WHEN i % 10 = 0 THEN 9.4 ELSE 1.1 END, 3.0,
       CASE WHEN i % 10 = 0 THEN 'Invented flag of the load test' END, now() - i * interval '1 minute'
FROM new_results;

INSERT INTO registry.result_parameters (result_id, parameter_id, median, ci68_low, ci68_high, ci95_low, ci95_high)
SELECT n.result_id, p.parameter_id, v.m, v.m - 0.3, v.m + 0.3, v.m - 0.6, v.m + 0.6
FROM new_results AS n
CROSS JOIN catalog.parameters AS p
CROSS JOIN LATERAL (SELECT CASE p.parameter_id WHEN 1 THEN 500 + n.i % 2000 ELSE -2 - (n.i % 100) / 10.0 END::double precision AS m) AS v
WHERE p.parameter_id <= 3;

INSERT INTO registry.provenance_records (result_id, spectrum_sha256, model_artifact_sha256, dataset_version_id, software_version,
                                         activity_started_at, activity_ended_at, agent_user_id, agent_service,
                                         spectrum_source, reduction_pipeline, target_name)
SELECT result_id, encode(sha256(result_id::text::bytea), 'hex'), repeat('a', 64), '00000000-0000-4000-8000-000000000111',
       'stub-load-test', now(), now(), '00000000-0000-4000-8000-000000000001', 'retrieval-service',
       'Invented data of the load test', 'none', 'Load-Test ' || (i % 20 + 1) || ' b'
FROM new_results;

UPDATE registry.results AS r SET visibility_id = 2 FROM new_results AS n WHERE n.result_id = r.result_id;
COMMIT;
ANALYZE registry.results; ANALYZE registry.result_parameters; ANALYZE registry.provenance_records;
