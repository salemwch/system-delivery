import { Injectable } from "@nestjs/common";
import { and, eq, sql } from "drizzle-orm";

import { DatabaseService, localToday, onLocalDays } from "../../../shared/database/index.js";
import { parseWithZod } from "../../../shared/http/index.js";
import { TenantService } from "../../platform/index.js";
import { FALLBACK_SETTINGS } from "../domain/billing-defaults.js";
import { currencyQuerySchema, reconciliationQuerySchema } from "../domain/dtos.js";
import { codCollections, ledgerAccounts } from "../domain/schema.js";

/** A driver's current cash liability, and what it is made of. */
interface DriverCashHolding {
  readonly driverId: string;
  readonly fullName: string | null;
  readonly employeeCode: string | null;
  /** The DRIVER_CASH balance: everything below, added up. */
  readonly balanceMinor: bigint;
  /** Declared to a hub and waiting to be counted. */
  readonly pendingMinor: bigint;
  /** What no parcel explains: an old shortage (positive) or surplus (negative). */
  readonly carriedMinor: bigint;
  readonly oldestCollectionAt: Date | null;
  /** Holding cash for longer than the courier allows (docs/07 §9). */
  readonly overdue: boolean;
}

/** "How much cash is out there right now?" (docs/01-mvp-scope.md §9.1, §4.5.5). */
export interface CashInField {
  readonly currency: string;
  readonly totalMinor: bigint;
  readonly drivers: readonly DriverCashHolding[];
  /** The other side of the books: what the courier owes merchants in total. */
  readonly owedToMerchantsMinor: bigint;
  readonly asOf: Date;
}

/** A day's COD movement — the daily reconciliation report (§4.5.6). */
export interface DailyReconciliation {
  readonly date: string;
  readonly currency: string;
  /** Collected at the door that day. */
  readonly collectedMinor: bigint;
  readonly collectedCount: number;
  /** Counted at a hub that day, whichever day it was collected. */
  readonly remittedMinor: bigint;
  /** Net difference of the handovers counted that day, and its two halves. */
  readonly varianceMinor: bigint;
  readonly shortageMinor: bigint;
  readonly surplusMinor: bigint;
  /** Given back to recipients that day. */
  readonly reversedMinor: bigint;
  /** Of what was collected that day: not yet counted at any hub. */
  readonly outstandingMinor: bigint;
  readonly outstandingCount: number;
  /** Every dinar collected that day is at a hub, and every count matched. */
  readonly reconciled: boolean;
}

/**
 * Read models over the ledger and its collections (docs/01-mvp-scope.md §4.5).
 * Query-only — it never writes.
 *
 * `cash_in_field` and the daily reconciliation are headline MVP metrics: the
 * platform must be able to answer "how much cash is in drivers' hands right now?"
 * and "did today reconcile?" at any moment (§9). A day is the courier's own
 * calendar day, not UTC's.
 */
@Injectable()
export class ReconciliationService {
  constructor(
    private readonly database: DatabaseService,
    private readonly tenants: TenantService,
  ) {}

