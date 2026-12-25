import { randomBytes } from "node:crypto";

import { Injectable } from "@nestjs/common";
import { and, desc, eq, getTableColumns, inArray, lt, ne, sql } from "drizzle-orm";
import type { SQL } from "drizzle-orm";

import {
  DatabaseService,
  TenantContext,
  isUniqueViolation,
  onLocalDays,
} from "../../../shared/database/index.js";
import type { TenantTransaction } from "../../../shared/database/index.js";
import {
  BusinessRuleError,
  ConflictError,
  ForbiddenError,
  NotFoundError,
  idempotencyKeyReused,
} from "../../../shared/errors/index.js";
import { parseWithZod } from "../../../shared/http/index.js";
import { CurrencyService } from "../../../shared/money/index.js";
import { AuditService, OutboxService, TenantService } from "../../platform/index.js";
import { driverCash, hubCash } from "../domain/accounts.js";
import {
  confirmRemittanceSchema,
  disputeRemittanceSchema,
  listRemittancesSchema,
  resolveRemittanceSchema,
  submitRemittanceSchema,
} from "../domain/dtos.js";
import type { SubmitRemittanceDto } from "../domain/dtos.js";
import { codRemittances } from "../domain/schema.js";
import type { CodRemittance } from "../domain/schema.js";
import { CodCollectionService } from "./cod-collection.service.js";
import { assertNotOwnCash, driverOrThrow } from "./drivers.js";
import { LedgerService } from "./ledger.service.js";

/** Who is performing a remittance command — recorded for audit and events. */
export interface RemittanceContext {
  readonly actorUserId: string;
  /**
   * Whether the caller holds the DRIVER role, from the signed role claim.
   * Required, not optional: an absent flag must never mean "not a driver".
   */
  readonly actorIsDriver: boolean;
  /**
   * The hubs this caller works at; empty means every hub (docs/07 §4.1). A
   * handover at another hub does not exist for them.
   */
  readonly hubScope: readonly string[];
}

/** A handover with the names and counts a person needs to act on it. */
export interface RemittanceSummary extends CodRemittance {
  readonly driverName: string | null;
  readonly driverCode: string | null;
  readonly hubName: string | null;
  readonly receivedByName: string | null;
  readonly shipmentCount: number;
  /** This driver's differences counted in the last 30 days, this one included. */
  readonly driverVarianceCount: number;
  readonly driverVarianceMinor: bigint;
}

export interface RemittancePage {
  readonly items: readonly RemittanceSummary[];
  readonly nextCursor: string | null;
}

/** One parcel whose cash is part of a handover. */
interface CoveredShipment {
  readonly shipmentId: string;
  readonly trackingNumber: string | null;
  readonly amountMinor: bigint;
  readonly collectedAt: Date;
  /** The cash was given back to the recipient after the hub counted it. */
  readonly reversed: boolean;
}

export interface RemittanceDetail extends RemittanceSummary {
  readonly shipments: readonly CoveredShipment[];
}

/** What confirming or resolving posted. */
export interface PostedRemittance extends RemittanceDetail {
  /** Null when nothing was counted, so nothing moved. */
  readonly ledgerTransactionId: string | null;
  readonly driverBalanceAfterMinor: bigint;
}

/** Statuses whose counted cash is in the ledger. */
const POSTED_STATUSES = ["CONFIRMED", "RESOLVED"];
/** Statuses still waiting for the hub or finance. */
const OPEN_STATUSES = ["SUBMITTED", "DISPUTED"];

const DEFAULT_PAGE_SIZE = 50;

/**
 * The COD remittance workflow (docs/02-domain-model.md §3.13,
 * docs/03-event-storming.md §cod.cash_remitted) — the driver → hub cash handoff.
 *
 * It records three amounts separately — `expected` (system-computed from the
 * driver's DRIVER_CASH ledger balance, never entered), `declared` (what the driver
 * says), `counted` (what the hub actually counted) — so a driver's arithmetic
 * error, a hub miscount, and theft stay distinguishable (domain rule 1).
 *
 * A handover covers every parcel whose cash the driver holds, as recorded in
 * `cod_collections`. On confirmation, in ONE transaction: the ledger posts DEBIT
 * hub_cash / CREDIT driver_cash by the COUNTED amount, those parcels become
 * payable to their merchants (P16), and the status changes. A residual
 * driver_cash balance after a short handover is the open shortfall, carried into
 * the next one or written off explicitly ({@link DriverCashService}); nothing is
 * auto-written-off and no driver is auto-suspended.
 */
