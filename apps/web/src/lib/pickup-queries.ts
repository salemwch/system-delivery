import { apiFetch, orNotFound } from "./api";
import { fetchPage } from "./queries";
import type { PaginatedResult } from "./queries";

/** A collection: the courier goes to a merchant and takes their parcels. */
export interface Pickup {
  readonly id: string;
  /** What people quote on the phone, e.g. PU-4K2M-9XQ1. */
  readonly code: string;
  readonly merchantId: string;
  /** Null when the merchant is outside the caller's scope. Never assume a name. */
  readonly merchantName: string | null;
  readonly status: string;
  readonly pickupAddress: string | null;
  readonly contactName: string;
  readonly contactPhone: string;
  readonly requestedWindowFrom: string;
  readonly requestedWindowTo: string;
  readonly estimatedParcelCount: number;
  /** Null until collected; then what was actually scanned. */
  readonly actualParcelCount: number | null;
  readonly outcomeReason: string | null;
  /** The login of whoever goes: a driver, or a commercial who took it on. */
  readonly assignedDriverId: string | null;
  readonly collectorName: string | null;
  readonly requestedAt: string;
  readonly acceptedAt: string | null;
  readonly assignedAt: string | null;
  readonly collectedAt: string | null;
  readonly completedAt: string | null;
  readonly cancelledAt: string | null;
  readonly cancellationReason: string | null;
  readonly notes: string | null;
}

interface PickupParcel {
  readonly shipmentId: string;
  readonly trackingNumber: string;
  /** EXPECTED | SCANNED | MISSING. */
  readonly scanStatus: string;
  readonly scannedAt: string | null;
}

export interface PickupParcels {
  readonly data: readonly PickupParcel[];
  readonly summary: {
    readonly total: number;
    readonly scanned: number;
    readonly missing: number;
  };
}

export async function fetchPickups(
  cursor: string | undefined,
  filters: Readonly<Record<string, string>>,
): Promise<PaginatedResult<Pickup>> {
  return fetchPage<Pickup>("/v1/pickups", cursor, 25, filters);
}

export async function fetchPickup(id: string): Promise<Pickup> {
  return orNotFound(apiFetch<Pickup>(`/v1/pickups/${encodeURIComponent(id)}`));
}

export async function fetchPickupParcels(id: string): Promise<PickupParcels> {
  return orNotFound(apiFetch<PickupParcels>(`/v1/pickups/${encodeURIComponent(id)}/shipments`));
}
