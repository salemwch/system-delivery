-- One row per COD collection, and what has happened to that cash since
-- (docs/02-domain-model.md §3.13, §3.16; policy P16).
--
-- ⚠️ THE GAP THIS CLOSES. `cod_remittances.shipment_ids` held whatever list the
-- phone sent, and nothing read it. So nothing knew which parcels a handover had
-- brought in, and "only REMITTED COD is settleable" (§3.16 rule 1) rested on
-- finance remembering to wait: a settlement could pay a merchant for cash still
-- in a driver's pocket. It could also pay for cash already handed back to a
-- recipient, because a dispute's reversal was invisible to it.
--
-- `cod_collections` is the open-item list beside the double-entry ledger. The
-- ledger says how much is where; this says WHICH parcels that money is. Each row
-- is written in the same transaction as its ledger posting and moves forward:
--
--   with the driver   remittance_id IS NULL
--   handed over       remittance_id set, waiting for the hub to count it
--   at the hub        remitted_at set — from here the merchant can be paid
--   being paid        settlement_id set
--   handed back       reversed_at set (a COD dispute); if it had been paid out,
--                     recovery_settlement_id is the settlement that took it back
--
-- The columns are facts about one collection, never a balance: every amount the
-- business acts on still comes from the ledger.

CREATE TABLE cod_collections (
  id                      UUID PRIMARY KEY DEFAULT uuidv7(),
  tenant_id               UUID NOT NULL REFERENCES tenants (id) ON DELETE CASCADE,
  -- No FK, like ledger_entries.shipment_id: finance records facts from events
  -- and never reaches up into the shipment context.
  shipment_id             UUID NOT NULL,
  driver_id               UUID NOT NULL,
  -- NULL when the parcel has no merchant: the cash accrues to the courier.
  merchant_id             UUID,
  amount_minor            BIGINT NOT NULL,
  currency                CHAR(3) NOT NULL REFERENCES currencies (code),
  collected_at            TIMESTAMPTZ NOT NULL,
  ledger_transaction_id   UUID NOT NULL,
  remittance_id           UUID,
  remitted_at             TIMESTAMPTZ,
  settlement_id           UUID,
  reversed_at             TIMESTAMPTZ,
  reversal_transaction_id UUID,
  recovery_settlement_id  UUID,
  created_at              TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at              TIMESTAMPTZ NOT NULL DEFAULT now(),

  CONSTRAINT cod_collections_amount_chk CHECK (amount_minor > 0),
  CONSTRAINT cod_collections_remitted_chk
    CHECK (remitted_at IS NULL OR remittance_id IS NOT NULL),
  -- §3.16 rule 1, in the database: nothing is settled before the hub has it.
  CONSTRAINT cod_collections_settled_chk
    CHECK (settlement_id IS NULL OR remitted_at IS NOT NULL),
  CONSTRAINT cod_collections_reversal_chk
    CHECK ((reversed_at IS NULL) = (reversal_transaction_id IS NULL)),
  -- Only money that was handed back can be taken back from a later payment, and
  -- never by the settlement that paid it out.
  CONSTRAINT cod_collections_recovery_chk
    CHECK (recovery_settlement_id IS NULL
           OR (reversed_at IS NOT NULL AND recovery_settlement_id <> settlement_id))
);

-- The composite keys the foreign keys below need (0036: a tenant-scoped FK
-- always names the tenant, because FK checks bypass RLS).
CREATE UNIQUE INDEX cod_remittances_tenant_id_uq ON cod_remittances (tenant_id, id);

ALTER TABLE cod_collections
  ADD CONSTRAINT cod_collections_remittance_id_fkey
    FOREIGN KEY (tenant_id, remittance_id) REFERENCES cod_remittances (tenant_id, id),
  ADD CONSTRAINT cod_collections_settlement_id_fkey
    FOREIGN KEY (tenant_id, settlement_id) REFERENCES settlements (tenant_id, id),
  ADD CONSTRAINT cod_collections_recovery_settlement_id_fkey
    FOREIGN KEY (tenant_id, recovery_settlement_id) REFERENCES settlements (tenant_id, id);