@Injectable()
export class RemittanceService {
  constructor(
    private readonly database: DatabaseService,
    private readonly ledger: LedgerService,
    private readonly collections: CodCollectionService,
    private readonly currency: CurrencyService,
    private readonly outbox: OutboxService,
    private readonly audit: AuditService,
    private readonly tenants: TenantService,
  ) {}

  /**
   * Driver declares a handover. `expected` is read from the ledger, not the
   * driver.
   *
   * Idempotent on `idempotencyKey` (I29 shape): the same request sent again
   * returns the recorded remittance with `replayed: true`; the key on any other
   * request is `422 IDEMPOTENCY_KEY_REUSED`, which says nothing about the
   * earlier use.
   */
  async submit(
    input: unknown,
    ctx: RemittanceContext,
  ): Promise<{ remittance: RemittanceDetail; replayed: boolean }> {
    const dto = parseWithZod(submitRemittanceSchema, input);
    try {
      return await this.submitOnce(dto, ctx);
    } catch (error) {
      if (!isUniqueViolation(error, IDEMPOTENCY_CONSTRAINT)) {
        throw error;
      }
      // Two requests for one driver queue on that driver's account, so a key
      // that still collides here was used for somebody else's handover.
      throw idempotencyKeyReused();
    }
  }

  private async submitOnce(
    dto: SubmitRemittanceDto,
    ctx: RemittanceContext,
  ): Promise<{ remittance: RemittanceDetail; replayed: boolean }> {
    return this.database.withTenant(async (tx) => {
      const tenantId = TenantContext.requireTenantId();
      await assertRemitsOwnCash(tx, ctx, dto.driverId);
      await driverOrThrow(tx, dto.driverId);

      const account = driverCash(dto.driverId);
      await this.ledger.lockBalance(tx, tenantId, dto.currency, account);
      // Under the lock, so a duplicate that waited on it sees the first one.
      const existing = await replayOf(tx, dto);
      if (existing !== undefined) {
        return { remittance: await this.detailOf(tx, existing.id), replayed: true };
      }
      await assertHubOpen(tx, dto.hubId);

      await this.collections.catchUp(tx, tenantId, dto.driverId, dto.currency);
      const balance = await this.ledger.balanceOf(tx, tenantId, dto.currency, account);
      const onItsWay = await this.openHandovers(tx, dto.driverId, dto.currency);
      // Never negative: a driver who once handed over too much is in credit.
      const outstanding = balance - onItsWay;
      const expected = outstanding > 0n ? outstanding : 0n;

      if (expected === 0n && dto.declaredAmountMinor === 0n) {
        throw new BusinessRuleError("NOTHING_TO_REMIT", "There is no collected cash to hand over.");
      }
      if (dto.declaredAmountMinor > expected && dto.notes === undefined) {
        // Rule 5: allowed (repaying an earlier shortfall), but it must say why.
        throw new BusinessRuleError(
          "OVER_REMITTANCE_REASON_REQUIRED",
          "Handing over more than expected needs a reason in the notes.",
        );
      }

      const now = new Date();
      const code = remittanceCode(now);
      const inserted = await tx
        .insert(codRemittances)
        .values({
          tenantId,
          code,
          driverId: dto.driverId,
          hubId: dto.hubId,
          status: "SUBMITTED",
          expectedAmountMinor: expected,
          declaredAmountMinor: dto.declaredAmountMinor,
          currency: dto.currency,
          submittedAt: now,
          ...(dto.shipmentIds === undefined ? {} : { shipmentIds: dto.shipmentIds }),
          ...(dto.notes === undefined ? {} : { notes: dto.notes }),
          ...(dto.idempotencyKey === undefined ? {} : { idempotencyKey: dto.idempotencyKey }),
        })
        .returning({ id: codRemittances.id });
      const id = inserted[0]?.id;
      if (id === undefined) {
        throw new Error("cod_remittances insert returned no row");
      }

      const shipmentIds = await this.collections.handOver(tx, {
        tenantId,
        remittanceId: id,
        driverId: dto.driverId,
        currency: dto.currency,
      });
      await this.outbox.publish(tx, {
        eventType: "cod.remittance_submitted",
        aggregateType: "cod_remittance",
        aggregateId: id,
        occurredAt: now,
        payload: {
          remittanceId: id,
          code,
          driverId: dto.driverId,
          hubId: dto.hubId,
          expectedAmountMinor: expected.toString(),
          declaredAmountMinor: dto.declaredAmountMinor.toString(),
          currency: dto.currency,
          shipmentIds,
          shipmentCount: shipmentIds.length,
          occurredAt: now.toISOString(),
        },
      });
      return { remittance: await this.detailOf(tx, id), replayed: false };
    });
  }

