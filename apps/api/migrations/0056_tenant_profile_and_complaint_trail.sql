-- A courier edits its own profile, and a complaint's trail holds facts, not text.
--
-- 1. `tenants` had one policy, for SELECT. `PUT /v1/tenant/profile` therefore
--    matched no row and answered 404 on every call: the settings screen could
--    show the company's name and never change it.
--
-- 2. `complaint_activity` kept two facts inside the free-text `note`: the person a
--    case was handed to ("Assigned to <uuid>") and the key of the request that
--    moved it ("idempotency:<uuid>", stored as a COMMENT). Both were shown to
--    whoever read the case. Each now has its own column.

-- ─────────────────────────────────────────────────────────────────────────────
-- tenants: a tenant updates its own row, and only the profile columns.
--
-- REVOKE first: the default privileges gave dp_app every write on every table
-- (0042). What stays out is out on purpose. The slug is in every tracking link a
-- recipient holds, the currency is stamped on every amount ever recorded, and
-- the status and plan belong to the platform.
-- ─────────────────────────────────────────────────────────────────────────────
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON tenants FROM dp_app;
GRANT UPDATE (name, default_timezone, default_locale, supported_locales, updated_at)
  ON tenants TO dp_app;

DROP POLICY IF EXISTS tenants_self_update ON tenants;
CREATE POLICY tenants_self_update ON tenants
  FOR UPDATE
  USING (id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid)
  WITH CHECK (id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid);

-- ─────────────────────────────────────────────────────────────────────────────
-- complaint_activity: who the case was handed to, and which request did it.
-- ─────────────────────────────────────────────────────────────────────────────
ALTER TABLE complaint_activity
  ADD COLUMN IF NOT EXISTS assigned_to_user_id UUID,
  ADD COLUMN IF NOT EXISTS idempotency_key     UUID;

ALTER TABLE complaint_activity
  DROP CONSTRAINT IF EXISTS complaint_activity_assignee_fk;
ALTER TABLE complaint_activity
  ADD CONSTRAINT complaint_activity_assignee_fk
  FOREIGN KEY (tenant_id, assigned_to_user_id) REFERENCES users (tenant_id, id);

COMMENT ON COLUMN complaint_activity.assigned_to_user_id IS
  'Who the case was handed to. Set on ASSIGNED entries.';
COMMENT ON COLUMN complaint_activity.idempotency_key IS
  'The request that made this entry. A retry finds it and changes nothing.';

-- The guard behind the check in the service: two copies of one request racing
-- each other cannot both write their entry.
CREATE UNIQUE INDEX IF NOT EXISTS complaint_activity_request_uq
  ON complaint_activity (complaint_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;
