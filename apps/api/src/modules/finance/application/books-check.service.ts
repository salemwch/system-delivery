import { Injectable } from "@nestjs/common";
import { sql } from "drizzle-orm";
import type { SQL } from "drizzle-orm";

import { DatabaseService } from "../../../shared/database/index.js";
import type { TenantId } from "../../../shared/database/index.js";
import { alertFor } from "../../platform/index.js";
import type { NightlyAlert, NightlyResult, NightlyTask } from "../../platform/index.js";

/**
 * How far back the parcel-by-parcel rules look. Longer than a worker is ever
 * down, so nothing passes unseen, and short enough that a year of parcels is not
 * read again every night.
 */
const LOOK_BACK = sql`now() - interval '35 days'`;
/** The ledger is posted by a consumer a moment after the delivery. */
const SETTLING = sql`now() - interval '1 hour'`;

/**
 * Each rule selects the rows that BREAK it, so an empty answer is a good one.
 * One statement per rule: it sees one instant, and money moving while it runs
 * cannot look like a difference.
 */
const RULES: Readonly<Record<string, SQL>> = {
  // I2: a balance is its entries, added up.
  "ledger.balance_drift": sql`
    select a.id as "accountId", a.account_type as "accountType",
           a.balance_minor::text as "balanceMinor", coalesce(e.total, 0)::text as "entriesMinor"
      from ledger_accounts a
      left join (
        select l.account_id,
               sum(case when l.direction = b.normal_balance then l.amount_minor
                        else -l.amount_minor end) as total
          from ledger_entries l
          join ledger_accounts b on b.id = l.account_id
         group by l.account_id) e on e.account_id = a.id
     where a.balance_minor <> coalesce(e.total, 0)
     order by a.id`,

  // I4: cash taken at the door is in the books.
  "cod.delivery_without_entry": sql`
    select s.id as "shipmentId", s.cod_status as "codStatus"
      from shipments s
     where s.cod_status in ('COLLECTED', 'REMITTED', 'SETTLED')
       and s.updated_at between ${LOOK_BACK} and ${SETTLING}
       and not exists (select 1 from cod_collections c
                        where c.tenant_id = s.tenant_id and c.shipment_id = s.id)
     order by s.id`,

  // I5, one half: every collection is on its driver's account, for its amount.
  "cod.collection_without_entry": sql`
    select c.shipment_id as "shipmentId", c.driver_id as "driverId",
           c.amount_minor::text as "amountMinor"
      from cod_collections c
     where c.created_at >= ${LOOK_BACK}
       and not exists (
         select 1 from ledger_entries e
           join ledger_accounts a on a.id = e.account_id
          where e.transaction_id = c.ledger_transaction_id and e.direction = 'DEBIT'
            and e.amount_minor = c.amount_minor and e.currency = c.currency
            and a.account_type = 'DRIVER_CASH' and a.owner_id = c.driver_id)
     order by c.shipment_id`,

  // I5, the other half: the driver's account rose for nothing else.
  "cod.entry_without_collection": sql`
    select e.transaction_id as "transactionId", e.shipment_id as "shipmentId",
           e.amount_minor::text as "amountMinor"
      from ledger_entries e
      join ledger_accounts a on a.id = e.account_id
     where e.entry_type = 'COD_COLLECTED' and a.account_type = 'DRIVER_CASH'
       and e.recorded_at >= ${LOOK_BACK}
       and not exists (select 1 from cod_collections c
                        where c.ledger_transaction_id = e.transaction_id)
     order by e.transaction_id`,

  // And fell by what each hub counted.
  "cod.handover_mismatch": sql`
    select r.id as "remittanceId", r.driver_id as "driverId",
           r.counted_amount_minor::text as "countedMinor", coalesce(e.total, 0)::text as "entriesMinor"
      from cod_remittances r
      left join lateral (
        select sum(l.amount_minor) as total
          from ledger_entries l
          join ledger_accounts a on a.id = l.account_id
         where a.account_type = 'DRIVER_CASH' and a.owner_id = r.driver_id
           and a.owner_type = 'DRIVER' and a.currency = r.currency
           and l.tenant_id = r.tenant_id and l.entry_type = 'COD_REMITTED'
           and l.direction = 'CREDIT' and l.remittance_id = r.id) e on true
     where r.confirmed_at >= ${LOOK_BACK}
       and coalesce(r.counted_amount_minor, 0) <> coalesce(e.total, 0)
     order by r.id`,

  // I15: no cash is out in a courier that does not take cash.
  "cod.disabled_with_cash": sql`
    select a.owner_id as "driverId", a.balance_minor::text as "balanceMinor"
      from ledger_accounts a
     where a.account_type = 'DRIVER_CASH' and a.balance_minor <> 0
       and not exists (select 1 from tenant_features f
                        where f.feature_key = 'COD_ENABLED' and f.enabled
                          and (f.expires_at is null or f.expires_at > now()))
     order by a.owner_id`,
};

/**
 * Checks every night that the money adds up (invariants I2, I4, I5 and I15,
 * docs/02-domain-model.md §4). It changes nothing: a difference means a bug or a
 * theft, and both need a person.
 */
@Injectable()
export class BooksCheckService implements NightlyTask {
  readonly name = "books";

  constructor(private readonly database: DatabaseService) {}

  async run(tenantId: TenantId): Promise<NightlyResult> {
    const alerts: NightlyAlert[] = [];
    for (const [rule, broken] of Object.entries(RULES)) {
      const rows = await this.database.withTenant(
        (tx) => tx.execute<Record<string, string | null>>(broken),
        tenantId,
      );
      alerts.push(...alertFor(rule, rows));
    }
    return { alerts };
  }
}
