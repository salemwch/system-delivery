"use server";

import { randomUUID } from "node:crypto";

import { redirect } from "next/navigation";
import { z } from "zod";

import { apiFetch } from "./api";
import { timezone } from "./config";
import { pick } from "./form-data";
import type { FormState } from "./form-state";
import { toLocale } from "./i18n";
import { invalid, runCommand } from "./run-command";
import { sendScan } from "./scan-command";
import { phoneNumber, requiredText } from "./schemas";
import { zonedToUtcIso } from "./zoned-time";

/**
 * Asks the courier to come and collect.
 *
 * The window arrives as two wall-clock times with no zone. They are read in the
 * TENANT's timezone, not the server's: a container running UTC would otherwise
 * book every pickup an hour out. See `lib/zoned-time.ts`.
 */
export async function requestPickup(
  locale: string,
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  const parsed = z
    .object({
      requestKey: z.uuid(),
      merchantId: z.uuid(),
      pickupAddressId: z.uuid(),
      contactName: requiredText(200),
      contactPhone: phoneNumber,
      from: z.string("required"),
      to: z.string("required"),
      notes: requiredText(2000).optional(),
    })
    .safeParse(
      pick(
        formData,
        "requestKey",
        "merchantId",
        "pickupAddressId",
        "contactName",
        "contactPhone",
        "from",
        "to",
        "notes",
      ),
    );
  if (!parsed.success) {
    return invalid(parsed.error);
  }
  const { requestKey, from, to, ...body } = parsed.data;
  const zone = timezone();
  const requestedWindowFrom = zonedToUtcIso(from, zone);
  const requestedWindowTo = zonedToUtcIso(to, zone);
  if (requestedWindowFrom === null || requestedWindowTo === null) {
    return { error: "validation", fieldErrors: { from: "format", to: "format" } };
  }
  return runCommand(locale, async () => {
    const created = await apiFetch<{ id: string }>("/v1/pickups", {
      method: "POST",
      body: { ...body, requestedWindowFrom, requestedWindowTo, idempotencyKey: requestKey },
    });
    redirect(`/${toLocale(locale)}/pickups/${created.id}?created=1`);
  });
}

/**
 * The moves that need nothing but the pickup. Three decisions, kept apart:
 * accepting says the courier will go, claiming says the person clicking will, and
 * completing says the parcels arrived.
 *
 * A claim names nobody: the API reads who is asking from the token, which is why a
 * commercial may hold it while sending the fleet stays with dispatch.
 */
export async function movePickup(
  locale: string,
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  const parsed = z
    .object({ pickupId: z.uuid(), to: z.enum(["accept", "claim", "complete"]) })
    .safeParse(pick(formData, "pickupId", "to"));
  if (!parsed.success) {
    return invalid(parsed.error);
  }
  return send(locale, parsed.data.pickupId, parsed.data.to, {});
}

export async function assignPickup(
  locale: string,
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  const parsed = z
    .object({ pickupId: z.uuid(), driverId: z.uuid("required") })
    .safeParse(pick(formData, "pickupId", "driverId"));
  if (!parsed.success) {
    return invalid(parsed.error);
  }
  return send(locale, parsed.data.pickupId, "assign", { driverId: parsed.data.driverId });
}

/** One parcel handed over by the merchant. */
export async function scanPickupParcel(
  locale: string,
  pickupId: string,
  code: string,
): Promise<FormState> {
  return sendScan(locale, pickupId, code, (id) => `/v1/pickups/${id}/scan`);
}

export async function collectPickup(
  locale: string,
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  const parsed = z
    .object({
      pickupId: z.uuid(),
      outcomeReason: requiredText(50).optional(),
      notes: requiredText(2000).optional(),
    })
    .safeParse(pick(formData, "pickupId", "outcomeReason", "notes"));
  if (!parsed.success) {
    return invalid(parsed.error);
  }
  const { pickupId, ...body } = parsed.data;
  return send(locale, pickupId, "collect", body);
}

export async function cancelPickup(
  locale: string,
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  const parsed = z
    .object({ pickupId: z.uuid(), reason: requiredText(500) })
    .safeParse(pick(formData, "pickupId", "reason"));
  if (!parsed.success) {
    return invalid(parsed.error);
  }
  return send(locale, parsed.data.pickupId, "cancel", { reason: parsed.data.reason });
}

function send(
  locale: string,
  pickupId: string,
  what: string,
  body: Readonly<Record<string, string | undefined>>,
): Promise<FormState> {
  return runCommand(locale, () =>
    apiFetch(`/v1/pickups/${pickupId}/${what}`, {
      method: "POST",
      body: { ...body, idempotencyKey: randomUUID() },
    }),
  );
}
