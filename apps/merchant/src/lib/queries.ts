import { apiFetch } from "./api";

/**
 * Typed reads. One place that knows the API's response shapes, so a contract
 * change surfaces here rather than in six components.
 */

export interface BootstrapConfig {
  readonly currency: { readonly code: string; readonly exponent: number; readonly symbol: string };
  readonly timezone: string;
  readonly features: Record<string, boolean>;
}

export interface DashboardStats {
  readonly totalShipments: number;
  readonly byStatus: readonly { readonly status: string; readonly count: number }[];
  readonly todayCreated: number;
  readonly todayDelivered: number;
  readonly todayFailed: number;
  readonly deliveryRate: number;
  readonly codCollectedMinor: string;
  readonly codPendingMinor: string;
  /** Collected from recipients and not paid to the merchant yet. */
  readonly codOwedMinor: string;
  readonly codSettledMinor: string;
  readonly currency: string;
}

interface ShipmentSummary {
  readonly id: string;
  readonly trackingNumber: string;
  readonly status: string;
  readonly recipientName: string;
  readonly recipientPhone: string;
  readonly codAmountMinor: string;
  readonly codStatus: string;
  readonly currency: string;
  readonly weightGrams: number;
  readonly parcelCount: number;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface ShipmentDetail extends ShipmentSummary {
  /** The page the recipient follows it on. Null while the courier has it switched off. */
  readonly trackingUrl: string | null;
}

export interface Page<T> {
  readonly data: readonly T[];
  readonly page: { readonly nextCursor: string | null; readonly hasMore: boolean };
}

export type ShipmentPage = Page<ShipmentSummary>;

export interface Payment {
  readonly id: string;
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
  readonly paidAt: string | null;
}

export interface PaymentLine {
  readonly shipmentId: string;
  readonly trackingNumber: string;
  readonly amountMinor: string;
  readonly collectedAt: string | null;
  readonly recovered: boolean;
}

export interface ShipmentEvent {
  readonly id: string;
  readonly eventType: string;
  readonly occurredAt: string;
  readonly reasonCode: string | null;
}

export interface AddressBookEntry {
  readonly phone: string;
  readonly fullName: string;
  readonly lastDestination: { readonly street: string; readonly city: string | null } | null;
  readonly totalShipments: number;
  readonly returned: number;
  readonly lastShipmentAt: string;
}

/**
 * The app-shell config — currency exponent above all.
 *
 * ⚠️ Every amount in this portal is formatted from `currency.exponent`. TND has
 * three decimal places, and a hardcoded 2 would misstate what a merchant is owed
 * by a factor of ten.
 */
export async function fetchBootstrap(): Promise<BootstrapConfig> {
  return apiFetch<BootstrapConfig>("/v1/config/bootstrap");
}

export async function fetchDashboard(currency: string): Promise<DashboardStats> {
  // RLS narrows this to the caller's own rows: a MERCHANT token sees only its
  // own parcels, so the "dashboard" is already this merchant's dashboard
  // (invariant I24). No merchant id is passed, and none could be trusted if it were.
  return apiFetch<DashboardStats>(
    `/v1/shipments/dashboard?currency=${encodeURIComponent(currency)}`,
  );
}

export async function fetchShipments(params: {
  readonly status?: string;
  readonly cursor?: string;
  readonly limit?: number;
}): Promise<ShipmentPage> {
  const query = new URLSearchParams();
  if (params.status !== undefined && params.status !== "") query.set("status", params.status);
  if (params.cursor !== undefined && params.cursor !== "") query.set("cursor", params.cursor);
  query.set("limit", String(params.limit ?? 20));
  return apiFetch<ShipmentPage>(`/v1/shipments?${query.toString()}`);
}

export async function fetchShipment(id: string): Promise<ShipmentDetail> {
  return apiFetch<ShipmentDetail>(`/v1/shipments/${encodeURIComponent(id)}`);
}

export async function fetchShipmentEvents(id: string): Promise<readonly ShipmentEvent[]> {
  return apiFetch<readonly ShipmentEvent[]>(`/v1/shipments/${encodeURIComponent(id)}/events`);
}

/**
 * The courier's payments to this merchant (RLS narrows them, invariant I24).
 *
 * Asked for one status at a time. A DRAFT is never requested: the courier is
 * still preparing it and may change or cancel it.
 */
export async function fetchPayments(
  status: "APPROVED" | "PAID",
  cursor?: string,
): Promise<Page<Payment>> {
  const query = new URLSearchParams({ status, limit: "20" });
  if (cursor !== undefined && cursor !== "") query.set("cursor", cursor);
  return apiFetch<Page<Payment>>(`/v1/finance/settlements?${query.toString()}`);
}

export async function fetchPayment(id: string): Promise<Payment> {
  return apiFetch<Payment>(`/v1/finance/settlements/${encodeURIComponent(id)}`);
}

export async function fetchPaymentLines(id: string, cursor?: string): Promise<Page<PaymentLine>> {
  const query = new URLSearchParams({ limit: "50" });
  if (cursor !== undefined && cursor !== "") query.set("cursor", cursor);
  return apiFetch<Page<PaymentLine>>(
    `/v1/finance/settlements/${encodeURIComponent(id)}/shipments?${query.toString()}`,
  );
}

/**
 * The merchant's own recipients.
 *
 * ⚠️ Projected from their OWN shipments, not from the tenant's `recipients`
 * table — that one is shared across every merchant on the platform, so exposing
 * it would hand a merchant their competitors' customer list (RM-R1, migration
 * 0021).
 */
export async function fetchAddressBook(): Promise<readonly AddressBookEntry[]> {
  const page = await apiFetch<{ data: readonly AddressBookEntry[] }>("/v1/address-book?limit=100");
  return page.data;
}