-- A parcel is delivered once, so its cash is collected once. Also what makes the
-- posting idempotent: the consumer and a handover may both try to record it.
CREATE UNIQUE INDEX cod_collections_shipment_uq ON cod_collections (tenant_id, shipment_id);
-- What a driver still holds.
CREATE INDEX cod_collections_with_driver_idx
  ON cod_collections (tenant_id, driver_id, collected_at)
  WHERE remittance_id IS NULL AND reversed_at IS NULL;
-- What a merchant is still owed.
CREATE INDEX cod_collections_unsettled_idx
  ON cod_collections (tenant_id, merchant_id, collected_at)
  WHERE settlement_id IS NULL AND reversed_at IS NULL;
-- What was paid out, handed back, and not yet recovered.
CREATE INDEX cod_collections_unrecovered_idx
  ON cod_collections (tenant_id, merchant_id, reversed_at)
  WHERE reversed_at IS NOT NULL AND settlement_id IS NOT NULL AND recovery_settlement_id IS NULL;
-- One day's collections, for the daily reconciliation.
CREATE INDEX cod_collections_day_idx ON cod_collections (tenant_id, collected_at);
CREATE INDEX cod_collections_remittance_idx
  ON cod_collections (tenant_id, remittance_id) WHERE remittance_id IS NOT NULL;
CREATE INDEX cod_collections_settlement_idx
  ON cod_collections (tenant_id, settlement_id) WHERE settlement_id IS NOT NULL;
CREATE INDEX cod_collections_recovery_idx
  ON cod_collections (tenant_id, recovery_settlement_id)
  WHERE recovery_settlement_id IS NOT NULL;

-- ── The handover: resolving a dispute ────────────────────────────────────────
-- Resolving used to flip a status and post nothing, so the counted cash of a
-- disputed handover never reached the ledger.
ALTER TABLE cod_remittances
  ADD COLUMN resolution          TEXT,
  ADD COLUMN resolved_at         TIMESTAMPTZ,
  ADD COLUMN resolved_by_user_id UUID;

-- Open handovers: the hub's queue, and a driver's cash already on its way in.
CREATE INDEX cod_remittances_open_idx
  ON cod_remittances (tenant_id, driver_id)
  WHERE status IN ('SUBMITTED', 'DISPUTED');

-- ── Finance settings ─────────────────────────────────────────────────────────
-- docs/07 §9 EXCESSIVE_CASH_HOLD: "beyond the tenant's remittance SLA".
ALTER TABLE billing_settings
  ADD COLUMN remittance_sla_hours INTEGER NOT NULL DEFAULT 24,
  ADD CONSTRAINT billing_remittance_sla_chk CHECK (remittance_sla_hours BETWEEN 1 AND 720);

COMMENT ON COLUMN billing_settings.remittance_sla_hours IS
  'How long a driver may hold collected cash before it is overdue (docs/07 §9).';

-- ── Indexes for reads that had none ──────────────────────────────────────────
-- Money entries looked up by parcel; the ledger is the largest table here.
CREATE INDEX ledger_entries_shipment_idx
  ON ledger_entries (tenant_id, shipment_id, entry_type)
  WHERE shipment_id IS NOT NULL;
-- Collections the ledger consumer has not posted yet, looked up at a handover.
CREATE INDEX shipments_tenant_driver_collected_idx
  ON shipments (tenant_id, last_driver_id)
  WHERE cod_status = 'COLLECTED';

-- ── Back-fill ────────────────────────────────────────────────────────────────
-- FORCE binds the owner too, so the tables are opened for this transaction only
-- (the pattern from 0027).
ALTER TABLE ledger_entries       NO FORCE ROW LEVEL SECURITY;
ALTER TABLE ledger_accounts      NO FORCE ROW LEVEL SECURITY;
ALTER TABLE cod_remittances      NO FORCE ROW LEVEL SECURITY;
ALTER TABLE settlements          NO FORCE ROW LEVEL SECURITY;
ALTER TABLE settlement_shipments NO FORCE ROW LEVEL SECURITY;
ALTER TABLE shipments            NO FORCE ROW LEVEL SECURITY;

-- A handover brought in everything the ledger held for the driver when it was
-- submitted, so each collection belongs to the first one submitted after it. The
-- phone's own list is not used: it repeated parcels and included unsent ones.
INSERT INTO cod_collections
  (tenant_id, shipment_id, driver_id, merchant_id, amount_minor, currency, collected_at,
   ledger_transaction_id, remittance_id, remitted_at, reversed_at, reversal_transaction_id)
