import { apiFetch, orNotFound } from "./api";
import { fetchPage } from "./queries";
import type { Choice, PaginatedResult } from "./queries";

export interface Complaint {
  readonly id: string;
  readonly code: string;
  readonly type: string;
  readonly status: string;
  readonly severity: string;
  readonly shipmentId: string | null;
  readonly trackingNumber: string | null;
  readonly merchantId: string | null;
  readonly merchantName: string | null;
  readonly recipientName: string | null;
  readonly driverId: string | null;
  readonly driverName: string | null;
  readonly raisedByType: string;
  readonly description: string;
  readonly assignedToUserId: string | null;
  readonly assignedToName: string | null;
  readonly slaDueAt: string | null;
  /** Late now, or for a closed one, late when it was closed. */
  readonly slaBreached: boolean;
  readonly resolution: string | null;
  readonly resolvedAt: string | null;
  readonly codReversed: boolean;
  readonly createdAt: string;
}

export interface ComplaintEntry {
  readonly id: string;
  /** STATUS_CHANGED | COMMENT | ASSIGNED | REVERSAL_POSTED. */
  readonly kind: string;
  readonly toStatus: string | null;
  readonly note: string | null;
  readonly assignedToName: string | null;
  readonly actorType: string;
  readonly actorName: string | null;
  readonly createdAt: string;
}

export interface ComplaintDetail extends Complaint {
  readonly activity: readonly ComplaintEntry[];
}

export interface ComplaintDeadline {
  readonly type: string;
  readonly dueHours: number;
  readonly isDefault: boolean;
}

export async function fetchComplaints(
  cursor: string | undefined,
  filters: Readonly<Record<string, string>>,
): Promise<PaginatedResult<Complaint>> {
  return fetchPage<Complaint>("/v1/complaints", cursor, 25, filters);
}

export async function fetchComplaint(id: string): Promise<ComplaintDetail> {
  return orNotFound(apiFetch<ComplaintDetail>(`/v1/complaints/${encodeURIComponent(id)}`));
}

/** Who a case can be handed to. */
export async function fetchHandlerChoices(): Promise<readonly Choice[]> {
  const { data } = await apiFetch<{
    readonly data: readonly { readonly id: string; readonly fullName: string }[];
  }>("/v1/complaints/handlers");
  return data.map((person) => ({ value: person.id, label: person.fullName }));
}

export async function fetchComplaintDeadlines(): Promise<readonly ComplaintDeadline[]> {
  const { data } = await apiFetch<{ readonly data: readonly ComplaintDeadline[] }>(
    "/v1/complaints/sla-policies",
  );
  return data;
}
