"use server";

import { randomUUID } from "node:crypto";

import { redirect } from "next/navigation";
import { z } from "zod";

import { apiFetch } from "./api";
import { pick } from "./form-data";
import type { FormState } from "./form-state";
import { toLocale } from "./i18n";
import { invalid, runCommand } from "./run-command";
import { amountMinor, exponentField, phoneNumber, requiredText, wholeNumber } from "./schemas";

/** A parcel typed in at the counter, for a merchant already on file. */
export async function createParcel(
  locale: string,
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  const parsed = z
    .object({
      requestKey: z.uuid(),
      currency: z.string().length(3),
      merchantId: z.uuid("required"),
      recipientName: requiredText(200),
      recipientPhone: phoneNumber,
      recipientPhoneAlt: phoneNumber.optional(),
      address: requiredText(500),
      city: z.string().max(200, "format").optional(),
      accessNotes: z.string().max(1000, "format").optional(),
      codAmount: amountMinor(exponentField.parse(formData.get("exponent"))).optional(),
      serviceLevel: z.enum(["STANDARD", "EXPRESS", "SCHEDULED"]).optional(),
      weightGrams: wholeNumber(1_000_000).optional(),
      parcelCount: wholeNumber(100).optional(),
      externalReference: z.string().max(200, "format").optional(),
    })
    .safeParse(
      pick(
        formData,
        "requestKey",
        "currency",
        "merchantId",
        "recipientName",
        "recipientPhone",
        "recipientPhoneAlt",
        "address",
        "city",
        "accessNotes",
        "codAmount",
        "serviceLevel",
        "weightGrams",
        "parcelCount",
        "externalReference",
      ),
    );
  if (!parsed.success) {
    return invalid(parsed.error);
  }

  const { requestKey, address, city, accessNotes, codAmount, ...rest } = parsed.data;
  return runCommand(locale, async () => {
    const created = await apiFetch<{ id: string }>("/v1/shipments", {
      method: "POST",
      body: {
        ...rest,
        // Minted with the page, not here: sent again after a timeout, it finds
        // the parcel the first try created instead of making a second one.
        idempotencyKey: requestKey,
        destination: {
          rawInput: [address, city].filter(Boolean).join(", "),
          line1: address,
          countryCode: "TN",
          ...(city === undefined ? {} : { city }),
          ...(accessNotes === undefined ? {} : { accessNotes }),
        },
        codAmountMinor: codAmount ?? "0",
        source: "MANUAL",
      },
    });
    redirect(`/${toLocale(locale)}/shipments/${created.id}`);
  });
}

/** Gives up on delivering: the parcel goes back to its merchant. */
export async function startReturn(
  locale: string,
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  return withReason(locale, formData, "return");
}

export async function cancelParcel(
  locale: string,
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  return withReason(locale, formData, "cancel");
}

async function withReason(
  locale: string,
  formData: FormData,
  command: "return" | "cancel",
): Promise<FormState> {
  const parsed = z
    .object({ shipmentId: z.uuid(), reason: requiredText(500) })
    .safeParse(pick(formData, "shipmentId", "reason"));
  if (!parsed.success) {
    return invalid(parsed.error);
  }
  const { shipmentId, reason } = parsed.data;
  return runCommand(locale, () =>
    apiFetch(`/v1/shipments/${shipmentId}/${command}`, {
      method: "POST",
      body: { idempotencyKey: randomUUID(), reason },
    }),
  );
}

/** The parcel is physically back with its merchant. */
export async function completeReturn(
  locale: string,
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  const parsed = z
    .object({ shipmentId: z.uuid(), receivedByName: z.string().max(200, "format").optional() })
    .safeParse(pick(formData, "shipmentId", "receivedByName"));
  if (!parsed.success) {
    return invalid(parsed.error);
  }
  const { shipmentId, ...rest } = parsed.data;
  return runCommand(locale, () =>
    apiFetch(`/v1/shipments/${shipmentId}/return/complete`, {
      method: "POST",
      body: { idempotencyKey: randomUUID(), ...rest },
    }),
  );
}
