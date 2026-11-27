-- Up Migration
-- Password reset by e-mail (UX specification: "Reset password" for guests; message "…or reset your password").
-- Only a SHA-256 hash of the one-time token is stored; the token itself exists only in the e-mail.

CREATE TABLE identity.password_reset_tokens (
    token_id     uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id      uuid NOT NULL REFERENCES identity.users (user_id) ON DELETE CASCADE,
    token_sha256 text NOT NULL UNIQUE CHECK (token_sha256 ~ '^[0-9a-f]{64}$'),
    created_at   timestamptz NOT NULL DEFAULT now(),
    expires_at   timestamptz NOT NULL DEFAULT (now() + interval '30 minutes'),
    used_at      timestamptz,
    CHECK (expires_at > created_at AND expires_at - created_at <= interval '1 hour'),
    CHECK (used_at IS NULL OR used_at >= created_at)
);
CREATE INDEX password_reset_tokens_user_idx ON identity.password_reset_tokens (user_id, created_at DESC);
COMMENT ON TABLE  identity.password_reset_tokens IS 'One-time tokens for resetting a forgotten password; valid for at most one hour, usable once.';
COMMENT ON COLUMN identity.password_reset_tokens.token_id IS 'Token record identifier.';
COMMENT ON COLUMN identity.password_reset_tokens.user_id IS 'Account whose password may be reset.';
COMMENT ON COLUMN identity.password_reset_tokens.token_sha256 IS 'SHA-256 of the token sent by e-mail; the token itself is never stored.';
COMMENT ON COLUMN identity.password_reset_tokens.created_at IS 'When the reset was requested.';
COMMENT ON COLUMN identity.password_reset_tokens.expires_at IS 'After this time the token is refused (default 30 minutes, at most 1 hour).';
COMMENT ON COLUMN identity.password_reset_tokens.used_at IS 'When the token was used; a used token is refused.';

INSERT INTO identity.action_types (action_type_id, code, description) VALUES
    (7, 'request_password_reset', 'User asked for a password-reset e-mail'),
    (8, 'reset_password',         'User set a new password with a reset token');

-- Erasure also removes open reset tokens (they are linked to the account).
CREATE OR REPLACE PROCEDURE identity.anonymize_user(p_user_id uuid)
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
    DELETE FROM identity.password_reset_tokens WHERE user_id = p_user_id;
END;
$$;
COMMENT ON PROCEDURE identity.anonymize_user(uuid) IS 'Erases the personal data of an account, removes its reset tokens and closes its deletion request.';

-- Down Migration
CREATE OR REPLACE PROCEDURE identity.anonymize_user(p_user_id uuid)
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
DELETE FROM identity.action_log WHERE action_type_id IN (7, 8);
DELETE FROM identity.action_types WHERE action_type_id IN (7, 8);
DROP TABLE identity.password_reset_tokens;
