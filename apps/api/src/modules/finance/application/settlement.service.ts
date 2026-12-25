import { randomBytes } from "node:crypto";

import { Injectable } from "@nestjs/common";
import { and, desc, eq, getTableColumns, inArray, isNotNull, isNull, lt, sql } from "drizzle-orm";
import type { SQL } from "drizzle-orm";

import { DatabaseService, TenantContext, onLocalDays } from "../../../shared/database/index.js";
import type { TenantTransaction } from "../../../shared/database/index.js";
import {
  BusinessRuleError,
  ConflictError,
  ForbiddenError,
  NotFoundError,
} from "../../../shared/errors/index.js";
import { parseWithZod } from "../../../shared/http/index.js";
import { CurrencyService, formatMinorUnits } from "../../../shared/money/index.js";
import { AuditService, OutboxService, TenantService } from "../../platform/index.js";
import type { AuditAction } from "../../platform/index.js";
import { merchantPayable, tenantAccount } from "../domain/accounts.js";
import {
  createSettlementSchema,
  listEligibleSchema,
  listSettlementShipmentsSchema,
  listSettlementsSchema,
  markSettlementPaidSchema,
} from "../domain/dtos.js";
import { codCollections, settlementShipments, settlements } from "../domain/schema.js";
import type { Settlement } from "../domain/schema.js";
import { LedgerService } from "./ledger.service.js";
import type { PostingLine } from "./ledger.service.js";

/** Who is performing a settlement command — the actor and every role they hold. */
export interface SettlementContext {
  readonly actorUserId: string;
  readonly roles: readonly string[];
}

/** Roles permitted to approve a settlement (domain §3.16 rule 4). */
const APPROVER_ROLES: ReadonlySet<string> = new Set<string>(["OWNER", "FINANCE"]);

/** Working states a merchant is not shown: a draft is not yet a promise to pay. */
const INTERNAL_STATUSES = ["DRAFT", "CANCELLED"];

const DEFAULT_PAGE_SIZE = 50;

export interface SettlementView extends Settlement {
  readonly merchantName: string | null;
  readonly createdByName: string | null;
  readonly approvedByName: string | null;
}

export interface SettlementPage {
  readonly items: readonly SettlementView[];
  readonly nextCursor: string | null;
}

/** What one merchant is owed and not yet being paid. */
interface EligibleMerchant {
  readonly merchantId: string;
  readonly merchantName: string;
  /** At the hub: can be paid now. */
  readonly settleableMinor: bigint;
  readonly settleableCount: number;
  /** Collected, but still with a driver or waiting to be counted. */
  readonly awaitingMinor: bigint;
  readonly awaitingCount: number;
  /** Paid out before a dispute gave the cash back: taken off the next payment. */
  readonly recoverableMinor: bigint;
  /** The day of the oldest settleable parcel, so a draft can start there. */
  readonly oldestDay: string | null;
}

export interface EligiblePage {
  readonly currency: string;
  readonly items: readonly EligibleMerchant[];
  readonly nextCursor: string | null;
}

/** One line of a settlement. A recovered line takes money back, so it is negative. */
interface SettlementLine {
  readonly shipmentId: string;
  readonly trackingNumber: string | null;
  readonly amountMinor: bigint;
  readonly collectedAt: Date | null;
  readonly recovered: boolean;
}

export interface SettlementLinePage {
  readonly items: readonly SettlementLine[];
  readonly nextCursor: string | null;
}

/**
 * Merchant settlement (docs/02-domain-model.md §3.16, docs/03-event-storming.md
 * §settlement.paid) — the courier paying a merchant the COD collected on its
 * behalf, less delivery fees.
 *
 * A draft takes the merchant's parcels whose cash a hub has COUNTED (rule 1), for
 * the days asked, and that no other settlement holds (rule 2, also a unique index
 * on `settlement_shipments`). If a dispute gave back cash that was already paid
 * out, that amount comes off as a negative adjustment, as far as the payment
 * covers it. A negative net (rule 6) is not supported: fees that exceed the COD
 * are invoiced instead.
 *
 * Two controls are load-bearing: **separation of duties** — the approver must not
 * be the drafter, and must hold FINANCE or OWNER — and that a settlement is paid
 * only while its figures are still true: a parcel refunded after the draft makes
 * it stale. Ledger entries post on PAID, not APPROVED (approval is intent; payment
 * is the fact), as one balanced transaction so fees do not linger in the payable:
 * DEBIT merchant_payable GROSS+ADJUSTMENTS · CREDIT bank NET · CREDIT revenue FEES.
 */
