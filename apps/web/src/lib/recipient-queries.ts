import { apiFetch, orNotFound } from "./api";
import { fetchPage } from "./queries";
import type { PaginatedResult } from "./queries";

/** One person who receives parcels: their phone is their identity. */
export interface Recipient {
  readonly id: string;
  readonly fullName: string;
  readonly phone: string;
  readonly phoneAlt: string | null;
  readonly preferredLanguage: string | null;
  readonly notes: string | null;
  readonly totalShipments: number;
  readonly successfulDeliveries: number;
  readonly failedDeliveries: number;
  readonly lastShipmentAt: string | null;
  readonly isBlocked: boolean;
  readonly blockReason: string | null;
}

export async function fetchRecipients(
  cursor: string | undefined,
  filters: Readonly<Record<string, string>>,
): Promise<PaginatedResult<Recipient>> {
  return fetchPage<Recipient>("/v1/recipients", cursor, 25, filters);
}

export async function fetchRecipient(id: string): Promise<Recipient> {
  return orNotFound(apiFetch<Recipient>(`/v1/recipients/${encodeURIComponent(id)}`));
}
