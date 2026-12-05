/**
 * Names shared by several services (no logic): roles, the visibility of a result, the status and stage of a model
 * version. They match the reference data of the database (migration 0005) and the OpenAPI/AsyncAPI descriptions.
 */
export const ROLE = { researcher: 'researcher', curator: 'curator', admin: 'admin' } as const;
/** Roles that may see results other users shared with the registry (BA US-5.4). */
export const STAFF_ROLES = [ROLE.curator, ROLE.admin] as const;
export const VISIBILITY = { private: 'private', shared: 'shared', public: 'public' } as const;
/** catalog.model_statuses: only an active version may be used for new retrievals. */
export const MODEL_STATUS_ACTIVE = 'active';
/** catalog.models.stage: 1 = spectrum extraction (signal), 2 = atmospheric retrieval (the models this platform runs). */
export const MODEL_STAGE = { extraction: 1, retrieval: 2 } as const;
