-- 0057 — what the nightly jobs need (docs/06-database-design.md §9, docs/01 §2).
--
-- core-worker deletes what is past its retention and checks that the books
-- still add up. It runs as dp_app, one tenant at a time, under RLS.

-- ─────────────────────────────────────────────────────────────────────────────
-- Which tenants to visit. Before a tenant is chosen dp_app can see none, so this
-- is a definer function that returns ids and nothing else (compare 0029).
-- ─────────────────────────────────────────────────────────────────────────────
CREATE FUNCTION tenant_ids_for_jobs()
RETURNS SETOF UUID
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT id FROM tenants WHERE status <> 'CLOSED' ORDER BY id;
$$;

REVOKE ALL ON FUNCTION tenant_ids_for_jobs() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION tenant_ids_for_jobs() TO dp_app;

-- ─────────────────────────────────────────────────────────────────────────────
-- Retention.
--
-- dp_app may not DELETE from these tables, and still may not: it can only ask for
-- what is past its time to go. How long that is lives here, not in a parameter,
-- so no caller can shorten it.
--
-- The tables FORCE row security, so the definer is bound by the tenant policy
-- too: with no tenant set this deletes nothing.
--
-- Bounded per call. The caller repeats it until nothing is left, so a first run
-- over a year of rows is many short transactions and not one long one.
-- ─────────────────────────────────────────────────────────────────────────────
CREATE INDEX outbox_published_idx ON outbox (tenant_id, published_at)
  WHERE published_at IS NOT NULL;
CREATE INDEX processed_events_tenant_processed_idx ON processed_events (tenant_id, processed_at);
-- The new one starts with the same column.
DROP INDEX processed_events_tenant_idx;
CREATE INDEX refresh_tokens_tenant_expiry_idx ON refresh_tokens (tenant_id, expires_at);

CREATE FUNCTION purge_expired_rows(batch_size INTEGER)
RETURNS TABLE (source TEXT, removed BIGINT)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  tenant UUID := NULLIF(current_setting('app.current_tenant_id', true), '')::uuid;
BEGIN
  source := 'outbox';
  DELETE FROM outbox WHERE seq IN (
    SELECT o.seq FROM outbox o
     WHERE o.tenant_id = tenant AND o.published_at < now() - INTERVAL '7 days'
     LIMIT batch_size);
  GET DIAGNOSTICS removed = ROW_COUNT;
  RETURN NEXT;

  -- Remembered for longer than its event can come back.
  source := 'processed_events';
  DELETE FROM processed_events WHERE id IN (
    SELECT p.id FROM processed_events p
     WHERE p.tenant_id = tenant AND p.processed_at < now() - INTERVAL '30 days'
     LIMIT batch_size);
  GET DIAGNOSTICS removed = ROW_COUNT;
  RETURN NEXT;

  source := 'notification_log';
  DELETE FROM notification_log WHERE id IN (
    SELECT n.id FROM notification_log n
     WHERE n.tenant_id = tenant AND n.created_at < now() - INTERVAL '90 days'
     LIMIT batch_size);
  GET DIAGNOSTICS removed = ROW_COUNT;
  RETURN NEXT;

  -- An expired token opens nothing. Kept a while to explain a stolen session.
  source := 'refresh_tokens';
  DELETE FROM refresh_tokens WHERE id IN (
    SELECT r.id FROM refresh_tokens r
     WHERE r.tenant_id = tenant AND r.expires_at < now() - INTERVAL '30 days'
     LIMIT batch_size);
  GET DIAGNOSTICS removed = ROW_COUNT;
  RETURN NEXT;

  source := 'otp_codes';
  DELETE FROM otp_codes WHERE id IN (
    SELECT c.id FROM otp_codes c
     WHERE c.tenant_id = tenant AND c.expires_at < now() - INTERVAL '7 days'
     LIMIT batch_size);
  GET DIAGNOSTICS removed = ROW_COUNT;
  RETURN NEXT;
END;
$$;

REVOKE ALL ON FUNCTION purge_expired_rows(INTEGER) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION purge_expired_rows(INTEGER) TO dp_app;

-- The nightly check reads a parcel's events for the parcels that changed lately.
CREATE INDEX shipments_tenant_updated_idx ON shipments (tenant_id, updated_at);
