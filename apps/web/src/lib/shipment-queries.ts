import { apiFetch, orNotFound } from "./api";
import { filled } from "./form-data";
import { fetchCities, fetchMerchants, fetchPage } from "./queries";
import type { Choice, PaginatedResult } from "./queries";

/** Parcels: the list, one parcel, and what is recorded about it. */

export interface ShipmentSummary {
  readonly id: string;
  readonly trackingNumber: string;
  readonly status: string;
  readonly recipientName: string;
  readonly recipientPhone: string;
  readonly merchantId: string | null;
  /** Null for a parcel sent by nobody on file. */
  readonly merchantName: string | null;
  readonly currency: string;
  /** Minor units as a decimal STRING. A bigint; parsing it as a number rounds. */
  /** Null for somebody who may not read amounts; "0" when there is nothing to collect. */
  readonly codAmountMinor: string | null;
  /** ISO 4217 exponent for `currency`. TND is 3, so never hardcode it. */
  readonly currencyExponent: number;
  readonly createdAt: string;
}

export interface ShipmentDetail extends ShipmentSummary {
  readonly externalReference: string | null;
  readonly recipientPhoneAlt: string | null;
  readonly senderName: string;
  readonly senderPhone: string;
  readonly origin: ShipmentAddress;
  readonly destination: ShipmentAddress;
  /** The page the recipient follows it on. Null while the courier has it switched off. */
  readonly trackingUrl: string | null;
  readonly codStatus: string;
  readonly serviceLevel: string;
  readonly parcelCount: number;
  readonly weightGrams: number;
  readonly attemptCount: number;
  readonly maxAttempts: number;
  readonly promisedTo: string | null;
  readonly currentCustodyType: string | null;
  readonly currentCustodyId: string | null;
}

interface ShipmentAddress {
  readonly rawInput: string;
  readonly line1: string | null;
  readonly city: string | null;
  readonly accessNotes: string | null;
}

export interface ShipmentEvent {
  readonly id: string;
  readonly eventType: string;
  /** The device's clock: when it happened. */
  readonly occurredAt: string;
  /** The server's clock: when we heard. Much later for a driver who was offline. */
  readonly recordedAt: string;
  readonly hubId: string | null;
  readonly hubName: string | null;
  readonly driverId: string | null;
  readonly driverName: string | null;
  readonly reasonCode: string | null;
  /** The courier's own wording for the reason, by language. */
  readonly reasonLabels: Readonly<Record<string, string>> | null;
}

export interface ShipmentLeg {
  readonly id: string;
  readonly legType: string;
  readonly status: string;
  readonly fromHubName: string | null;
  readonly toHubName: string | null;
  readonly stopSequence: number | null;
  readonly routeId: string | null;
  readonly routeCode: string | null;
  readonly driverName: string | null;
}

export interface ProofOfDelivery {
  readonly podType: string;
  readonly recipientName: string;
  readonly recipientRelationship: string | null;
  readonly capturedAt: string;
  readonly distanceFromDestinationM: number | null;
  readonly media: readonly {
    readonly id: string;
    readonly purpose: string;
    readonly status: string;
  }[];
}

export async function fetchShipments(
  cursor: string | undefined,
  filters: Readonly<Record<string, string>>,
): Promise<PaginatedResult<ShipmentSummary>> {
  return fetchPage<ShipmentSummary>("/v1/shipments", cursor, undefined, filters);
}

export async function fetchShipment(id: string): Promise<ShipmentDetail> {
  return orNotFound(apiFetch<ShipmentDetail>(`/v1/shipments/${encodeURIComponent(id)}`));
}

export async function fetchShipmentEvents(id: string): Promise<readonly ShipmentEvent[]> {
  return listOf<ShipmentEvent>(id, "events");
}

export async function fetchShipmentLegs(id: string): Promise<readonly ShipmentLeg[]> {
  return listOf<ShipmentLeg>(id, "legs");
}

/** Null until the parcel has been delivered. */
export async function fetchProof(id: string): Promise<ProofOfDelivery | null> {
  const result = await apiFetch<{ data: ProofOfDelivery | null }>(
    `/v1/shipments/${encodeURIComponent(id)}/proof`,
  );
  return result.data;
}

async function listOf<T>(id: string, what: string): Promise<readonly T[]> {
  const result = await orNotFound(
    apiFetch<{ data: readonly T[] }>(`/v1/shipments/${encodeURIComponent(id)}/${what}`),
  );
  return result.data;
}

/** The merchants a parcel can be sent for, or filtered by. */
export async function fetchMerchantChoices(): Promise<readonly Choice[]> {
  const merchants = await fetchMerchants(null, 200);
  return merchants.data
    .map((merchant) => ({ value: merchant.id, label: merchant.name }))
    .sort((a, b) => a.label.localeCompare(b.label));
}

/** The cities the courier serves. Empty when no coverage list was ever set up. */
export async function fetchCityChoices(): Promise<readonly Choice[]> {
  const cities = await fetchCities(null, filled("active", "true"));
  return cities.data
    .map((city) => ({ value: city.name, label: `${city.name} (${city.governorate})` }))
    .sort((a, b) => a.label.localeCompare(b.label));
}
