import { Injectable } from "@nestjs/common";
import { and, desc, eq, sql } from "drizzle-orm";

import { DatabaseService, TenantContext } from "../../../shared/database/index.js";
import type { TenantTransaction } from "../../../shared/database/index.js";
import { BusinessRuleError, idempotencyKeyReused } from "../../../shared/errors/index.js";
import { parseWithZod } from "../../../shared/http/index.js";
import { AuditService, TenantService } from "../../platform/index.js";
import { driverCash, tenantAccount } from "../domain/accounts.js";
import { FALLBACK_SETTINGS } from "../domain/billing-defaults.js";
import { adjustDriverCashSchema, currencyQuerySchema } from "../domain/dtos.js";
import { CodCollectionService } from "./cod-collection.service.js";
import { assertNotOwnCash, driverOfLogin, driverOrThrow } from "./drivers.js";
import type { DriverIdentity } from "./drivers.js";
import { codRemittances } from "../domain/schema.js";
import { LedgerService } from "./ledger.service.js";

/** One parcel whose cash the driver still holds. */
interface UnremittedCollection {
  readonly shipmentId: string;
  readonly trackingNumber: string | null;
  readonly amountMinor: bigint;
  readonly collectedAt: Date;
}

export interface DriverCash {
  readonly driverId: string;
  readonly fullName: string;
  readonly employeeCode: string;
  readonly currency: string;
  readonly balanceMinor: bigint;
  /** Declared to a hub and waiting to be counted. */
  readonly pendingMinor: bigint;
  /** What no parcel explains: an old shortage (positive) or surplus (negative). */
  readonly carriedMinor: bigint;
  /** Oldest first, at most {@link MAX_LISTED}; the count is always the full one. */
  readonly unremittedCollections: readonly UnremittedCollection[];
  readonly unremittedCount: number;
  readonly oldestCollectionAt: Date | null;
  readonly remittanceOverdue: boolean;
}

/** A handover as the driver who made it sees it. */
interface OwnHandover {
  readonly id: string;
  readonly code: string;
  readonly status: string;
  readonly expectedMinor: bigint;
  readonly declaredMinor: bigint;
  readonly countedMinor: bigint | null;
  readonly submittedAt: Date;
}

export interface OwnCash extends DriverCash {
  /** What a hub would expect now: held and not declared yet. Never negative. */
  readonly toHandOverMinor: bigint;
  /** The latest ones, newest first. */
  readonly handovers: readonly OwnHandover[];
  /** Open hubs, the driver's own first. */
  readonly hubs: readonly { readonly id: string; readonly name: string }[];
}

const MAX_LISTED = 200;
const RECENT_HANDOVERS = 10;

/** One driver's cash: what they hold, and closing a difference no handover will. */
@Injectable()
export class DriverCashService {
  constructor(
    private readonly database: DatabaseService,
    private readonly ledger: LedgerService,
    private readonly collections: CodCollectionService,
    private readonly audit: AuditService,
    private readonly tenants: TenantService,
  ) {}

  async forDriver(driverId: string, input: unknown = {}): Promise<DriverCash> {
    const dto = parseWithZod(currencyQuerySchema, input);
    const currency = dto.currency ?? (await this.tenants.profile()).defaultCurrency;
    return this.database.withTenant(async (tx) =>
      this.read(tx, await driverOrThrow(tx, driverId), currency),
    );
  }

  /**
   * The caller's own cash, for the wallet on their phone.
   *
   * ⚠️ Records collections the ledger consumer has not reached before reading,
   * exactly as a handover does. Without it the phone would show less than the hub
   * is about to expect, and an honest driver would declare a shortage.
   */
  async forLogin(userId: string): Promise<OwnCash> {
    const currency = (await this.tenants.profile()).defaultCurrency;
    return this.database.withTenant(async (tx) => {
      const driver = await driverOrThrow(tx, await driverOfLogin(tx, userId));
      await this.collections.catchUp(tx, TenantContext.requireTenantId(), driver.id, currency);
      const cash = await this.read(tx, driver, currency);
      const outstanding = cash.balanceMinor - cash.pendingMinor;

      const handovers = await tx
        .select()
        .from(codRemittances)
        .where(and(eq(codRemittances.driverId, driver.id), eq(codRemittances.currency, currency)))
        .orderBy(desc(codRemittances.id))
        .limit(RECENT_HANDOVERS);
      const hubs = await tx.execute<{ id: string; name: string }>(sql`
        select h.id, h.name from hubs h
         where h.status = 'ACTIVE'
         order by h.id = (select d.home_hub_id from drivers d where d.id = ${driver.id}) desc nulls last,
                  h.name, h.id
         limit ${MAX_LISTED}`);

      return {
        ...cash,
        toHandOverMinor: outstanding > 0n ? outstanding : 0n,
        handovers: handovers.map((row) => ({
          id: row.id,
          code: row.code,
          status: row.status,
          expectedMinor: row.expectedAmountMinor,
          declaredMinor: row.declaredAmountMinor,
          countedMinor: row.countedAmountMinor,
          submittedAt: row.submittedAt ?? row.createdAt,
        })),
        hubs: hubs.map(({ id, name }) => ({ id, name })),
      };
    });
  }