  /**
   * Hub operator counts the cash and confirms. Posts the ledger by the counted
   * amount, records the variance, and emits `cod.cash_remitted` (+
   * `cod.variance_detected` when the counted amount differs from expected).
   */
  async confirm(id: string, input: unknown, ctx: RemittanceContext): Promise<PostedRemittance> {
    const dto = parseWithZod(confirmRemittanceSchema, input);
    return this.database.withTenant(async (tx) => {
      const remittance = await this.loadForUpdate(tx, id, ctx);
      if (remittance.status !== "SUBMITTED") {
        throw new ConflictError(
          "REMITTANCE_NOT_SUBMITTED",
          `A remittance can only be confirmed from SUBMITTED, not ${remittance.status}.`,
        );
      }
      if (
        dto.countedAmountMinor !== remittance.expectedAmountMinor &&
        dto.varianceReason === undefined
      ) {
        // Rule 3: unexplained variance cannot be confirmed.
        throw new BusinessRuleError(
          "VARIANCE_REASON_REQUIRED",
          "A non-zero variance requires a reason before the remittance can be confirmed.",
        );
      }
      return this.post(tx, remittance, ctx, dto.countedAmountMinor, {
        status: "CONFIRMED",
        ...(dto.varianceReason === undefined ? {} : { varianceReason: dto.varianceReason }),
        ...(dto.notes === undefined ? {} : { notes: dto.notes }),
      });
    });
  }

  /**
   * The counter and the driver do not agree: held for investigation. Nothing is
   * posted, the parcels stay with this handover, and the driver takes no new COD
   * route until it is resolved (rule 8, enforced where routes are published).
   */
  async dispute(id: string, input: unknown, ctx: RemittanceContext): Promise<RemittanceDetail> {
    const dto = parseWithZod(disputeRemittanceSchema, input);
    return this.database.withTenant(async (tx) => {
      const remittance = await this.loadForUpdate(tx, id, ctx);
      if (remittance.status !== "SUBMITTED") {
        throw new ConflictError(
          "REMITTANCE_INVALID_TRANSITION",
          `A remittance cannot move to DISPUTED from ${remittance.status}.`,
        );
      }
      assertNotOwnCash(await driverOrThrow(tx, remittance.driverId), ctx.actorUserId);

      const counted = dto.countedAmountMinor;
      await tx
        .update(codRemittances)
        .set({
          status: "DISPUTED",
          varianceReason: dto.reason,
          receivedByUserId: ctx.actorUserId,
          updatedAt: sql`now()`,
          ...(counted === undefined
            ? {}
            : {
                countedAmountMinor: counted,
                varianceMinor: counted - remittance.expectedAmountMinor,
              }),
        })
        .where(eq(codRemittances.id, id));
      await this.audit.record(tx, {
        action: "remittance.disputed",
        resourceType: "cod_remittance",
        resourceId: id,
        changes: { status: { from: "SUBMITTED", to: "DISPUTED" } },
        context: {
          code: remittance.code,
          driverId: remittance.driverId,
          expectedAmountMinor: remittance.expectedAmountMinor.toString(),
          countedAmountMinor: counted?.toString() ?? null,
          currency: remittance.currency,
          reason: dto.reason,
        },
      });
      return this.detailOf(tx, id);
    });
  }

