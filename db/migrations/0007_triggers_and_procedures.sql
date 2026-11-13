-- Up Migration
-- Business rules enforced by the database itself.

-- 1. identity.users.updated_at always shows the last change.
CREATE FUNCTION identity.touch_updated_at() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    NEW.updated_at := now();
    RETURN NEW;
END;
$$;
CREATE TRIGGER users_touch_updated_at
    BEFORE UPDATE ON identity.users
    FOR EACH ROW EXECUTE FUNCTION identity.touch_updated_at();

-- 2. Erasure of an account (BA 2.8): personal data are replaced, the open request is closed.
--    One transaction: either both changes happen or none.
CREATE PROCEDURE identity.anonymize_user(p_user_id uuid)
LANGUAGE plpgsql AS $$
BEGIN
    UPDATE identity.users
       SET email         = 'deleted-' || user_id || '@invalid.example',
           full_name     = 'Deleted user',
           password_hash = '$argon2id$erased',
           is_active     = false,
           anonymized_at = now()
     WHERE user_id = p_user_id AND anonymized_at IS NULL;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'User % does not exist or is already anonymised', p_user_id
            USING ERRCODE = 'no_data_found';
    END IF;
    UPDATE identity.deletion_requests
       SET completed_at = now()
     WHERE user_id = p_user_id AND completed_at IS NULL;
    DELETE FROM identity.user_roles WHERE user_id = p_user_id;
END;
$$;
COMMENT ON PROCEDURE identity.anonymize_user(uuid) IS 'Erases the personal data of an account and closes its deletion request.';

-- 3. Retention of the action log: entries older than 12 months are removed (BA 2.8).
CREATE FUNCTION identity.purge_action_log() RETURNS bigint
LANGUAGE plpgsql AS $$
DECLARE
    v_deleted bigint;
BEGIN
    DELETE FROM identity.action_log WHERE occurred_at < now() - interval '12 months';
    GET DIAGNOSTICS v_deleted = ROW_COUNT;
    RETURN v_deleted;
END;
$$;
COMMENT ON FUNCTION identity.purge_action_log() IS 'Deletes action-log entries older than 12 months; returns how many were deleted.';

GRANT EXECUTE ON PROCEDURE identity.anonymize_user(uuid) TO identity_rw;
GRANT EXECUTE ON FUNCTION identity.purge_action_log() TO identity_rw;

-- 4. A result that has been shared is a published record: its content cannot change any more.
--    Allowed after sharing: raising the visibility (shared -> public) and setting the public identifier once.
CREATE FUNCTION registry.protect_shared_result() RETURNS trigger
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
CREATE TRIGGER results_protect_shared
    BEFORE UPDATE OR DELETE ON registry.results
    FOR EACH ROW EXECUTE FUNCTION registry.protect_shared_result();

-- 5. The values and the provenance of a shared result are frozen as well.
CREATE FUNCTION registry.protect_shared_result_details() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
    v_result_id uuid := COALESCE(OLD.result_id, NEW.result_id);
BEGIN
    IF EXISTS (SELECT 1 FROM registry.results r
               WHERE r.result_id = v_result_id AND r.visibility_id > 1) THEN
        RAISE EXCEPTION 'Result % is shared; its values and provenance cannot be changed', v_result_id
            USING ERRCODE = 'integrity_constraint_violation';
    END IF;
    IF TG_OP = 'DELETE' THEN
        RETURN OLD;
    END IF;
    RETURN NEW;
END;
$$;
CREATE TRIGGER result_parameters_protect_shared
    BEFORE INSERT OR UPDATE OR DELETE ON registry.result_parameters
    FOR EACH ROW EXECUTE FUNCTION registry.protect_shared_result_details();
CREATE TRIGGER provenance_protect_shared
    BEFORE INSERT OR UPDATE OR DELETE ON registry.provenance_records
    FOR EACH ROW EXECUTE FUNCTION registry.protect_shared_result_details();

-- Down Migration
DROP TRIGGER provenance_protect_shared ON registry.provenance_records;
DROP TRIGGER result_parameters_protect_shared ON registry.result_parameters;
DROP FUNCTION registry.protect_shared_result_details();
DROP TRIGGER results_protect_shared ON registry.results;
DROP FUNCTION registry.protect_shared_result();
DROP FUNCTION identity.purge_action_log();
DROP PROCEDURE identity.anonymize_user(uuid);
DROP TRIGGER users_touch_updated_at ON identity.users;
DROP FUNCTION identity.touch_updated_at();
