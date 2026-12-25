import { Injectable } from "@nestjs/common";
import { and, eq, inArray, sql } from "drizzle-orm";

import { DatabaseService, localToday, onLocalDays } from "../../../shared/database/index.js";
import { CurrencyService } from "../../../shared/money/index.js";
import { roundTo } from "../../../shared/math/index.js";
import { TenantService } from "../../platform/index.js";
import { shipments, shipmentEvents } from "../domain/schema.js";
import { COD_COLLECTED_STATUSES, COD_OWED_STATUSES } from "../domain/shipment-status.js";

interface StatusCount {
  readonly status: string;
  readonly count: number;
}

export interface DashboardStats {
  readonly totalShipments: number;
  readonly byStatus: readonly StatusCount[];
  readonly todayCreated: number;
  readonly todayDelivered: number;
  readonly todayFailed: number;
  readonly deliveryRate: number;
  readonly avgAttemptsPerDelivery: number;
  /** Everything collected at the door and kept: owed plus settled. */
  readonly codCollectedMinor: string;
  /** On parcels not delivered yet. */
  readonly codPendingMinor: string;
  /** Collected, and not yet paid to the merchant. */
  readonly codOwedMinor: string;
  /** Paid to the merchant. */
  readonly codSettledMinor: string;
  readonly currency: string;
  /**
   * ISO 4217 minor-unit exponent, read from the `currencies` table.
   *
   * Returned so no client has to assume one. TND has THREE decimals, and a UI
   * that divides by a hardcoded 100 misprices every Tunisian amount by a factor
   * of ten.
   */
  readonly currencyExponent: number;
}

export interface MerchantStats {
  readonly merchantId: string;
  readonly totalShipments: number;
  readonly byStatus: readonly StatusCount[];
  readonly deliveryRate: number;
  readonly avgAttemptsPerDelivery: number;
  readonly totalCodMinor: string;
  readonly deliveredCodMinor: string;
  readonly currency: string;
  /** ISO 4217 minor-unit exponent. See {@link DashboardStats.currencyExponent}. */
  readonly currencyExponent: number;
}

export interface DriverStats {
  readonly driverId: string;
  readonly totalDeliveries: number;
  readonly totalFailures: number;
  readonly deliveryRate: number;
  readonly totalAttempts: number;
  readonly avgAttemptsPerDelivery: number;
  readonly onTimeRate: number;
  readonly codCollectedMinor: string;
  readonly currency: string;
  /** ISO 4217 minor-unit exponent. See {@link DashboardStats.currencyExponent}. */
  readonly currencyExponent: number;
}

@Injectable()
export class ShipmentStatsService {
  constructor(
    private readonly database: DatabaseService,
    private readonly currencies: CurrencyService,
    private readonly tenants: TenantService,
  ) {}

  /** The currency asked for, or the one this courier works in. */
  private async currencyOr(currency: string | undefined): Promise<string> {
    return currency ?? (await this.tenants.profile()).defaultCurrency;
  }