@Injectable()
export class SettlementService {
  constructor(
    private readonly database: DatabaseService,
    private readonly ledger: LedgerService,
    private readonly currency: CurrencyService,
    private readonly outbox: OutboxService,
    private readonly audit: AuditService,
    private readonly tenants: TenantService,
  ) {}

  /** Draft a settlement for a merchant + period. Every amount is computed. */
  async createDraft(input: unknown, ctx: SettlementContext): Promise<SettlementView> {
    const dto = parseWithZod(createSettlementSchema, input);
    const { timezone } = await this.tenants.profile();

    return this.database.withTenant(async (tx) => {
      const tenantId = TenantContext.requireTenantId();
      const merchants = await tx.execute(sql`select 1 from merchants where id = ${dto.merchantId}`);
      if (merchants.length === 0) {
        throw new NotFoundError("Merchant");
      }

      // FOR UPDATE: of two drafts made at once, the second waits and then sees
      // these parcels as taken.
      const settleable = await tx
        .select({
          id: codCollections.id,
          shipmentId: codCollections.shipmentId,
          amountMinor: codCollections.amountMinor,
        })
        .from(codCollections)
        .where(
          and(
            eq(codCollections.tenantId, tenantId),
            eq(codCollections.merchantId, dto.merchantId),
            eq(codCollections.currency, dto.currency),
            isNotNull(codCollections.remittedAt),
            isNull(codCollections.settlementId),
            isNull(codCollections.reversedAt),
            onLocalDays(
              codCollections.collectedAt,
              { from: dto.periodFrom, to: dto.periodTo },
              timezone,
            ),
          ),
        )
        .orderBy(codCollections.id)
        .for("update");
      if (settleable.length === 0) {
        throw new BusinessRuleError(
          "NOTHING_TO_SETTLE",
          "No unsettled COD has reached a hub for this merchant in the period.",
        );
      }

      const gross = settleable.reduce((sum, row) => sum + row.amountMinor, 0n);
      const fees = dto.deliveryFeesMinor ?? 0n;
      if (fees > gross) {
        throw new BusinessRuleError(
          "SETTLEMENT_FEES_EXCEED_GROSS",
          "Delivery fees exceed gross COD; a negative net payable is not supported at MVP.",
        );
      }
      const recovery = await this.recoverable(tx, dto.merchantId, dto.currency, gross - fees);

      const inserted = await tx
        .insert(settlements)
        .values({
          tenantId,
          merchantId: dto.merchantId,
          code: settlementCode(new Date()),
          status: "DRAFT",
          periodFrom: dto.periodFrom,
          periodTo: dto.periodTo,
          grossCodAmountMinor: gross,
          deliveryFeesMinor: fees,
          adjustmentsMinor: -recovery.totalMinor,
          netPayableMinor: gross - fees - recovery.totalMinor,
          currency: dto.currency,
          shipmentCount: settleable.length,
          createdByUserId: ctx.actorUserId,
        })
        .returning({ id: settlements.id });
      const id = inserted[0]?.id;
      if (id === undefined) {
        throw new Error("settlements insert returned no row");
      }

      await tx.insert(settlementShipments).values(
        settleable.map((row) => ({
          tenantId,
          settlementId: id,
          shipmentId: row.shipmentId,
          amountMinor: row.amountMinor,
        })),
      );
      await tx
        .update(codCollections)
        .set({ settlementId: id, updatedAt: sql`now()` })
        .where(
          inArray(
            codCollections.id,
            settleable.map((row) => row.id),
          ),
        );
      if (recovery.collectionIds.length > 0) {
        await tx
          .update(codCollections)
          .set({ recoverySettlementId: id, updatedAt: sql`now()` })
          .where(inArray(codCollections.id, recovery.collectionIds));
      }
      return this.viewOf(tx, id);
    });
  }

