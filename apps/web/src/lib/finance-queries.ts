import { apiFetch } from "./api";
import { fetchPage } from "./queries";
import type { PaginatedResult } from "./queries";

/**
 * The cash's way from the door to the merchant (docs/05 §7).
 *
 * Every amount is a decimal STRING of minor units: totals can pass the largest
 * integer a JSON number holds exactly.
 */

/** An amount with everything needed to print it. */
interface MoneyAmount {
  readonly amountMinor: string;
  readonly currency: string;
  readonly currencyExponent: number;
}

export interface Remittance {
  readonly id: string;
  readonly code: string;
  readonly driverId: string;
  readonly driverName: string | null;
  readonly driverCode: string | null;
  readonly hubName: string | null;
  readonly receivedByName: string | null;
  readonly status: string;
  /** What the parcels add up to, what the driver says, and what was counted. */
  readonly expectedAmountMinor: string;
  readonly declaredAmountMinor: string;
  readonly countedAmountMinor: string | null;
  readonly varianceMinor: string;
  readonly varianceDirection: "SHORTAGE" | "SURPLUS" | null;
  readonly currency: string;
  readonly currencyExponent: number;
  readonly shipmentCount: number;
  readonly varianceReason: string | null;
  readonly notes: string | null;
  readonly resolution: string | null;
  /** This driver's counted differences over the last 30 days, netted. */
  readonly recentVariances: { readonly count: number; readonly netMinor: string };
  readonly submittedAt: string | null;
  readonly confirmedAt: string | null;
  readonly resolvedAt: string | null;
}

export interface RemittanceDetail extends Remittance {
  readonly shipments: readonly {
    readonly shipmentId: string;
    readonly trackingNumber: string | null;
    readonly amountMinor: string;
    readonly collectedAt: string;
    /** Cancelled by a dispute since: no longer part of what is owed. */
    readonly reversed: boolean;
  }[];
}

export async function fetchRemittances(
  cursor?: string | null,
  filters: Readonly<Record<string, string>> = {},
): Promise<PaginatedResult<Remittance>> {
  return fetchPage<Remittance>("/v1/finance/remittances", cursor, 50, filters);
}

export async function fetchRemittance(id: string): Promise<RemittanceDetail> {
  return apiFetch<RemittanceDetail>(`/v1/finance/remittances/${encodeURIComponent(id)}`);
}

export interface CashInField {
  readonly total: MoneyAmount;
  readonly owedToMerchants: MoneyAmount;
  readonly byDriver: readonly {
    readonly driverId: string;
    readonly fullName: string | null;
    readonly employeeCode: string | null;
    readonly amountMinor: string;
    /** Declared at the counter and not counted yet. */
    readonly pendingMinor: string;
    /** Left over from earlier counts: short when positive, over when negative. */
    readonly carriedMinor: string;
    readonly oldestCollectionAt: string | null;
    readonly overdue: boolean;
  }[];
  readonly asOf: string;
}

export async function fetchCashInField(): Promise<CashInField> {
  return apiFetch<CashInField>("/v1/finance/cash-in-field");
}

export interface DailyReconciliation {
  readonly date: string;
  readonly currency: string;
  readonly currencyExponent: number;
  readonly collectedMinor: string;
  readonly collectedCount: number;
  readonly remittedMinor: string;
  readonly varianceMinor: string;
  readonly shortageMinor: string;
  readonly surplusMinor: string;
  readonly reversedMinor: string;
  readonly outstandingMinor: string;
  readonly outstandingCount: number;
  readonly reconciled: boolean;
}

/** Defaults to today in the courier's timezone, which the API knows and this server does not. */
export async function fetchReconciliation(date?: string): Promise<DailyReconciliation> {
  const query = date === undefined ? "" : `?date=${encodeURIComponent(date)}`;
  return apiFetch<DailyReconciliation>(`/v1/finance/reconciliation${query}`);
}

