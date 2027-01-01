-- Up Migration
-- Migration 0009 added registry.results.ood_threshold after the trigger of migration 0007 had been written, so the
-- threshold of a shared result could still be changed. The flag of a published record is read as "score above
-- threshold", so the threshold is part of the record and is frozen with it.

CREATE OR REPLACE FUNCTION registry.protect_shared_result() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    IF TG_OP = 'DELETE' THEN
        IF OLD.visibility_id > 1 THEN
            RAISE EXCEPTION 'Result % is shared and cannot be deleted', OLD.result_id
                USING ERRCODE = 'integrity_constraint_violation';
        END IF;
        RETURN OLD;
    END IF;

    IF OLD.visibility_id = 1 AND NEW.visibility_id > 1 THEN
        NEW.shared_at := now();                       -- the moment of sharing is set by the database
    ELSIF OLD.visibility_id > 1 THEN
        IF NEW.visibility_id < OLD.visibility_id THEN
            RAISE EXCEPTION 'Result % is shared; its visibility cannot be lowered', OLD.result_id
                USING ERRCODE = 'integrity_constraint_violation';
        END IF;
        IF (NEW.job_id, NEW.owner_user_id, NEW.model_version_id, NEW.is_in_distribution,
            NEW.ood_score, NEW.ood_threshold, NEW.ood_reason, NEW.created_at, NEW.shared_at)
           IS DISTINCT FROM
           (OLD.job_id, OLD.owner_user_id, OLD.model_version_id, OLD.is_in_distribution,
            OLD.ood_score, OLD.ood_threshold, OLD.ood_reason, OLD.created_at, OLD.shared_at)
           OR (OLD.public_identifier IS NOT NULL
               AND NEW.public_identifier IS DISTINCT FROM OLD.public_identifier) THEN
            RAISE EXCEPTION 'Result % is shared; its content cannot be changed', OLD.result_id
                USING ERRCODE = 'integrity_constraint_violation';
        END IF;
    END IF;
    RETURN NEW;
END;
$$;
-- Down Migration
CREATE OR REPLACE FUNCTION registry.protect_shared_result() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    IF TG_OP = 'DELETE' THEN
        IF OLD.visibility_id > 1 THEN
            RAISE EXCEPTION 'Result % is shared and cannot be deleted', OLD.result_id
                USING ERRCODE = 'integrity_constraint_violation';
        END IF;
        RETURN OLD;
    END IF;

    IF OLD.visibility_id = 1 AND NEW.visibility_id > 1 THEN
        NEW.shared_at := now();                       -- the moment of sharing is set by the database
    ELSIF OLD.visibility_id > 1 THEN
        IF NEW.visibility_id < OLD.visibility_id THEN
            RAISE EXCEPTION 'Result % is shared; its visibility cannot be lowered', OLD.result_id
                USING ERRCODE = 'integrity_constraint_violation';
        END IF;
        IF (NEW.job_id, NEW.owner_user_id, NEW.model_version_id, NEW.is_in_distribution,
            NEW.ood_score, NEW.ood_reason, NEW.created_at, NEW.shared_at)
           IS DISTINCT FROM
           (OLD.job_id, OLD.owner_user_id, OLD.model_version_id, OLD.is_in_distribution,
            OLD.ood_score, OLD.ood_reason, OLD.created_at, OLD.shared_at)
           OR (OLD.public_identifier IS NOT NULL
               AND NEW.public_identifier IS DISTINCT FROM OLD.public_identifier) THEN
            RAISE EXCEPTION 'Result % is shared; its content cannot be changed', OLD.result_id
                USING ERRCODE = 'integrity_constraint_violation';
        END IF;
    END IF;
    RETURN NEW;
END;
$$;