  /** Approve a draft. FINANCE/OWNER only, and never the user who drafted it. */
  async approve(id: string, ctx: SettlementContext): Promise<SettlementView> {
    return this.database.withTenant(async (tx) => {
      const settlement = await this.loadForUpdate(tx, id);
      if (settlement.status !== "DRAFT") {
        throw new ConflictError(
          "SETTLEMENT_NOT_DRAFT",
          `A settlement can only be approved from DRAFT, not ${settlement.status}.`,
        );
      }
      if (!ctx.roles.some((role) => APPROVER_ROLES.has(role))) {
        throw new ForbiddenError("Only FINANCE or OWNER may approve a settlement.");
      }
      if (ctx.actorUserId === settlement.createdByUserId) {
        // Separation of duties: the person who drafts cannot also approve.
        throw new ForbiddenError(
          "The settlement approver must not be the user who drafted it (separation of duties).",
        );
      }
      await this.assertStillTrue(tx, settlement);

      const now = new Date();
      await tx
        .update(settlements)
        .set({
          status: "APPROVED",
          approvedByUserId: ctx.actorUserId,
          approvedAt: now,
          updatedAt: sql`now()`,
        })
        .where(eq(settlements.id, id));
      await this.recordAudit(tx, "settlement.approved", settlement, "APPROVED");
      await this.outbox.publish(tx, {
        eventType: "settlement.approved",
        aggregateType: "settlement",
        aggregateId: id,
        occurredAt: now,
        payload: {
          settlementId: id,
          code: settlement.code,
          merchantId: settlement.merchantId,
          netPayableMinor: settlement.netPayableMinor.toString(),
          currency: settlement.currency,
          approvedByUserId: ctx.actorUserId,
          occurredAt: now.toISOString(),
        },
      });
      return this.viewOf(tx, id);
    });
  }

  /** Record a settlement as paid. THIS is where the ledger posts (domain §3.16 rule 5). */
  async markPaid(id: string, input: unknown, ctx: SettlementContext): Promise<SettlementView> {
    const dto = parseWithZod(markSettlementPaidSchema, input);
    return this.database.withTenant(async (tx) => {
      const tenantId = TenantContext.requireTenantId();
      const settlement = await this.loadForUpdate(tx, id);
      if (settlement.status !== "APPROVED") {
        throw new ConflictError(
          "SETTLEMENT_NOT_APPROVED",
          `A settlement can only be paid from APPROVED, not ${settlement.status}.`,
        );
      }
      await this.assertStillTrue(tx, settlement);

      const fees = settlement.deliveryFeesMinor;
      const net = settlement.netPayableMinor;
      // DEBIT merchant_payable by all this payment closes: what was collected,
      // less what a dispute had already taken back. net + fees by definition, so
      // it balances. Zero-amount legs are omitted (amounts are > 0).
      const lines: PostingLine[] = [];
      if (net > 0n) {
        lines.push({
          account: tenantAccount(tenantId, "BANK"),
          direction: "CREDIT",
          amountMinor: net,
        });
      }
      if (fees > 0n) {
        lines.push({
          account: tenantAccount(tenantId, "PLATFORM_REVENUE"),
          direction: "CREDIT",
          amountMinor: fees,
        });
      }
      // Both zero when recoveries consume the whole payment: nothing moves, the
      // payable already nets to zero, and the settlement records why.
      if (lines.length > 0) {
        await this.ledger.postTransaction(tx, {
          tenantId,
          entryType: "SETTLEMENT",
          currency: settlement.currency,
          settlementId: id,
          createdByUserId: ctx.actorUserId,
          description: "Merchant settlement payout",
          lines: [
            {
              account: merchantPayable(settlement.merchantId, tenantId),
              direction: "DEBIT",
              amountMinor: net + fees,
            },
            ...lines,
          ],
        });
      }

      const now = new Date();
      await tx
        .update(settlements)
        .set({
          status: "PAID",
          paymentMethod: dto.paymentMethod,
          paidAt: now,
          updatedAt: sql`now()`,
          ...(dto.paymentReference === undefined ? {} : { paymentReference: dto.paymentReference }),
        })
        .where(eq(settlements.id, id));
      await this.recordAudit(tx, "settlement.marked_paid", settlement, "PAID", {
        paymentMethod: dto.paymentMethod,
        paymentReference: dto.paymentReference ?? null,
      });

      await this.outbox.publish(tx, {
        eventType: "settlement.paid",
        aggregateType: "settlement",
        aggregateId: id,
        occurredAt: now,
        payload: {
          settlementId: id,
          code: settlement.code,
          merchantId: settlement.merchantId,
          periodFrom: settlement.periodFrom,
          periodTo: settlement.periodTo,
          grossCodAmountMinor: settlement.grossCodAmountMinor.toString(),
          deliveryFeesMinor: fees.toString(),
          adjustmentsMinor: settlement.adjustmentsMinor.toString(),
          netPayableMinor: net.toString(),
          currency: settlement.currency,
          currencyExponent: await this.currency.exponentOf(settlement.currency),
          shipmentCount: settlement.shipmentCount,
          paymentMethod: dto.paymentMethod,
          paidAt: now.toISOString(),
          ...(await this.messageToMerchant(tx, settlement, net)),
          ...(dto.paymentReference === undefined ? {} : { paymentReference: dto.paymentReference }),
        },
      });
      return this.viewOf(tx, id);
    });
  }