  async dashboard(requested?: string): Promise<DashboardStats> {
    const { timezone, defaultCurrency } = await this.tenants.profile();
    const currency = requested ?? defaultCurrency;
    // Resolved before the transaction opens: the exponent is process-cached
    // reference data, and holding a transaction open across it would be waste.
    const currencyExponent = await this.currencies.exponentOf(currency);
    return this.database.withTenant(async (tx) => {
      const today = localToday(timezone);
      const day = { from: today, to: today };

      const statusRows = await tx
        .select({
          status: shipments.status,
          count: sql<number>`count(*)::int`,
        })
        .from(shipments)
        .groupBy(shipments.status);

      let total = 0;
      const byStatus: StatusCount[] = [];
      for (const row of statusRows) {
        total += row.count;
        byStatus.push({ status: row.status, count: row.count });
      }

      const createdRows = await tx
        .select({ count: sql<number>`count(*)::int` })
        .from(shipments)
        .where(onLocalDays(shipments.createdAt, day, timezone));
      const todayCreated = createdRows[0]?.count ?? 0;

      // ⚠️ Joined to `shipments` even though every column is on the event: the
      // event table is tenant-wide, and only the parcel's own policy narrows a
      // merchant (I24) or a commercial (I25) to their own. Without the join a
      // merchant's dashboard counted the whole courier's deliveries.
      const outcomeRows = await tx
        .select({
          eventType: shipmentEvents.eventType,
          count: sql<number>`count(*)::int`,
        })
        .from(shipmentEvents)
        .innerJoin(shipments, eq(shipments.id, shipmentEvents.shipmentId))
        .where(
          and(
            inArray(shipmentEvents.eventType, ["delivered", "delivery_failed"]),
            onLocalDays(shipmentEvents.occurredAt, day, timezone),
          ),
        )
        .groupBy(shipmentEvents.eventType);
      const outcome = (type: string): number =>
        outcomeRows.find((row) => row.eventType === type)?.count ?? 0;
      const todayDelivered = outcome("delivered");
      const todayFailed = outcome("delivery_failed");

      const deliveredTotal = byStatus.find((s) => s.status === "DELIVERED")?.count ?? 0;
      const terminalCount =
        deliveredTotal +
        (byStatus.find((s) => s.status === "RETURNED")?.count ?? 0) +
        (byStatus.find((s) => s.status === "CANCELLED")?.count ?? 0);
      const deliveryRate = terminalCount > 0 ? deliveredTotal / terminalCount : 0;

      const avgRows = await tx
        .select({ avg: sql<number>`coalesce(avg(attempt_count)::numeric(5,2), 0)` })
        .from(shipments)
        .where(eq(shipments.status, "DELIVERED"));
      const avgAttemptsPerDelivery = Number(avgRows[0]?.avg ?? 0);

      const codRows = await tx
        .select({
          codStatus: shipments.codStatus,
          total: sql<string>`coalesce(sum(cod_amount_minor), 0)::text`,
        })
        .from(shipments)
        .where(eq(shipments.currency, currency))
        .groupBy(shipments.codStatus);

      const cod = (statuses: readonly string[]): string =>
        codRows
          .filter((row) => statuses.includes(row.codStatus))
          .reduce((sum, row) => sum + BigInt(row.total), 0n)
          .toString();

      return {
        totalShipments: total,
        byStatus,
        todayCreated,
        todayDelivered,
        todayFailed,
        deliveryRate: roundTo(deliveryRate, 4),
        avgAttemptsPerDelivery,
        codCollectedMinor: cod(COD_COLLECTED_STATUSES),
        codPendingMinor: cod(["PENDING"]),
        codOwedMinor: cod(COD_OWED_STATUSES),
        codSettledMinor: cod(["SETTLED"]),
        currency,
        currencyExponent,
      };
    });
  }

  async merchantStats(merchantId: string, requested?: string): Promise<MerchantStats> {
    const currency = await this.currencyOr(requested);
    const currencyExponent = await this.currencies.exponentOf(currency);
    return this.database.withTenant(async (tx) => {
      const statusRows = await tx
        .select({
          status: shipments.status,
          count: sql<number>`count(*)::int`,
        })
        .from(shipments)
        .where(and(eq(shipments.merchantId, merchantId), eq(shipments.currency, currency)))
        .groupBy(shipments.status);

      let total = 0;
      const byStatus: StatusCount[] = [];
      for (const row of statusRows) {
        total += row.count;
        byStatus.push({ status: row.status, count: row.count });
      }

      const delivered = byStatus.find((s) => s.status === "DELIVERED")?.count ?? 0;
      const terminal =
        delivered +
        (byStatus.find((s) => s.status === "RETURNED")?.count ?? 0) +
        (byStatus.find((s) => s.status === "CANCELLED")?.count ?? 0);
      const deliveryRate = terminal > 0 ? delivered / terminal : 0;

      const avgRows = await tx
        .select({ avg: sql<number>`coalesce(avg(attempt_count)::numeric(5,2), 0)` })
        .from(shipments)
        .where(and(eq(shipments.merchantId, merchantId), eq(shipments.status, "DELIVERED")));
      const avgAttemptsPerDelivery = Number(avgRows[0]?.avg ?? 0);

      const codRows = await tx
        .select({
          total: sql<string>`coalesce(sum(cod_amount_minor), 0)::text`,
          delivered: sql<string>`coalesce(sum(case when status = 'DELIVERED' then cod_amount_minor else 0 end), 0)::text`,
        })
        .from(shipments)
        .where(and(eq(shipments.merchantId, merchantId), eq(shipments.currency, currency)));

      return {
        merchantId,
        totalShipments: total,
        byStatus,
        deliveryRate: roundTo(deliveryRate, 4),
        avgAttemptsPerDelivery,
        totalCodMinor: codRows[0]?.total ?? "0",
        deliveredCodMinor: codRows[0]?.delivered ?? "0",
        currency,
        currencyExponent,
      };
    });
  }