SELECT DISTINCT ON (cash.tenant_id, cash.shipment_id)
       cash.tenant_id, cash.shipment_id, driver.owner_id,
       CASE WHEN owed_account.owner_type = 'MERCHANT' THEN owed_account.owner_id END,
       cash.amount_minor, cash.currency, cash.occurred_at, cash.transaction_id,
       handover.id, handover.counted_at, reversal.recorded_at, reversal.transaction_id
  FROM ledger_entries cash
  JOIN ledger_accounts driver
    ON driver.tenant_id = cash.tenant_id AND driver.id = cash.account_id
   AND driver.account_type = 'DRIVER_CASH' AND driver.owner_type = 'DRIVER'
  JOIN ledger_entries owed
    ON owed.tenant_id = cash.tenant_id AND owed.transaction_id = cash.transaction_id
   AND owed.direction = 'CREDIT'
  JOIN ledger_accounts owed_account
    ON owed_account.tenant_id = owed.tenant_id AND owed_account.id = owed.account_id
  LEFT JOIN LATERAL (
    SELECT r.id,
           CASE WHEN r.status IN ('CONFIRMED', 'RESOLVED')
                THEN COALESCE(r.confirmed_at, r.updated_at) END AS counted_at
      FROM cod_remittances r
     WHERE r.tenant_id = cash.tenant_id
       AND r.driver_id = driver.owner_id
       AND r.currency = cash.currency
       AND COALESCE(r.submitted_at, r.created_at) >= cash.recorded_at
     ORDER BY COALESCE(r.submitted_at, r.created_at), r.id
     LIMIT 1
  ) handover ON TRUE
  LEFT JOIN LATERAL (
    SELECT e.recorded_at, e.transaction_id
      FROM ledger_entries e
     WHERE e.tenant_id = cash.tenant_id
       AND e.shipment_id = cash.shipment_id
       AND e.entry_type = 'REVERSAL'
     ORDER BY e.recorded_at
     LIMIT 1
  ) reversal ON TRUE
 WHERE cash.entry_type = 'COD_COLLECTED'
   AND cash.direction = 'DEBIT'
   AND cash.shipment_id IS NOT NULL
 ORDER BY cash.tenant_id, cash.shipment_id, cash.recorded_at;

-- A parcel already in a settlement was at the hub by the old rule's own account
-- ("finance settles after drivers have remitted"). A parcel no handover explains
-- keeps settlement_id NULL, which the CHECK above requires, and stays guarded by
-- the unique index on settlement_shipments.
UPDATE cod_collections c
   SET settlement_id = line.settlement_id
  FROM settlement_shipments line
 WHERE line.tenant_id = c.tenant_id
   AND line.shipment_id = c.shipment_id
   AND c.remitted_at IS NOT NULL;

UPDATE cod_remittances
   SET resolution = COALESCE(variance_reason, notes, 'Resolved before resolutions were recorded'),
       resolved_at = updated_at
 WHERE status = 'RESOLVED';

-- `shipments.cod_status` never moved past COLLECTED, because nothing wrote it.
UPDATE shipments s
   SET cod_status = CASE
         WHEN c.reversed_at IS NOT NULL THEN 'CANCELLED'
         WHEN paid.id IS NOT NULL THEN 'SETTLED'
         ELSE 'REMITTED'
       END
  FROM cod_collections c
  LEFT JOIN settlement_shipments line
    ON line.tenant_id = c.tenant_id AND line.shipment_id = c.shipment_id
  LEFT JOIN settlements paid
    ON paid.tenant_id = line.tenant_id AND paid.id = line.settlement_id AND paid.status = 'PAID'
 WHERE s.tenant_id = c.tenant_id
   AND s.id = c.shipment_id
   AND s.cod_status = 'COLLECTED'
   AND (c.reversed_at IS NOT NULL OR paid.id IS NOT NULL OR c.remitted_at IS NOT NULL);

