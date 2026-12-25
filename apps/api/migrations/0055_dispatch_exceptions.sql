-- Dispatch: what a person has to look at, and which stop a parcel's leg is on.
--
-- 1. `dispatch_exceptions`: the exception queue the domain asks for and nothing
--    stored. Domain §3.8 rule 6 and docs/03 P21 (an offline event the server
--    refuses is reviewed by a dispatcher, never dropped), §3.10 rule 6 (a SKIPPED
--    stop raises one), P8 (proof captured far from the address), P18 (a manifest
--    discrepancy raises one). Until now a refused offline delivery reached a log
--    line and nobody.
-- 2. `routes.cancel_reason`: the API demanded a reason and threw it away.
-- 3. Indexes for "which legs are planned on no active route", the read the whole
--    dispatch board is built on.

-- ── 1. The exception queue ──────────────────────────────────────────────────

CREATE TABLE dispatch_exceptions (
  id                   UUID PRIMARY KEY DEFAULT uuidv7(),
  tenant_id            UUID NOT NULL REFERENCES tenants (id) ON DELETE CASCADE,
  kind                 TEXT NOT NULL,
  -- Names the fact, so a retried sync or a redelivered event records it once.
  dedupe_key           TEXT NOT NULL,

  shipment_id          UUID,
  route_id             UUID,
  manifest_id          UUID,
  driver_id            UUID,
  -- Codes, counts and references only. Never a name, a phone or an address:
  -- the screen reads those from the parcel, under the reader's own access.
  detail               JSONB NOT NULL DEFAULT '{}'::jsonb,

  -- When it happened (device time for an offline item), and when we learned it.
  occurred_at          TIMESTAMPTZ NOT NULL,
  created_at           TIMESTAMPTZ NOT NULL DEFAULT now(),

  resolved_at          TIMESTAMPTZ,
  resolved_by_user_id  UUID,
  resolution           TEXT,

  CONSTRAINT dispatch_exceptions_tenant_id_uq UNIQUE (tenant_id, id),
  CONSTRAINT dispatch_exceptions_dedupe_uq UNIQUE (tenant_id, dedupe_key),
  CONSTRAINT dispatch_exceptions_shipment_fkey
    FOREIGN KEY (tenant_id, shipment_id) REFERENCES shipments (tenant_id, id) ON DELETE CASCADE,
  CONSTRAINT dispatch_exceptions_route_fkey
    FOREIGN KEY (tenant_id, route_id) REFERENCES routes (tenant_id, id) ON DELETE CASCADE,
  CONSTRAINT dispatch_exceptions_manifest_fkey
    FOREIGN KEY (tenant_id, manifest_id) REFERENCES manifests (tenant_id, id) ON DELETE CASCADE,
  CONSTRAINT dispatch_exceptions_driver_fkey
    FOREIGN KEY (tenant_id, driver_id) REFERENCES drivers (tenant_id, id) ON DELETE CASCADE,
  CONSTRAINT dispatch_exceptions_kind_chk CHECK (kind IN (
    'OFFLINE_ITEM_REFUSED', 'STOP_SKIPPED', 'PARCEL_LEFT_BEHIND', 'MANIFEST_DISCREPANCY',
    'POD_FAR_FROM_ADDRESS'
  )),
  CONSTRAINT dispatch_exceptions_key_chk CHECK (length(dedupe_key) BETWEEN 1 AND 300),
  -- A closed exception says who closed it, when, and what they did about it.
  CONSTRAINT dispatch_exceptions_resolution_chk CHECK (
    (resolved_at IS NULL) = (resolution IS NULL)
    AND (resolved_at IS NULL) = (resolved_by_user_id IS NULL)
    AND (resolution IS NULL OR length(btrim(resolution)) BETWEEN 1 AND 1000)
  )
);

COMMENT ON TABLE dispatch_exceptions IS
  'What a dispatcher has to look at (domain §3.8 rule 6, §3.10 rule 6; docs/03 P8, P18, P21). '
  'Closed with a resolution, never deleted.';

CREATE INDEX dispatch_exceptions_open_idx
  ON dispatch_exceptions (tenant_id, id DESC)
  WHERE resolved_at IS NULL;
CREATE INDEX dispatch_exceptions_shipment_idx
  ON dispatch_exceptions (tenant_id, shipment_id)
  WHERE shipment_id IS NOT NULL;

ALTER TABLE dispatch_exceptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE dispatch_exceptions FORCE  ROW LEVEL SECURITY;

-- Staff only. A driver's phone causes some of these but reads none back, except
-- its own row in the same statement (INSERT .. ON CONFLICT needs the read).
CREATE POLICY dispatch_exceptions_isolation ON dispatch_exceptions
  USING (
    tenant_id = current_setting('app.current_tenant_id', true)::uuid
    AND NOT current_merchant_scoped()
    AND CASE WHEN current_driver_scoped()
             THEN driver_id = NULLIF(current_setting('app.current_driver_id', true), '')::uuid
             ELSE TRUE END
  )
  WITH CHECK (
    tenant_id = current_setting('app.current_tenant_id', true)::uuid
    AND NOT current_merchant_scoped()
    AND CASE WHEN current_driver_scoped()
             THEN driver_id = NULLIF(current_setting('app.current_driver_id', true), '')::uuid
             ELSE TRUE END
  );

-- ALTER DEFAULT PRIVILEGES grants dp_app full DML; the queue is a record.
REVOKE DELETE, TRUNCATE ON dispatch_exceptions FROM dp_app;

-- ── 2. Why a route was cancelled ────────────────────────────────────────────

ALTER TABLE routes ADD COLUMN cancel_reason TEXT;
COMMENT ON COLUMN routes.cancel_reason IS
  'Why the route was cancelled. NULL on routes cancelled before migration 0055.';

-- ── 3. Finding the parcels nobody has planned ───────────────────────────────

-- "Is this leg on an active route?" is asked for every leg on the board.
CREATE INDEX route_stops_leg_ids_gin ON route_stops USING GIN (leg_ids);
CREATE INDEX shipment_legs_open_idx
  ON shipment_legs (tenant_id, shipment_id)
  WHERE status IN ('PLANNED', 'ASSIGNED', 'IN_PROGRESS');
-- Which parcels a stop serves, from the parcel's side.
CREATE INDEX shipment_legs_route_stop_idx
  ON shipment_legs (tenant_id, route_stop_id)
  WHERE route_stop_id IS NOT NULL;

COMMENT ON COLUMN shipment_legs.route_stop_id IS
  'The stop of a published route this leg is served by. Set at publish, cleared when '
  'the route is cancelled or the stop is skipped.';