  /** What the merchant's SMS needs, since the consumer looks nothing up (§2.2). */
  private async messageToMerchant(
    tx: TenantTransaction,
    settlement: Settlement,
    net: bigint,
  ): Promise<Record<string, string | null>> {
    const rows = await tx.execute<{ contact_phone: string | null }>(
      sql`select contact_phone from merchants where id = ${settlement.merchantId}`,
    );
    const exponent = await this.currency.exponentOf(settlement.currency);
    return {
      merchantPhone: rows[0]?.contact_phone ?? null,
      reference: settlement.code,
      amount: `${formatMinorUnits(net, exponent)} ${settlement.currency}`,
    };
  }

  /** Cancel a settlement before payment, freeing its shipments for a later settlement. */
  async cancel(id: string): Promise<SettlementView> {
    return this.database.withTenant(async (tx) => {
      const settlement = await this.loadForUpdate(tx, id);
      if (settlement.status !== "DRAFT" && settlement.status !== "APPROVED") {
        throw new ConflictError(
          "SETTLEMENT_NOT_CANCELLABLE",
          `A settlement can only be cancelled before payment, not from ${settlement.status}.`,
        );
      }
      // Provisional lines are removed so those shipments can be settled again.
      await tx.delete(settlementShipments).where(eq(settlementShipments.settlementId, id));
      await tx
        .update(codCollections)
        .set({ settlementId: null, updatedAt: sql`now()` })
        .where(eq(codCollections.settlementId, id));
      await tx
        .update(codCollections)
        .set({ recoverySettlementId: null, updatedAt: sql`now()` })
        .where(eq(codCollections.recoverySettlementId, id));
      await tx
        .update(settlements)
        .set({ status: "CANCELLED", updatedAt: sql`now()` })
        .where(eq(settlements.id, id));
      await this.recordAudit(tx, "settlement.cancelled", settlement, "CANCELLED");
      return this.viewOf(tx, id);
    });
  }

  async getById(id: string): Promise<SettlementView> {
    return this.database.withTenant((tx) => this.viewOf(tx, id));
  }