  async driverStats(driverId: string, requested?: string): Promise<DriverStats> {
    const currency = await this.currencyOr(requested);
    const currencyExponent = await this.currencies.exponentOf(currency);
    return this.database.withTenant(async (tx) => {
      // Joined to `shipments` for its row policies: see `dashboard`.
      const countRows = await tx
        .select({
          delivered: sql<number>`(count(distinct ${shipmentEvents.shipmentId})
            filter (where ${shipmentEvents.eventType} = 'delivered'))::int`,
          failed: sql<number>`(count(distinct ${shipmentEvents.shipmentId})
            filter (where ${shipmentEvents.eventType} = 'delivery_failed'))::int`,
          attempted: sql<number>`(count(*)
            filter (where ${shipmentEvents.eventType} = 'delivery_attempted'))::int`,
        })
        .from(shipmentEvents)
        .innerJoin(shipments, eq(shipments.id, shipmentEvents.shipmentId))
        .where(eq(shipmentEvents.driverId, driverId));
      const totalDeliveries = countRows[0]?.delivered ?? 0;
      const totalFailures = countRows[0]?.failed ?? 0;
      const totalAttempts = countRows[0]?.attempted ?? 0;

      const totalOutcomes = totalDeliveries + totalFailures;
      const deliveryRate = totalOutcomes > 0 ? totalDeliveries / totalOutcomes : 0;
      const avgAttemptsPerDelivery = totalDeliveries > 0 ? totalAttempts / totalDeliveries : 0;

      const onTimeRows = await tx
        .select({
          total: sql<number>`count(*)::int`,
          onTime: sql<number>`count(*) filter (where se.occurred_at <= s.promised_to)::int`,
        })
        .from(sql`shipment_events se join shipments s on se.shipment_id = s.id`)
        .where(
          sql`se.driver_id = ${driverId} and se.event_type = 'delivered' and s.promised_to is not null`,
        );
      const onTimeTotal = onTimeRows[0]?.total ?? 0;
      const onTimeCount = onTimeRows[0]?.onTime ?? 0;
      const onTimeRate = onTimeTotal > 0 ? onTimeCount / onTimeTotal : 0;

      const codRows = await tx
        .select({
          total: sql<string>`coalesce(sum(s.cod_amount_minor), 0)::text`,
        })
        .from(sql`shipment_events se join shipments s on se.shipment_id = s.id`)
        .where(
          sql`se.driver_id = ${driverId} and se.event_type = 'delivered' and s.currency = ${currency}`,
        );

      return {
        driverId,
        totalDeliveries,
        totalFailures,
        deliveryRate: roundTo(deliveryRate, 4),
        totalAttempts,
        avgAttemptsPerDelivery: roundTo(avgAttemptsPerDelivery, 2),
        onTimeRate: roundTo(onTimeRate, 4),
        codCollectedMinor: codRows[0]?.total ?? "0",
        currency,
        currencyExponent,
      };
    });
  }

  async lookupByTrackingNumber(trackingNumber: string): Promise<{
    readonly id: string;
    readonly trackingNumber: string;
    readonly status: string;
    readonly recipientName: string;
    readonly codAmountMinor: string;
    readonly currency: string;
    readonly createdAt: Date;
    readonly updatedAt: Date;
  } | null> {
    return this.database.withTenant(async (tx) => {
      const rows = await tx
        .select({
          id: shipments.id,
          trackingNumber: shipments.trackingNumber,
          status: shipments.status,
          recipientName: shipments.recipientName,
          codAmountMinor: shipments.codAmountMinor,
          currency: shipments.currency,
          createdAt: shipments.createdAt,
          updatedAt: shipments.updatedAt,
        })
        .from(shipments)
        .where(eq(shipments.trackingNumber, trackingNumber))
        .limit(1);
      const row = rows[0];
      if (row === undefined) return null;
      return {
        ...row,
        codAmountMinor: row.codAmountMinor.toString(),
      };
    });
  }
}