  /**
   * Writes off a difference (docs/03 §Finance `ledger.adjusted`): a shortage the
   * courier forgives, or a surplus nobody can explain.
   *
   * ⚠️ Only up to what no parcel explains. Cash that belongs to a parcel leaves a
   * driver through a handover or a dispute, never by a line in the books, or a
   * write-off would be a way to make collected cash disappear.
   *
   * Idempotent on `idempotencyKey`, stored as the entries' source event.
   */
  async adjust(driverId: string, input: unknown, actorUserId: string): Promise<DriverCash> {
    const dto = parseWithZod(adjustDriverCashSchema, input);
    const currency = dto.currency ?? (await this.tenants.profile()).defaultCurrency;

    return this.database.withTenant(async (tx) => {
      const tenantId = TenantContext.requireTenantId();
      const driver = await driverOrThrow(tx, driverId);
      assertNotOwnCash(driver, actorUserId);

      const account = driverCash(driverId);
      const cashDirection = dto.direction === "SHORTAGE" ? "CREDIT" : "DEBIT";
      await this.ledger.lockBalance(tx, tenantId, currency, account);

      const earlier = await this.ledger.transactionFor(tx, tenantId, dto.idempotencyKey);
      if (earlier !== undefined) {
        const entries = await this.ledger.entriesOf(tx, earlier);
        const same = entries.some(
          (entry) =>
            entry.account.accountType === "DRIVER_CASH" &&
            entry.account.ownerId === driverId &&
            entry.direction === cashDirection &&
            entry.amountMinor === dto.amountMinor &&
            entry.currency === currency,
        );
        if (!same) {
          throw idempotencyKeyReused();
        }
        return this.read(tx, driver, currency);
      }

      const { carriedMinor } = await this.read(tx, driver, currency);
      const adjustable = dto.direction === "SHORTAGE" ? carriedMinor : -carriedMinor;
      if (dto.amountMinor > adjustable) {
        throw new BusinessRuleError(
          "ADJUSTMENT_EXCEEDS_DIFFERENCE",
          "Only a difference that no parcel explains can be written off.",
        );
      }

      const transactionId = await this.ledger.postTransaction(tx, {
        tenantId,
        entryType: "WRITE_OFF",
        currency,
        sourceEventId: dto.idempotencyKey,
        createdByUserId: actorUserId,
        description: dto.reason,
        lines: [
          { account, direction: cashDirection, amountMinor: dto.amountMinor },
          {
            account: tenantAccount(tenantId, "WRITE_OFF"),
            direction: cashDirection === "CREDIT" ? "DEBIT" : "CREDIT",
            amountMinor: dto.amountMinor,
          },
        ],
      });
      await this.audit.record(tx, {
        action: "ledger.adjusted",
        resourceType: "driver",
        resourceId: driverId,
        context: {
          transactionId,
          direction: dto.direction,
          amountMinor: dto.amountMinor.toString(),
          currency,
          reason: dto.reason,
        },
      });
      return this.read(tx, driver, currency);
    });
  }

  private async read(
    tx: TenantTransaction,
    driver: DriverIdentity,
    currency: string,
  ): Promise<DriverCash> {
    const totals = await tx.execute<{
      balance: string;
      pending: string;
      open_minor: string;
      open_count: number;
      oldest: string | null;
      overdue: boolean;
    }>(sql`
      select b.balance::text as balance, p.pending::text as pending,
             o.open_minor::text as open_minor, o.open_count, o.oldest,
             coalesce(o.oldest < now() - make_interval(hours => coalesce(
               (select s.remittance_sla_hours from billing_settings s),
               ${FALLBACK_SETTINGS.remittanceSlaHours}::int)), false) as overdue
        from (select coalesce(sum(a.balance_minor), 0) as balance from ledger_accounts a
               where a.account_type = 'DRIVER_CASH' and a.owner_type = 'DRIVER'
                 and a.owner_id = ${driver.id} and a.currency = ${currency}) b
       cross join (select coalesce(sum(r.expected_amount_minor), 0) as pending
                     from cod_remittances r
                    where r.driver_id = ${driver.id} and r.currency = ${currency}
                      and r.status in ('SUBMITTED', 'DISPUTED')) p
       cross join (select coalesce(sum(c.amount_minor), 0) as open_minor,
                          count(*)::int as open_count, min(c.collected_at) as oldest
                     from cod_collections c
                    where c.driver_id = ${driver.id} and c.currency = ${currency}
                      and c.remittance_id is null and c.reversed_at is null) o`);
    const total = totals[0];
    if (total === undefined) {
      throw new Error("Driver cash totals returned no row");
    }
    const parcels = await tx.execute<{
      shipment_id: string;
      tracking_number: string | null;
      amount_minor: string;
      collected_at: string;
    }>(sql`
      select c.shipment_id, s.tracking_number, c.amount_minor::text as amount_minor, c.collected_at
        from cod_collections c
        left join shipments s on s.tenant_id = c.tenant_id and s.id = c.shipment_id
       where c.driver_id = ${driver.id} and c.currency = ${currency}
         and c.remittance_id is null and c.reversed_at is null
       order by c.collected_at, c.id
       limit ${MAX_LISTED}`);

    const balanceMinor = BigInt(total.balance);
    const pendingMinor = BigInt(total.pending);
    return {
      driverId: driver.id,
      fullName: driver.fullName,
      employeeCode: driver.employeeCode,
      currency,
      balanceMinor,
      pendingMinor,
      carriedMinor: balanceMinor - pendingMinor - BigInt(total.open_minor),
      unremittedCollections: parcels.map((parcel) => ({
        shipmentId: parcel.shipment_id,
        trackingNumber: parcel.tracking_number,
        amountMinor: BigInt(parcel.amount_minor),
        collectedAt: new Date(parcel.collected_at),
      })),
      unremittedCount: total.open_count,
      oldestCollectionAt: total.oldest === null ? null : new Date(total.oldest),
      remittanceOverdue: total.overdue,
    };
  }
}
