import { apiFetch, orNotFound } from "./api";
import { fetchPage } from "./queries";
import type { PaginatedResult } from "./queries";

/** Hubs, and what moves between them. */

export interface ManifestSummary {
  readonly id: string;
  readonly code: string;
  readonly type: string;
  readonly status: string;
  readonly fromHubId: string | null;
  readonly toHubId: string | null;
  readonly fromHubName: string | null;
  readonly toHubName: string | null;
  readonly fromDriverName: string | null;
  readonly toDriverName: string | null;
  readonly vehicleId: string | null;
  readonly vehiclePlate: string | null;
  readonly itemCount: number;
  readonly discrepancyCount: number;
  readonly createdAt: string;
  readonly sealedAt: string | null;
  readonly dispatchedAt: string | null;
  readonly receivedAt: string | null;
  readonly reconciledAt: string | null;
}

export interface ManifestItem {
  readonly shipmentId: string;
  readonly trackingNumber: string;
  readonly recipientName: string;
  readonly destinationCity: string | null;
  readonly scanStatus: string;
}

export interface Discrepancy {
  readonly kind: string;
  readonly shipmentId: string | null;
  readonly trackingNumber: string;
  readonly resolutionReason: string | null;
  readonly resolvedAt: string | null;
}

export async function fetchManifests(
  cursor: string | undefined,
  filters: Readonly<Record<string, string>>,
): Promise<PaginatedResult<ManifestSummary>> {
  return fetchPage<ManifestSummary>("/v1/manifests", cursor, undefined, filters);
}

export async function fetchManifest(id: string): Promise<ManifestSummary> {
  return orNotFound(apiFetch<ManifestSummary>(`/v1/manifests/${encodeURIComponent(id)}`));
}

export async function findManifestByCode(code: string): Promise<ManifestSummary> {
  return apiFetch<ManifestSummary>(`/v1/manifests/by-code/${encodeURIComponent(code)}`);
}

export async function fetchManifestItems(id: string): Promise<readonly ManifestItem[]> {
  const result = await apiFetch<{ data: readonly ManifestItem[] }>(
    `/v1/manifests/${encodeURIComponent(id)}/items`,
  );
  return result.data;
}

export async function fetchDiscrepancies(id: string): Promise<readonly Discrepancy[]> {
  const report = await apiFetch<{
    missing: readonly Discrepancy[];
    unexpected: readonly Discrepancy[];
  }>(`/v1/manifests/${encodeURIComponent(id)}/discrepancies`);
  return [...report.unexpected, ...report.missing];
}