  /**
   * Finance closes a disputed handover with the amount that was really there.
   * Posts exactly as a confirmation does: until now a dispute was closed with
   * nothing in the ledger, so the counted cash stayed on the driver for ever.
   */
  async resolve(id: string, input: unknown, ctx: RemittanceContext): Promise<PostedRemittance> {
    const dto = parseWithZod(resolveRemittanceSchema, input);
    return this.database.withTenant(async (tx) => {
      const remittance = await this.loadForUpdate(tx, id, ctx);
      if (remittance.status !== "DISPUTED") {
        throw new ConflictError(
          "REMITTANCE_INVALID_TRANSITION",
          `A remittance cannot move to RESOLVED from ${remittance.status}.`,
        );
      }
      return this.post(tx, remittance, ctx, dto.countedAmountMinor, {
        status: "RESOLVED",
        resolution: dto.resolution,
      });
    });
  }

  async getById(id: string, ctx: RemittanceContext): Promise<RemittanceDetail> {
    return this.database.withTenant((tx) => this.detailOf(tx, id, ctx));
  }

  async list(input: unknown, ctx: RemittanceContext): Promise<RemittancePage> {
    const dto = parseWithZod(listRemittancesSchema, input);
    const limit = dto.limit ?? DEFAULT_PAGE_SIZE;
    const { timezone } = await this.tenants.profile();

    return this.database.withTenant(async (tx) => {
      const rows = await summaries(
        tx,
        and(
          inHubScope(ctx),
          dto.status === undefined
            ? undefined
            : inArray(codRemittances.status, dto.status === "OPEN" ? OPEN_STATUSES : [dto.status]),
          dto.driverId === undefined ? undefined : eq(codRemittances.driverId, dto.driverId),
          dto.hubId === undefined ? undefined : eq(codRemittances.hubId, dto.hubId),
          onLocalDays(codRemittances.createdAt, { from: dto.from, to: dto.to }, timezone),
          dto.cursor === undefined ? undefined : lt(codRemittances.id, dto.cursor),
        ),
        limit + 1,
      );
      const items = rows.slice(0, limit);
      return {
        items,
        nextCursor: rows.length > limit ? (items[items.length - 1]?.id ?? null) : null,
      };
    });
  }

  /**
   * The counted cash moves from the driver to the hub, and its parcels become
   * payable. Shared by confirm and resolve, which differ only in who decides and
   * what they must write down.
   */
  private async post(
    tx: TenantTransaction,
    remittance: CodRemittance,
    ctx: RemittanceContext,
    counted: bigint,
    outcome: {
      readonly status: "CONFIRMED" | "RESOLVED";
      readonly varianceReason?: string;
      readonly resolution?: string;
      readonly notes?: string;
    },
  ): Promise<PostedRemittance> {
    const tenantId = TenantContext.requireTenantId();
    assertNotOwnCash(await driverOrThrow(tx, remittance.driverId), ctx.actorUserId);
    const account = driverCash(remittance.driverId);
    await this.ledger.lockBalance(tx, tenantId, remittance.currency, account);

    const now = new Date();
    const variance = counted - remittance.expectedAmountMinor;
    let ledgerTransactionId: string | null = null;
    let shipmentIds: string[] = [];
    if (counted > 0n) {
      ledgerTransactionId = await this.ledger.postTransaction(tx, {
        tenantId,
        entryType: "COD_REMITTED",
        currency: remittance.currency,
        remittanceId: remittance.id,
        occurredAt: now,
        createdByUserId: ctx.actorUserId,
        description: "COD remittance to hub",
        lines: [
          { account: hubCash(remittance.hubId), direction: "DEBIT", amountMinor: counted },
          { account, direction: "CREDIT", amountMinor: counted },
        ],
      });
      // Every covered parcel, even when the count is short: the shortfall is the
      // driver's debt to the courier, never the merchant's loss.
      shipmentIds = await this.collections.markRemitted(tx, remittance.id, now);
    } else {
      await this.collections.returnToDriver(tx, remittance.id);
    }

    await tx
      .update(codRemittances)
      .set({
        status: outcome.status,
        countedAmountMinor: counted,
        varianceMinor: variance,
        receivedByUserId: remittance.receivedByUserId ?? ctx.actorUserId,
        confirmedAt: now,
        updatedAt: sql`now()`,
        ...(outcome.varianceReason === undefined ? {} : { varianceReason: outcome.varianceReason }),
        // Added to the driver's own note, which may be the reason rule 5 asks for.
        ...(outcome.notes === undefined
          ? {}
          : { notes: [remittance.notes, outcome.notes].filter(Boolean).join("\n") }),
        ...(outcome.resolution === undefined
          ? {}
          : {
              resolution: outcome.resolution,
              resolvedAt: now,
              resolvedByUserId: ctx.actorUserId,
            }),
      })
      .where(eq(codRemittances.id, remittance.id));

    await this.recordOutcome(tx, remittance, ctx, {
      ...outcome,
      counted,
      variance,
      now,
      shipmentIds,
    });
    return {
      ...(await this.detailOf(tx, remittance.id)),
      ledgerTransactionId,
      driverBalanceAfterMinor: await this.ledger.balanceOf(
        tx,
        tenantId,
        remittance.currency,
        account,
      ),
    };
  }

