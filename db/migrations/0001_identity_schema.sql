-- Up Migration
-- Schema "identity": user accounts, roles, erasure requests, action log.
-- Owned by the identity service. Other services refer to users only by user_id (no cross-schema keys).

CREATE SCHEMA identity AUTHORIZATION exo_admin;
COMMENT ON SCHEMA identity IS 'Identity service: user accounts, roles, erasure requests and the log of user actions.';

CREATE TABLE identity.roles (
    role_id     smallint PRIMARY KEY,
    code        text NOT NULL UNIQUE CHECK (code = lower(code) AND length(code) BETWEEN 3 AND 30),
    description text NOT NULL
);
COMMENT ON TABLE  identity.roles IS 'Reference table: application roles (US-5.4).';
COMMENT ON COLUMN identity.roles.role_id IS 'Role identifier (fixed by the reference-data migration).';
COMMENT ON COLUMN identity.roles.code IS 'Machine name of the role: researcher, curator, admin.';
COMMENT ON COLUMN identity.roles.description IS 'What the role is allowed to do.';

CREATE TABLE identity.users (
    user_id       uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    email         text NOT NULL CHECK (email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' AND length(email) <= 254),
    full_name     text NOT NULL CHECK (length(btrim(full_name)) BETWEEN 1 AND 200),
    password_hash text NOT NULL CHECK (password_hash LIKE '$argon2id$%'),
    is_active     boolean NOT NULL DEFAULT true,
    created_at    timestamptz NOT NULL DEFAULT now(),
    updated_at    timestamptz NOT NULL DEFAULT now(),
    anonymized_at timestamptz,
    CHECK (updated_at >= created_at)
);
CREATE UNIQUE INDEX users_email_lower_uq ON identity.users (lower(email));
COMMENT ON TABLE  identity.users IS 'User accounts. The only personal data in the platform (BA 2.8).';
COMMENT ON COLUMN identity.users.user_id IS 'User identifier; other schemas store it without a foreign key.';
COMMENT ON COLUMN identity.users.email IS 'E-mail address (personal data); unique regardless of letter case.';
COMMENT ON COLUMN identity.users.full_name IS 'Full name (personal data).';
COMMENT ON COLUMN identity.users.password_hash IS 'Argon2id hash of the password; plain-text passwords are never stored.';
COMMENT ON COLUMN identity.users.is_active IS 'False when the account is disabled or anonymised.';
COMMENT ON COLUMN identity.users.created_at IS 'When the account was created.';
COMMENT ON COLUMN identity.users.updated_at IS 'When the account was last changed (set by trigger).';
COMMENT ON COLUMN identity.users.anonymized_at IS 'When personal data were erased on request; NULL for normal accounts.';

CREATE TABLE identity.user_roles (
    user_id    uuid NOT NULL REFERENCES identity.users (user_id) ON DELETE CASCADE,
    role_id    smallint NOT NULL REFERENCES identity.roles (role_id),
    granted_at timestamptz NOT NULL DEFAULT now(),
    granted_by uuid REFERENCES identity.users (user_id) ON DELETE SET NULL,
    PRIMARY KEY (user_id, role_id)
);
CREATE INDEX user_roles_role_idx ON identity.user_roles (role_id);
COMMENT ON TABLE  identity.user_roles IS 'Which roles a user has (many-to-many).';
COMMENT ON COLUMN identity.user_roles.user_id IS 'The user.';
COMMENT ON COLUMN identity.user_roles.role_id IS 'The role.';
COMMENT ON COLUMN identity.user_roles.granted_at IS 'When the role was granted.';
COMMENT ON COLUMN identity.user_roles.granted_by IS 'Administrator who granted the role; NULL for self-registration.';

CREATE TABLE identity.deletion_requests (
    request_id   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id      uuid NOT NULL REFERENCES identity.users (user_id) ON DELETE CASCADE,
    requested_at timestamptz NOT NULL DEFAULT now(),
    due_at       timestamptz NOT NULL DEFAULT (now() + interval '30 days'),
    completed_at timestamptz,
    CHECK (due_at > requested_at AND due_at - requested_at <= interval '30 days'),
    CHECK (completed_at IS NULL OR completed_at >= requested_at)
);
CREATE UNIQUE INDEX deletion_requests_open_uq ON identity.deletion_requests (user_id) WHERE completed_at IS NULL;
COMMENT ON TABLE  identity.deletion_requests IS 'Requests to erase an account; must be completed within 30 days (BA 2.8).';
COMMENT ON COLUMN identity.deletion_requests.request_id IS 'Request identifier.';
COMMENT ON COLUMN identity.deletion_requests.user_id IS 'Account to erase.';
COMMENT ON COLUMN identity.deletion_requests.requested_at IS 'When the user asked for erasure.';
COMMENT ON COLUMN identity.deletion_requests.due_at IS 'Deadline for the erasure: at most 30 days after the request.';
COMMENT ON COLUMN identity.deletion_requests.completed_at IS 'When the account was anonymised; NULL while open. Only one open request per user.';

CREATE TABLE identity.action_types (
    action_type_id smallint PRIMARY KEY,
    code           text NOT NULL UNIQUE CHECK (code = lower(code)),
    description    text NOT NULL
);
COMMENT ON TABLE  identity.action_types IS 'Reference table: kinds of user actions that are logged.';
COMMENT ON COLUMN identity.action_types.action_type_id IS 'Action type identifier.';
COMMENT ON COLUMN identity.action_types.code IS 'Machine name: sign_in, upload_spectrum, export_results, ...';
COMMENT ON COLUMN identity.action_types.description IS 'Meaning of the action type.';

CREATE TABLE identity.action_log (
    action_id      bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    user_id        uuid NOT NULL REFERENCES identity.users (user_id) ON DELETE CASCADE,
    action_type_id smallint NOT NULL REFERENCES identity.action_types (action_type_id),
    occurred_at    timestamptz NOT NULL DEFAULT now(),
    entity_id      uuid,
    correlation_id uuid
);
CREATE INDEX action_log_user_time_idx ON identity.action_log (user_id, occurred_at DESC);
CREATE INDEX action_log_time_idx ON identity.action_log (occurred_at);
COMMENT ON TABLE  identity.action_log IS 'Record of user actions (uploads, exports, sign-ins); kept 12 months (BA 2.8).';
COMMENT ON COLUMN identity.action_log.action_id IS 'Log entry number.';
COMMENT ON COLUMN identity.action_log.user_id IS 'Who acted.';
COMMENT ON COLUMN identity.action_log.action_type_id IS 'What kind of action.';
COMMENT ON COLUMN identity.action_log.occurred_at IS 'When it happened.';
COMMENT ON COLUMN identity.action_log.entity_id IS 'Identifier of the affected object in another service (spectrum, export); no foreign key by design.';
COMMENT ON COLUMN identity.action_log.correlation_id IS 'Correlation ID of the request, to find the same request in service logs.';

-- Privileges: the identity service reads and writes its own schema; nobody else does.
GRANT USAGE ON SCHEMA identity TO identity_rw;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA identity TO identity_rw;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA identity TO identity_rw;
-- New objects created later by exo_admin get the same privileges automatically.
ALTER DEFAULT PRIVILEGES FOR ROLE exo_admin IN SCHEMA identity
    GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO identity_rw;
ALTER DEFAULT PRIVILEGES FOR ROLE exo_admin IN SCHEMA identity
    GRANT USAGE, SELECT ON SEQUENCES TO identity_rw;

-- Down Migration
DROP SCHEMA identity CASCADE;
