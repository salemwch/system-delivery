"use server";

import { randomUUID } from "node:crypto";

import { redirect } from "next/navigation";
import { z } from "zod";

import { apiFetch } from "./api";
import { pick } from "./form-data";
import type { FormState } from "./form-state";
import { toLocale } from "./i18n";
import { invalid, runCommand } from "./run-command";
import { requiredText } from "./schemas";

export async function openManifest(
  locale: string,
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  const parsed = z
    .object({
      requestKey: z.uuid(),
      type: z.enum(["LINEHAUL", "DISPATCH", "RETURN", "TRANSFER"]),
      fromHubId: z.uuid().optional(),
      toHubId: z.uuid().optional(),
      fromDriverId: z.uuid().optional(),
      toDriverId: z.uuid().optional(),
      vehicleId: z.uuid().optional(),
    })
    .safeParse(
      pick(
        formData,
        "requestKey",
        "type",
        "fromHubId",
        "toHubId",
        "fromDriverId",
        "toDriverId",
        "vehicleId",
      ),
    );
  if (!parsed.success) {
    return invalid(parsed.error);
  }
  const { requestKey, ...rest } = parsed.data;
  return runCommand(locale, async () => {
    const opened = await apiFetch<{ id: string }>("/v1/manifests", {
      method: "POST",
      body: { ...rest, idempotencyKey: requestKey },
    });
    redirect(`/${toLocale(locale)}/custody/${opened.id}`);
  });
}

/** One scanned label, sent as it is read. */
const label = requiredText(100).transform((value) => value.toUpperCase());

export async function loadParcel(
  locale: string,
  manifestId: string,
  code: string,
): Promise<FormState> {
  return scanned(locale, manifestId, code, "items");
}

export async function receiveParcel(
  locale: string,
  manifestId: string,
  code: string,
): Promise<FormState> {
  return scanned(locale, manifestId, code, "receive");
}

async function scanned(
  locale: string,
  manifestId: string,
  code: string,
  what: "items" | "receive",
): Promise<FormState> {
  const parsed = z.object({ id: z.uuid(), code: label }).safeParse({ id: manifestId, code });
  if (!parsed.success) {
    return invalid(parsed.error);
  }
  const state = await runCommand(locale, () =>
    apiFetch(`/v1/manifests/${parsed.data.id}/${what}`, {
      method: "POST",
      body: { idempotencyKey: randomUUID(), trackingNumber: parsed.data.code },
    }),
  );
  // The manifest is on screen, so what was not found is the parcel.
  return state.error === "NOT_FOUND" ? { ...state, error: "SHIPMENT_NOT_FOUND" } : state;
}

/** A parcel brought in without a manifest. */
export async function bookIn(locale: string, hubId: string, code: string): Promise<FormState> {
  const parsed = z.object({ id: z.uuid(), code: label }).safeParse({ id: hubId, code });
  if (!parsed.success) {
    return invalid(parsed.error);
  }
  let refusal: string | null = null;
  const state = await runCommand(locale, async () => {
    const result = await apiFetch<{ code: string | null }>(`/v1/hubs/${parsed.data.id}/inbound`, {
      method: "POST",
      body: { idempotencyKey: randomUUID(), trackingNumber: parsed.data.code },
    });
    // A refused parcel is an answer here, not an error: the operator goes on scanning.
    refusal = result.code;
  });
  return refusal === null ? state : { error: refusal, fieldErrors: {} };
}

export async function removeParcel(
  locale: string,
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  const parsed = z
    .object({ manifestId: z.uuid(), shipmentId: z.uuid() })
    .safeParse(pick(formData, "manifestId", "shipmentId"));
  if (!parsed.success) {
    return invalid(parsed.error);
  }
  const { manifestId, shipmentId } = parsed.data;
  return runCommand(locale, () =>
    apiFetch(`/v1/manifests/${manifestId}/items/${shipmentId}`, { method: "DELETE" }),
  );
}

export async function sealManifest(
  locale: string,
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  return step(locale, formData, "seal");
}

export async function finishReceipt(
  locale: string,
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  return step(locale, formData, "finalise-receipt");
}

export async function closeManifest(
  locale: string,
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  return step(locale, formData, "reconcile");
}

export async function sendManifest(
  locale: string,
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  const parsed = z
    .object({ vehicleId: z.uuid().optional(), driverId: z.uuid().optional() })
    .safeParse(pick(formData, "vehicleId", "driverId"));
  return parsed.success ? step(locale, formData, "dispatch", parsed.data) : invalid(parsed.error);
}

export async function explainDifference(
  locale: string,
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  const parsed = z
    .object({ trackingNumber: requiredText(100), reason: requiredText(500) })
    .safeParse(pick(formData, "trackingNumber", "reason"));
  return parsed.success
    ? step(locale, formData, "discrepancies/resolve", parsed.data)
    : invalid(parsed.error);
}

async function step(
  locale: string,
  formData: FormData,
  command: string,
  body: Readonly<Record<string, string | undefined>> = {},
): Promise<FormState> {
  const parsed = z.object({ manifestId: z.uuid() }).safeParse(pick(formData, "manifestId"));
  if (!parsed.success) {
    return invalid(parsed.error);
  }
  return runCommand(locale, () =>
    apiFetch(`/v1/manifests/${parsed.data.manifestId}/${command}`, {
      method: "POST",
      body: { ...body, idempotencyKey: randomUUID() },
    }),
  );
}