  /** The audit entry and events of a posted handover. */
  private async recordOutcome(
    tx: TenantTransaction,
    remittance: CodRemittance,
    ctx: RemittanceContext,
    outcome: {
      readonly status: "CONFIRMED" | "RESOLVED";
      readonly varianceReason?: string;
      readonly resolution?: string;
      readonly counted: bigint;
      readonly variance: bigint;
      readonly now: Date;
      readonly shipmentIds: readonly string[];
    },
  ): Promise<void> {
    const { counted, variance, now } = outcome;
    const reason = outcome.resolution ?? outcome.varianceReason;
    if (outcome.status === "RESOLVED" || variance !== 0n) {
      await this.audit.record(tx, {
        action:
          outcome.status === "RESOLVED"
            ? "remittance.resolved"
            : "remittance.confirmed_with_variance",
        resourceType: "cod_remittance",
        resourceId: remittance.id,
        changes: { status: { from: remittance.status, to: outcome.status } },
        context: {
          code: remittance.code,
          driverId: remittance.driverId,
          hubId: remittance.hubId,
          expectedAmountMinor: remittance.expectedAmountMinor.toString(),
          declaredAmountMinor: remittance.declaredAmountMinor.toString(),
          countedAmountMinor: counted.toString(),
          varianceMinor: variance.toString(),
          currency: remittance.currency,
          reason: reason ?? null,
        },
      });
    }

    await this.outbox.publish(tx, {
      eventType: "cod.cash_remitted",
      aggregateType: "cod_remittance",
      aggregateId: remittance.id,
      occurredAt: now,
      payload: {
        remittanceId: remittance.id,
        driverId: remittance.driverId,
        hubId: remittance.hubId,
        receivedByUserId: remittance.receivedByUserId ?? ctx.actorUserId,
        expectedAmountMinor: remittance.expectedAmountMinor.toString(),
        declaredAmountMinor: remittance.declaredAmountMinor.toString(),
        countedAmountMinor: counted.toString(),
        varianceMinor: variance.toString(),
        currency: remittance.currency,
        currencyExponent: await this.currency.exponentOf(remittance.currency),
        shipmentIds: outcome.shipmentIds,
        occurredAt: now.toISOString(),
        ...(reason === undefined ? {} : { varianceReason: reason }),
      },
    });

    if (variance !== 0n) {
      // Scored for review, never auto-suspend (event-storming §cod.variance_detected).
      const history = await this.driverVarianceHistory(tx, remittance.driverId, remittance.id);
      await this.outbox.publish(tx, {
        eventType: "cod.variance_detected",
        aggregateType: "cod_remittance",
        aggregateId: remittance.id,
        occurredAt: now,
        payload: {
          remittanceId: remittance.id,
          driverId: remittance.driverId,
          hubId: remittance.hubId,
          varianceMinor: variance.toString(),
          currency: remittance.currency,
          varianceDirection: varianceDirection(variance),
          driverHistoricalVarianceCount: history.count,
          driverHistoricalVarianceMinor: history.totalMinor.toString(),
          ...(reason === undefined ? {} : { varianceReason: reason }),
        },
      });
    }
  }