  async list(input: unknown = {}): Promise<SettlementPage> {
    const dto = parseWithZod(listSettlementsSchema, input);
    const limit = dto.limit ?? DEFAULT_PAGE_SIZE;
    return this.database.withTenant(async (tx) => {
      const rows = await views(
        tx,
        and(
          visibleToCaller(),
          dto.status === undefined ? undefined : eq(settlements.status, dto.status),
          dto.merchantId === undefined ? undefined : eq(settlements.merchantId, dto.merchantId),
          dto.cursor === undefined ? undefined : lt(settlements.id, dto.cursor),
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

  /** Who can be paid, how much, and how much is still on its way in. */
  async eligible(input: unknown = {}): Promise<EligiblePage> {
    const dto = parseWithZod(listEligibleSchema, input);
    const limit = dto.limit ?? DEFAULT_PAGE_SIZE;
    const profile = await this.tenants.profile();
    const currency = dto.currency ?? profile.defaultCurrency;

    return this.database.withTenant(async (tx) => {
      const rows = await tx.execute<{
        merchant_id: string;
        merchant_name: string;
        settleable: string;
        settleable_count: number;
        awaiting: string;
        awaiting_count: number;
        recoverable: string;
        oldest_day: string | null;
      }>(sql`
        select m.id as merchant_id, m.name as merchant_name,
               coalesce(sum(c.amount_minor) filter (where c.remitted_at is not null), 0)::text
                 as settleable,
               count(*) filter (where c.remitted_at is not null)::int as settleable_count,
               coalesce(sum(c.amount_minor) filter (where c.remitted_at is null), 0)::text
                 as awaiting,
               count(*) filter (where c.remitted_at is null)::int as awaiting_count,
               (select coalesce(sum(r.amount_minor), 0)::text
                  from cod_collections r
                  join settlements paid on paid.id = r.settlement_id and paid.status = 'PAID'
                 where r.merchant_id = m.id and r.currency = ${currency}
                   and r.reversed_at is not null and r.recovery_settlement_id is null)
                 as recoverable,
               (min(c.collected_at) filter (where c.remitted_at is not null)
                 at time zone ${profile.timezone}::text)::date::text as oldest_day
          from cod_collections c
          join merchants m on m.tenant_id = c.tenant_id and m.id = c.merchant_id
         where c.currency = ${currency}
           and c.settlement_id is null
           and c.reversed_at is null
           ${dto.cursor === undefined ? sql`` : sql`and m.id < ${dto.cursor}`}
         group by m.id, m.name
         order by m.id desc
         limit ${limit + 1}`);
      const items = rows.slice(0, limit).map((row) => ({
        merchantId: row.merchant_id,
        merchantName: row.merchant_name,
        settleableMinor: BigInt(row.settleable),
        settleableCount: row.settleable_count,
        awaitingMinor: BigInt(row.awaiting),
        awaitingCount: row.awaiting_count,
        recoverableMinor: BigInt(row.recoverable),
        oldestDay: row.oldest_day,
      }));
      return {
        currency,
        items,
        nextCursor: rows.length > limit ? (items[items.length - 1]?.merchantId ?? null) : null,
      };
    });
  }

  /** The parcels behind the figure, so a merchant can check it line by line. */
  async shipments(id: string, input: unknown = {}): Promise<SettlementLinePage> {
    const dto = parseWithZod(listSettlementShipmentsSchema, input);
    const limit = dto.limit ?? DEFAULT_PAGE_SIZE;
    return this.database.withTenant(async (tx) => {
      await this.viewOf(tx, id); // 404 unless this caller may see the settlement.
      const rows = await tx.execute<{
        shipment_id: string;
        tracking_number: string | null;
        amount_minor: string;
        collected_at: string | null;
        recovered: boolean;
      }>(sql`
        select lines.*, s.tracking_number
          from (select l.shipment_id, l.amount_minor::text as amount_minor, c.collected_at,
                       false as recovered
                  from settlement_shipments l
                  left join cod_collections c
                    on c.tenant_id = l.tenant_id and c.shipment_id = l.shipment_id
                 where l.settlement_id = ${id}
                union all
                select r.shipment_id, (-r.amount_minor)::text, r.collected_at, true
                  from cod_collections r
                 where r.recovery_settlement_id = ${id}) lines
          left join shipments s on s.id = lines.shipment_id
         ${dto.cursor === undefined ? sql`` : sql`where lines.shipment_id < ${dto.cursor}`}
         order by lines.shipment_id desc
         limit ${limit + 1}`);
      const items = rows.slice(0, limit).map((row) => ({
        shipmentId: row.shipment_id,
        trackingNumber: row.tracking_number,
        amountMinor: BigInt(row.amount_minor),
        collectedAt: row.collected_at === null ? null : new Date(row.collected_at),
        recovered: row.recovered,
      }));
      return {
        items,
        nextCursor: rows.length > limit ? (items[items.length - 1]?.shipmentId ?? null) : null,
      };
    });
  }

  /**
   * Cash paid to this merchant and then given back to a recipient, oldest first,
   * as far as `available` covers it whole. What does not fit waits for the next
   * settlement: the ledger already shows it as the merchant's debt.
   */
  private async recoverable(
    tx: TenantTransaction,
    merchantId: string,
    currency: string,
    available: bigint,
  ): Promise<{ collectionIds: string[]; totalMinor: bigint }> {
    const rows = await tx
      .select({ id: codCollections.id, amountMinor: codCollections.amountMinor })
      .from(codCollections)
      .innerJoin(settlements, eq(settlements.id, codCollections.settlementId))
      .where(
        and(
          eq(codCollections.merchantId, merchantId),
          eq(codCollections.currency, currency),
          isNotNull(codCollections.reversedAt),
          isNull(codCollections.recoverySettlementId),
          eq(settlements.status, "PAID"),
        ),
      )
      .orderBy(codCollections.reversedAt, codCollections.id)
      .for("update", { of: codCollections });
    const collectionIds: string[] = [];
    let totalMinor = 0n;
    for (const row of rows) {
      if (totalMinor + row.amountMinor <= available) {
        totalMinor += row.amountMinor;
        collectionIds.push(row.id);
      }
    }
    return { collectionIds, totalMinor };
  }

  /**
   * Refuses to approve or pay a settlement that no longer matches its parcels:
   * cash given back to a recipient after the draft, or a draft from before
   * collections were tracked, naming parcels no hub has counted. The rows stay
   * locked, so one cannot be reversed between this check and the payment.
   */
  private async assertStillTrue(tx: TenantTransaction, settlement: Settlement): Promise<void> {
    const rows = await tx
      .select({ reversedAt: codCollections.reversedAt })
      .from(codCollections)
      .where(eq(codCollections.settlementId, settlement.id))
      .orderBy(codCollections.id)
      .for("update");
    if (rows.length !== settlement.shipmentCount || rows.some((row) => row.reversedAt !== null)) {
      throw new ConflictError(
        "SETTLEMENT_STALE",
        "The parcels in this settlement changed after it was drafted. Cancel it and draft it again.",
      );
    }
  }

  private async recordAudit(
    tx: TenantTransaction,
    action: AuditAction,
    before: Settlement,
    status: string,
    extra: Record<string, string | null> = {},
  ): Promise<void> {
    await this.audit.record(tx, {
      action,
      resourceType: "settlement",
      resourceId: before.id,
      changes: { status: { from: before.status, to: status } },
      context: {
        code: before.code,
        merchantId: before.merchantId,
        netPayableMinor: before.netPayableMinor.toString(),
        currency: before.currency,
        ...extra,
      },
    });
  }

  private async viewOf(tx: TenantTransaction, id: string): Promise<SettlementView> {
    const rows = await views(tx, and(eq(settlements.id, id), visibleToCaller()), 1);
    const row = rows[0];
    if (row === undefined) {
      throw new NotFoundError("Settlement");
    }
    return row;
  }

  private async loadForUpdate(tx: TenantTransaction, id: string): Promise<Settlement> {
    const rows = await tx
      .select()
      .from(settlements)
      .where(eq(settlements.id, id))
      .limit(1)
      .for("update");
    const row = rows[0];
    if (row === undefined) {
      throw new NotFoundError("Settlement");
    }
    return row;
  }
}

/** ⚠️ Outer columns written out: see `summaries` in remittance.service.ts. */
async function views(
  tx: TenantTransaction,
  where: SQL | undefined,
  limit: number,
): Promise<SettlementView[]> {
  return tx
    .select({
      ...getTableColumns(settlements),
      merchantName: sql<
        string | null
      >`(select m.name from merchants m where m.id = settlements.merchant_id)`,
      createdByName: sql<
        string | null
      >`(select u.full_name from users u where u.id = settlements.created_by_user_id)`,
      approvedByName: sql<
        string | null
      >`(select u.full_name from users u where u.id = settlements.approved_by_user_id)`,
    })
    .from(settlements)
    .where(where)
    .orderBy(desc(settlements.id))
    .limit(limit);
}

/** RLS already narrows a merchant to their own; this hides the working states. */
function visibleToCaller(): SQL | undefined {
  return TenantContext.current()?.merchantId === undefined
    ? undefined
    : sql`${settlements.status} not in ${INTERNAL_STATUSES}`;
}

/** A unique-per-tenant settlement code. Random suffix; the unique index is the guard. */
function settlementCode(now: Date): string {
  const datePart = now.toISOString().slice(0, 10).replaceAll("-", "");
  return `ST-${datePart}-${randomBytes(3).toString("hex").toUpperCase()}`;
}