export interface DriverCash {
  readonly driverId: string;
  readonly fullName: string;
  readonly employeeCode: string;
  readonly balance: MoneyAmount;
  readonly pendingMinor: string;
  readonly carriedMinor: string;
  readonly unremittedCollections: readonly {
    readonly shipmentId: string;
    readonly trackingNumber: string | null;
    readonly amountMinor: string;
    readonly collectedAt: string;
  }[];
  readonly unremittedCount: number;
  readonly oldestCollectionAt: string | null;
  readonly remittanceOverdue: boolean;
}

export async function fetchDriverCash(driverId: string): Promise<DriverCash> {
  return apiFetch<DriverCash>(`/v1/finance/drivers/${encodeURIComponent(driverId)}/cash`);
}

/** A merchant with collected cash not yet paid out. */
interface EligibleMerchant {
  readonly merchantId: string;
  readonly merchantName: string;
  /** Counted at a hub: can be paid today. */
  readonly settleableMinor: string;
  readonly settleableCount: number;
  /** Collected, still with a driver. */
  readonly awaitingMinor: string;
  readonly awaitingCount: number;
  /** Paid out before, then cancelled by a dispute: taken off the next payment. */
  readonly recoverableMinor: string;
  readonly oldestDay: string | null;
}

interface EligibleMerchants extends PaginatedResult<EligibleMerchant> {
  readonly currency: string;
  readonly currencyExponent: number;
}

export async function fetchEligibleMerchants(cursor?: string | null): Promise<EligibleMerchants> {
  const query = new URLSearchParams({ limit: "50" });
  if (cursor !== undefined && cursor !== null) {
    query.set("cursor", cursor);
  }
  const result = await apiFetch<{
    readonly currency: string;
    readonly currencyExponent: number;
    readonly data: readonly EligibleMerchant[];
    readonly page: { readonly nextCursor: string | null; readonly hasMore: boolean };
  }>(`/v1/finance/settlements/eligible?${query.toString()}`);
  return {
    data: result.data,
    cursor: result.page.hasMore ? result.page.nextCursor : null,
    currency: result.currency,
    currencyExponent: result.currencyExponent,
  };
}

export interface Settlement {
  readonly id: string;
  readonly merchantId: string;
  readonly merchantName: string | null;
  readonly code: string;
  readonly status: string;
  readonly periodFrom: string;
  readonly periodTo: string;
  readonly grossCodAmountMinor: string;
  readonly deliveryFeesMinor: string;
  readonly adjustmentsMinor: string;
  readonly netPayableMinor: string;
  readonly currency: string;
  readonly currencyExponent: number;
  readonly shipmentCount: number;
  readonly paymentMethod: string | null;
  readonly paymentReference: string | null;
  readonly createdByUserId: string;
  readonly createdByName: string | null;
  readonly approvedByName: string | null;
  readonly approvedAt: string | null;
  readonly paidAt: string | null;
  readonly createdAt: string;
}

export async function fetchSettlements(
  cursor?: string | null,
  filters: Readonly<Record<string, string>> = {},
): Promise<PaginatedResult<Settlement>> {
  return fetchPage<Settlement>("/v1/finance/settlements", cursor, 50, filters);
}

export async function fetchSettlement(id: string): Promise<Settlement> {
  return apiFetch<Settlement>(`/v1/finance/settlements/${encodeURIComponent(id)}`);
}

export interface SettlementLine {
  readonly shipmentId: string;
  readonly trackingNumber: string | null;
  readonly amountMinor: string;
  readonly collectedAt: string | null;
  /** Money taken back for a parcel paid in an earlier settlement. */
  readonly recovered: boolean;
}

export async function fetchSettlementLines(
  id: string,
  cursor?: string | null,
): Promise<PaginatedResult<SettlementLine>> {
  return fetchPage<SettlementLine>(
    `/v1/finance/settlements/${encodeURIComponent(id)}/shipments`,
    cursor,
    100,
  );
}