  private async detailOf(
    tx: TenantTransaction,
    id: string,
    ctx?: RemittanceContext,
  ): Promise<RemittanceDetail> {
    const rows = await summaries(
      tx,
      and(eq(codRemittances.id, id), ctx === undefined ? undefined : inHubScope(ctx)),
      1,
    );
    const row = rows[0];
    if (row === undefined) {
      throw new NotFoundError("Remittance");
    }
    // Bounded by one driver's collections between two handovers.
    const parcels = await tx.execute<{
      shipment_id: string;
      tracking_number: string | null;
      amount_minor: string;
      collected_at: string;
      reversed: boolean;
    }>(sql`
      select c.shipment_id, s.tracking_number, c.amount_minor::text as amount_minor,
             c.collected_at, c.reversed_at is not null as reversed
        from cod_collections c
        left join shipments s on s.tenant_id = c.tenant_id and s.id = c.shipment_id
       where c.remittance_id = ${id}
       order by c.collected_at, c.id`);
    return {
      ...row,
      shipments: parcels.map((parcel) => ({
        shipmentId: parcel.shipment_id,
        trackingNumber: parcel.tracking_number,
        amountMinor: BigInt(parcel.amount_minor),
        collectedAt: new Date(parcel.collected_at),
        reversed: parcel.reversed,
      })),
    };
  }

  private async loadForUpdate(
    tx: TenantTransaction,
    id: string,
    ctx: RemittanceContext,
  ): Promise<CodRemittance> {
    const rows = await tx
      .select()
      .from(codRemittances)
      .where(and(eq(codRemittances.id, id), inHubScope(ctx)))
      .limit(1)
      .for("update");
    const row = rows[0];
    if (row === undefined) {
      throw new NotFoundError("Remittance");
    }
    return row;
  }

  /** Cash already declared and waiting to be counted: it is not expected twice. */
  private async openHandovers(
    tx: TenantTransaction,
    driverId: string,
    currency: string,
  ): Promise<bigint> {
    const rows = await tx
      .select({
        total: sql<string>`coalesce(sum(${codRemittances.expectedAmountMinor}), 0)::text`,
      })
      .from(codRemittances)
      .where(
        and(
          eq(codRemittances.driverId, driverId),
          eq(codRemittances.currency, currency),
          inArray(codRemittances.status, OPEN_STATUSES),
        ),
      );
    return BigInt(rows[0]?.total ?? "0");
  }

  /** Prior posted variances for a driver — context so review can spot a pattern. */
  private async driverVarianceHistory(
    tx: TenantTransaction,
    driverId: string,
    excludeId: string,
  ): Promise<{ count: number; totalMinor: bigint }> {
    const rows = await tx
      .select({
        count: sql<string>`count(*)`,
        total: sql<string>`coalesce(sum(abs(${codRemittances.varianceMinor})), 0)`,
      })
      .from(codRemittances)
      .where(
        and(
          eq(codRemittances.driverId, driverId),
          ne(codRemittances.id, excludeId),
          ne(codRemittances.varianceMinor, 0n),
          inArray(codRemittances.status, POSTED_STATUSES),
        ),
      );
    const row = rows[0];
    return {
      count: Number(row?.count ?? "0"),
      totalMinor: BigInt(row?.total ?? "0"),
    };
  }
}

/** The sign of a variance, in words. Null when the count matched. */
export function varianceDirection(varianceMinor: bigint): "SHORTAGE" | "SURPLUS" | null {
  if (varianceMinor === 0n) {
    return null;
  }
  return varianceMinor < 0n ? "SHORTAGE" : "SURPLUS";
}

/**
 * ⚠️ The outer columns are written out (`cod_remittances.driver_id`). Drizzle
 * drops the table name from a `${column}` in a single-table select, and inside a
 * subquery the bare `driver_id` would then bind to the INNER table.
 */
async function summaries(
  tx: TenantTransaction,
  where: SQL | undefined,
  limit: number,
): Promise<RemittanceSummary[]> {
  const recentVariances = sql`
    from cod_remittances r
   where r.driver_id = cod_remittances.driver_id
     and r.currency = cod_remittances.currency
     and r.status in ('CONFIRMED', 'RESOLVED')
     and r.variance_minor <> 0
     and r.confirmed_at >= now() - interval '30 days'`;
  return tx
    .select({
      ...getTableColumns(codRemittances),
      driverName: sql<
        string | null
      >`(select d.full_name from drivers d where d.id = cod_remittances.driver_id)`,
      driverCode: sql<
        string | null
      >`(select d.employee_code from drivers d where d.id = cod_remittances.driver_id)`,
      hubName: sql<string | null>`(select h.name from hubs h where h.id = cod_remittances.hub_id)`,
      receivedByName: sql<
        string | null
      >`(select u.full_name from users u where u.id = cod_remittances.received_by_user_id)`,
      shipmentCount: sql<number>`(select count(*)::int from cod_collections c
                                   where c.remittance_id = cod_remittances.id)`,
      driverVarianceCount: sql<number>`(select count(*)::int ${recentVariances})`,
      driverVarianceMinor: sql<bigint>`(select coalesce(sum(r.variance_minor), 0)::text
                                         ${recentVariances})`.mapWith((value: string) =>
        BigInt(value),
      ),
    })
    .from(codRemittances)
    .where(where)
    .orderBy(desc(codRemittances.id))
    .limit(limit);
}

