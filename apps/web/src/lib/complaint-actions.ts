"use server";

import { randomUUID } from "node:crypto";

import { redirect } from "next/navigation";
import { z } from "zod";

import { ApiError, apiFetch } from "./api";
import { pick } from "./form-data";
import type { FormState } from "./form-state";
import { toLocale } from "./i18n";
import { invalid, runCommand } from "./run-command";
import { requiredText } from "./schemas";

/**
 * Records what somebody complained about.
 *
 * The parcel is typed as its number, because that is what the person on the phone
 * reads out. A number nobody knows is a problem with that box, said there.
 */
export async function raiseComplaint(
  locale: string,
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  const parsed = z
    .object({
      requestKey: z.uuid(),
      type: requiredText(50),
      severity: requiredText(20),
      raisedByType: requiredText(20),
      description: requiredText(4000),
      trackingNumber: requiredText(100)
        .transform((value) => value.toUpperCase())
        .optional(),
      merchantId: z.uuid().optional(),
      driverId: z.uuid().optional(),
    })
    .refine(
      (value) =>
        value.trackingNumber !== undefined ||
        value.merchantId !== undefined ||
        value.driverId !== undefined,
      { path: ["trackingNumber"], message: "COMPLAINT_ABOUT_NOTHING" },
    )
    .refine((value) => value.type !== "COD_DISPUTE" || value.trackingNumber !== undefined, {
      path: ["trackingNumber"],
      message: "required",
    })
    .safeParse(
      pick(
        formData,
        "requestKey",
        "type",
        "severity",
        "raisedByType",
        "description",
        "trackingNumber",
        "merchantId",
        "driverId",
      ),
    );
  if (!parsed.success) {
    return invalid(parsed.error);
  }
  const { requestKey, trackingNumber, ...body } = parsed.data;

  let shipment: { readonly shipmentId?: string } = {};
  if (trackingNumber !== undefined) {
    const id = await parcelId(trackingNumber);
    if (id === null) {
      return { error: "validation", fieldErrors: { trackingNumber: "SHIPMENT_NOT_FOUND" } };
    }
    shipment = { shipmentId: id };
  }
  return runCommand(locale, async () => {
    const raised = await apiFetch<{ id: string }>("/v1/complaints", {
      method: "POST",
      body: { ...body, ...shipment, idempotencyKey: requestKey },
    });
    redirect(`/${toLocale(locale)}/complaints/${raised.id}`);
  });
}

async function parcelId(trackingNumber: string): Promise<string | null> {
  try {
    const found = await apiFetch<{ id: string }>(
      `/v1/shipments/lookup/${encodeURIComponent(trackingNumber)}`,
    );
    return found.id;
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) {
      return null;
    }
    throw error;
  }
}

export async function assignComplaint(
  locale: string,
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  const parsed = z
    .object({ complaintId: z.uuid(), assignedToUserId: z.uuid("required") })
    .safeParse(pick(formData, "complaintId", "assignedToUserId"));
  if (!parsed.success) {
    return invalid(parsed.error);
  }
  const { complaintId, assignedToUserId } = parsed.data;
  return runCommand(locale, () =>
    apiFetch(`/v1/complaints/${complaintId}/assign`, {
      method: "POST",
      body: { assignedToUserId },
    }),
  );
}

export async function commentComplaint(
  locale: string,
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  const parsed = z
    .object({ complaintId: z.uuid(), requestKey: z.uuid(), note: requiredText(2000) })
    .safeParse(pick(formData, "complaintId", "requestKey", "note"));
  if (!parsed.success) {
    return invalid(parsed.error);
  }
  const { complaintId, requestKey, note } = parsed.data;
  return runCommand(locale, () =>
    apiFetch(`/v1/complaints/${complaintId}/comments`, {
      method: "POST",
      body: { note, idempotencyKey: requestKey },
    }),
  );
}

/** Moves a case on. Closing one needs the answer that was given. */
export async function decideComplaint(
  locale: string,
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  const parsed = z
    .object({
      complaintId: z.uuid(),
      status: z.enum(["INVESTIGATING", "ESCALATED", "RESOLVED", "REJECTED"]),
      resolution: requiredText(4000).optional(),
      reverseCod: z
        .literal("yes")
        .transform(() => true)
        .optional(),
    })
    .refine(
      (value) => value.resolution !== undefined || !["RESOLVED", "REJECTED"].includes(value.status),
      { path: ["resolution"], message: "required" },
    )
    .safeParse(pick(formData, "complaintId", "status", "resolution", "reverseCod"));
  if (!parsed.success) {
    return invalid(parsed.error);
  }
  const { complaintId, ...body } = parsed.data;
  return runCommand(locale, () =>
    apiFetch(`/v1/complaints/${complaintId}/transition`, {
      method: "POST",
      body: { ...body, idempotencyKey: randomUUID() },
    }),
  );
}