  /** Total (and per-driver) cash currently held by drivers — not yet at a hub. */
  async cashInField(input: unknown = {}): Promise<CashInField> {
    const dto = parseWithZod(currencyQuerySchema, input);
    const currency = dto.currency ?? (await this.tenants.profile()).defaultCurrency;

    return this.database.withTenant(async (tx) => {
      // One row per driver holding anything: bounded by the fleet, and a partial
      // list would make the total a lie.
      const rows = await tx.execute<{
        driver_id: string;
        full_name: string | null;
        employee_code: string | null;
        balance: string;
        pending: string;
        carried: string;
        oldest: string | null;
        overdue: boolean;
      }>(sql`
        select a.owner_id as driver_id, d.full_name, d.employee_code,
               a.balance_minor::text as balance,
               p.pending::text as pending,
               (a.balance_minor - p.pending - o.open_minor)::text as carried,
               o.oldest,
               coalesce(o.oldest < now() - make_interval(hours => coalesce(
                 (select b.remittance_sla_hours from billing_settings b),
                 ${FALLBACK_SETTINGS.remittanceSlaHours}::int)), false) as overdue
          from ledger_accounts a
          left join drivers d on d.tenant_id = a.tenant_id and d.id = a.owner_id
          cross join lateral (
            select coalesce(sum(r.expected_amount_minor), 0) as pending
              from cod_remittances r
             where r.tenant_id = a.tenant_id and r.driver_id = a.owner_id
               and r.currency = a.currency and r.status in ('SUBMITTED', 'DISPUTED')) p
          cross join lateral (
            select coalesce(sum(c.amount_minor), 0) as open_minor, min(c.collected_at) as oldest
              from cod_collections c
             where c.tenant_id = a.tenant_id and c.driver_id = a.owner_id
               and c.currency = a.currency and c.remittance_id is null
               and c.reversed_at is null) o
         where a.account_type = 'DRIVER_CASH' and a.owner_type = 'DRIVER'
           and a.currency = ${currency} and a.balance_minor <> 0
         order by a.balance_minor desc, a.owner_id`);
      const owed = await tx
        .select({ total: sql<string>`coalesce(sum(${ledgerAccounts.balanceMinor}), 0)::text` })
        .from(ledgerAccounts)
        .where(
          and(
            eq(ledgerAccounts.accountType, "MERCHANT_PAYABLE"),
            eq(ledgerAccounts.currency, currency),
          ),
        );

      const drivers = rows.map((row) => ({
        driverId: row.driver_id,
        fullName: row.full_name,
        employeeCode: row.employee_code,
        balanceMinor: BigInt(row.balance),
        pendingMinor: BigInt(row.pending),
        carriedMinor: BigInt(row.carried),
        oldestCollectionAt: row.oldest === null ? null : new Date(row.oldest),
        overdue: row.overdue,
      }));
      return {
        currency,
        totalMinor: drivers.reduce((sum, driver) => sum + driver.balanceMinor, 0n),
        drivers,
        owedToMerchantsMinor: BigInt(owed[0]?.total ?? "0"),
        asOf: new Date(),
      };
    });
  }

  /** What one calendar day collected, counted, and still has out. */
  async dailyReconciliation(input: unknown = {}): Promise<DailyReconciliation> {
    const dto = parseWithZod(reconciliationQuerySchema, input);
    const profile = await this.tenants.profile();
    const currency = dto.currency ?? profile.defaultCurrency;
    const date = dto.date ?? localToday(profile.timezone);
    const onDay = (column: ReturnType<typeof sql>) =>
      onLocalDays(column, { from: date, to: date }, profile.timezone);

    return this.database.withTenant(async (tx) => {
      const collected = await tx
        .select({
          total: sql<string>`coalesce(sum(${codCollections.amountMinor}), 0)::text`,
          count: sql<number>`count(*)::int`,
          outstanding: sql<string>`coalesce(sum(${codCollections.amountMinor})
            filter (where ${codCollections.remittedAt} is null
                      and ${codCollections.reversedAt} is null), 0)::text`,
          outstandingCount: sql<number>`(count(*)
            filter (where ${codCollections.remittedAt} is null
                      and ${codCollections.reversedAt} is null))::int`,
        })
        .from(codCollections)
        .where(
          and(eq(codCollections.currency, currency), onDay(sql`${codCollections.collectedAt}`)),
        );
      const counted = await tx.execute<{
        remitted: string;
        shortage: string;
        surplus: string;
        reversed: string;
      }>(sql`
        select coalesce(sum(r.counted_amount_minor), 0)::text as remitted,
               coalesce(-sum(r.variance_minor) filter (where r.variance_minor < 0), 0)::text
                 as shortage,
               coalesce(sum(r.variance_minor) filter (where r.variance_minor > 0), 0)::text
                 as surplus,
               (select coalesce(sum(c.amount_minor), 0)::text from cod_collections c
                 where c.currency = ${currency} and ${onDay(sql`c.reversed_at`)}) as reversed
          from cod_remittances r
         where r.currency = ${currency}
           and r.status in ('CONFIRMED', 'RESOLVED')
           and ${onDay(sql`r.confirmed_at`)}`);

      const day = collected[0];
      const hub = counted[0];
      const shortageMinor = BigInt(hub?.shortage ?? "0");
      const surplusMinor = BigInt(hub?.surplus ?? "0");
      const outstandingMinor = BigInt(day?.outstanding ?? "0");
      return {
        date,
        currency,
        collectedMinor: BigInt(day?.total ?? "0"),
        collectedCount: day?.count ?? 0,
        remittedMinor: BigInt(hub?.remitted ?? "0"),
        varianceMinor: surplusMinor - shortageMinor,
        shortageMinor,
        surplusMinor,
        reversedMinor: BigInt(hub?.reversed ?? "0"),
        outstandingMinor,
        outstandingCount: day?.outstandingCount ?? 0,
        reconciled: outstandingMinor === 0n && shortageMinor === 0n && surplusMinor === 0n,
      };
    });
  }
}