function inHubScope(ctx: RemittanceContext): SQL | undefined {
  return ctx.hubScope.length === 0 ? undefined : inArray(codRemittances.hubId, [...ctx.hubScope]);
}

async function assertHubOpen(tx: TenantTransaction, hubId: string): Promise<void> {
  const rows = await tx.execute<{ status: string }>(
    sql`select status from hubs where id = ${hubId}`,
  );
  if (rows[0]?.status !== "ACTIVE") {
    throw new NotFoundError("Hub");
  }
}

/**
 * A driver remits only their OWN cash (invariant I26 applied to COD remittance).
 *
 * ⚠️ `driverId` came from the request body and the caller was ignored, so any
 * driver could file a remittance in a colleague's name. The response's
 * `expectedAmountMinor` is that colleague's DRIVER_CASH balance, so it also
 * disclosed how much cash another driver was carrying. Found by the
 * release-candidate verification of 9318622.
 *
 * Staff who hold `cod:collect` (the OWNER) may still record a remittance on a
 * driver's behalf; for them the body names the driver. A driver's own
 * `drivers.id` is resolved from the login, never trusted from the request.
 */
async function assertRemitsOwnCash(
  tx: TenantTransaction,
  ctx: RemittanceContext,
  driverId: string,
): Promise<void> {
  if (!ctx.actorIsDriver) {
    return;
  }
  const rows = await tx.execute<{ id: string }>(
    sql`select id from drivers where user_id = ${ctx.actorUserId}`,
  );
  const own = rows[0]?.id;
  if (own === undefined) {
    throw new ForbiddenError("This login is not linked to a driver.");
  }
  if (own !== driverId) {
    // Says nothing about the other driver: not whether they exist, nor their cash.
    throw new ForbiddenError("A driver may only remit their own cash.");
  }
}

const IDEMPOTENCY_CONSTRAINT = "cod_remittances_idempotency_uq";

/**
 * The remittance this key already recorded, when the request is the same one;
 * `undefined` when the key is new (or absent). The same key on a different
 * request — another driver, hub, amount, currency, parcel set or note — is
 * IDEMPOTENCY_KEY_REUSED, never a silent replay of someone else's handover.
 */
async function replayOf(
  tx: TenantTransaction,
  dto: SubmitRemittanceDto,
): Promise<CodRemittance | undefined> {
  if (dto.idempotencyKey === undefined) {
    return undefined;
  }
  const rows = await tx
    .select()
    .from(codRemittances)
    .where(eq(codRemittances.idempotencyKey, dto.idempotencyKey))
    .limit(1);
  const existing = rows[0];
  if (existing !== undefined && !sameRequest(existing, dto)) {
    throw idempotencyKeyReused();
  }
  return existing;
}

function sameRequest(existing: CodRemittance, dto: SubmitRemittanceDto): boolean {
  const requested = dto.shipmentIds ?? [];
  return (
    existing.driverId === dto.driverId &&
    existing.hubId === dto.hubId &&
    existing.declaredAmountMinor === dto.declaredAmountMinor &&
    existing.currency === dto.currency &&
    // The hub adds its own note when it confirms, so only an open one compares.
    (existing.status !== "SUBMITTED" || (existing.notes ?? undefined) === dto.notes) &&
    existing.shipmentIds.length === requested.length &&
    existing.shipmentIds.every((id, index) => id === requested[index])
  );
}

/** A unique-per-tenant receipt code. Random suffix; the unique index is the guard. */
function remittanceCode(now: Date): string {
  const datePart = now.toISOString().slice(0, 10).replaceAll("-", "");
  return `RM-${datePart}-${randomBytes(3).toString("hex").toUpperCase()}`;
}
