-- Up Migration
-- The reliability panel of the result page shows the distance score next to the threshold that decided the flag
-- (UX specification, Figure 7). The threshold belongs to the model run, so it is stored with the result.

ALTER TABLE registry.results ADD COLUMN ood_threshold double precision CHECK (ood_threshold > 0);
COMMENT ON COLUMN registry.results.ood_threshold IS 'Threshold of the out-of-distribution score used for this run; the result is flagged when ood_score is above it. NULL for results stored before this column existed.';

-- Down Migration
ALTER TABLE registry.results DROP COLUMN ood_threshold;