ALTER TABLE ledger_entries       FORCE ROW LEVEL SECURITY;
ALTER TABLE ledger_accounts      FORCE ROW LEVEL SECURITY;
ALTER TABLE cod_remittances      FORCE ROW LEVEL SECURITY;
ALTER TABLE settlements          FORCE ROW LEVEL SECURITY;
ALTER TABLE settlement_shipments FORCE ROW LEVEL SECURITY;
ALTER TABLE shipments            FORCE ROW LEVEL SECURITY;

-- After the back-fill: a resolved dispute says how it ended.
ALTER TABLE cod_remittances
  ADD CONSTRAINT cod_remittances_resolution_chk
    CHECK (status <> 'RESOLVED' OR (resolution IS NOT NULL AND resolved_at IS NOT NULL));

-- ── Row-level security ───────────────────────────────────────────────────────

CREATE FUNCTION current_merchant_scoped()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
AS $$
  SELECT COALESCE(current_setting('app.current_merchant_id', true), '') <> ''
      OR COALESCE(current_setting('app.current_account_manager_id', true), '') <> '';
$$;

COMMENT ON FUNCTION current_merchant_scoped() IS
  'True for a session narrowed to one merchant (I24) or to a commercial''s portfolio (I25).';

ALTER TABLE cod_collections ENABLE ROW LEVEL SECURITY;
ALTER TABLE cod_collections FORCE  ROW LEVEL SECURITY;
CREATE POLICY cod_collections_isolation ON cod_collections
  USING (
    tenant_id = current_setting('app.current_tenant_id', true)::uuid
    AND current_merchant_allows(merchant_id)
    AND current_portfolio_allows(merchant_id)
    AND CASE WHEN current_driver_scoped()
             THEN driver_id = NULLIF(current_setting('app.current_driver_id', true), '')::uuid
             ELSE TRUE END
  )
  WITH CHECK (
    tenant_id = current_setting('app.current_tenant_id', true)::uuid
    AND current_merchant_allows(merchant_id)
    AND current_portfolio_allows(merchant_id)
    AND CASE WHEN current_driver_scoped()
             THEN driver_id = NULLIF(current_setting('app.current_driver_id', true), '')::uuid
             ELSE TRUE END
  );
REVOKE DELETE, TRUNCATE ON cod_collections FROM dp_app;

-- ⚠️ A handover names a driver, a hub and how much cash was short. The policy was
-- tenant-only while `cod:read_amount` — which merchants and commercials hold —
-- opened `GET /v1/finance/remittances/:id`, so a merchant could read one by id.
-- The route now needs a staff permission; this is the same rule in the database.
DROP POLICY cod_remittances_isolation ON cod_remittances;
CREATE POLICY cod_remittances_isolation ON cod_remittances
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

-- The books themselves: never a merchant's or a commercial's to read. Drivers
-- are not narrowed here because recording a driver's own collection at a
-- handover also posts to the merchant's account.
DROP POLICY ledger_accounts_isolation ON ledger_accounts;
CREATE POLICY ledger_accounts_isolation ON ledger_accounts
  USING (tenant_id = current_setting('app.current_tenant_id', true)::uuid
         AND NOT current_merchant_scoped())
  WITH CHECK (tenant_id = current_setting('app.current_tenant_id', true)::uuid
              AND NOT current_merchant_scoped());

DROP POLICY ledger_entries_isolation ON ledger_entries;
CREATE POLICY ledger_entries_isolation ON ledger_entries
  USING (tenant_id = current_setting('app.current_tenant_id', true)::uuid
         AND NOT current_merchant_scoped())
  WITH CHECK (tenant_id = current_setting('app.current_tenant_id', true)::uuid
              AND NOT current_merchant_scoped());

-- A settlement's parcels follow the settlement, which is already narrowed.
DROP POLICY settlement_shipments_isolation ON settlement_shipments;
CREATE POLICY settlement_shipments_isolation ON settlement_shipments
  USING (
    tenant_id = current_setting('app.current_tenant_id', true)::uuid
    AND CASE WHEN current_merchant_scoped()
             THEN EXISTS (SELECT 1 FROM settlements t WHERE t.id = settlement_shipments.settlement_id)
             ELSE TRUE END
  )
  WITH CHECK (tenant_id = current_setting('app.current_tenant_id', true)::uuid);

COMMENT ON TABLE cod_collections IS
  'One row per COD collection: with the driver, handed over, at the hub, paid out, or handed back. Written with its ledger posting; balances still come from the ledger.';
