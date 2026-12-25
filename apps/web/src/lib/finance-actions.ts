"use server";

import { randomUUID } from "node:crypto";

import { redirect } from "next/navigation";
import { z } from "zod";

import { apiFetch } from "./api";
import { pick } from "./form-data";
import type { FormState } from "./form-state";
import { toLocale } from "./i18n";
import { invalid, runCommand } from "./run-command";
import { amountMinor, day, exponentField, requiredText } from "./schemas";

/**
 * The commands behind the cash screens.
 *
 * None of them checks a permission or recomputes a total: the API is the
 * boundary for both, and what the driver owes comes from its ledger, never from
 * what this form was rendered with.
 */

/** The decimals of the currency the form was rendered in. */
function exponentOf(formData: FormData): number {
  return exponentField.parse(formData.get("exponent"));
}

/** Count a handover and post it. */
export async function confirmRemittance(
  locale: string,
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  const parsed = z
    .object({
      remittanceId: z.uuid(),
      counted: amountMinor(exponentOf(formData)),
      varianceReason: z.string().max(2000).optional(),
    })
    .safeParse(pick(formData, "remittanceId", "counted", "varianceReason"));
  if (!parsed.success) {
    return invalid(parsed.error);
  }
  const { remittanceId, counted, ...rest } = parsed.data;
  return runCommand(locale, () =>
    apiFetch(`/v1/finance/remittances/${remittanceId}/confirm`, {
      method: "POST",
      body: { countedAmountMinor: counted, ...rest },
    }),
  );
}

/** Leave the cash on the driver's account and hand the question to finance. */
export async function disputeRemittance(
  locale: string,
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  const parsed = z
    .object({
      remittanceId: z.uuid(),
      counted: amountMinor(exponentOf(formData)).optional(),
      reason: requiredText(2000),
    })
    .safeParse(pick(formData, "remittanceId", "counted", "reason"));
  if (!parsed.success) {
    return invalid(parsed.error);
  }
  const { remittanceId, counted, reason } = parsed.data;
  return runCommand(locale, () =>
    apiFetch(`/v1/finance/remittances/${remittanceId}/dispute`, {
      method: "POST",
      body: { reason, ...(counted === undefined ? {} : { countedAmountMinor: counted }) },
    }),
  );
}

/** Close a dispute with the amount that was really there. */
export async function resolveRemittance(
  locale: string,
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  const parsed = z
    .object({
      remittanceId: z.uuid(),
      counted: amountMinor(exponentOf(formData)),
      resolution: requiredText(2000),
    })
    .safeParse(pick(formData, "remittanceId", "counted", "resolution"));
  if (!parsed.success) {
    return invalid(parsed.error);
  }
  const { remittanceId, counted, resolution } = parsed.data;
  return runCommand(locale, () =>
    apiFetch(`/v1/finance/remittances/${remittanceId}/resolve`, {
      method: "POST",
      body: { countedAmountMinor: counted, resolution },
    }),
  );
}

/** Record a handover for a driver whose phone cannot. It still has to be counted. */
export async function submitRemittance(
  locale: string,
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  const parsed = z
    .object({
      driverId: z.uuid(),
      hubId: z.uuid("required"),
      declared: amountMinor(exponentOf(formData)),
      currency: z.string().length(3),
      notes: z.string().max(2000).optional(),
      idempotencyKey: z.uuid(),
    })
    .safeParse(
      pick(formData, "driverId", "hubId", "declared", "currency", "notes", "idempotencyKey"),
    );
  if (!parsed.success) {
    return invalid(parsed.error);
  }
  const { declared, ...rest } = parsed.data;
  return runCommand(locale, () =>
    apiFetch("/v1/finance/remittances", {
      method: "POST",
      body: { ...rest, declaredAmountMinor: declared },
    }),
  );
}

/** Write off a difference no parcel explains. */
export async function adjustDriverCash(
  locale: string,
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  const parsed = z
    .object({
      driverId: z.uuid(),
      direction: z.enum(["SHORTAGE", "SURPLUS"]),
      amount: amountMinor(exponentOf(formData)),
      currency: z.string().length(3),
      reason: requiredText(2000),
      idempotencyKey: z.uuid(),
    })
    .safeParse(
      pick(formData, "driverId", "direction", "amount", "currency", "reason", "idempotencyKey"),
    );
  if (!parsed.success) {
    return invalid(parsed.error);
  }
  const { driverId, amount, ...rest } = parsed.data;
  return runCommand(locale, () =>
    apiFetch(`/v1/finance/drivers/${driverId}/cash-adjustments`, {
      method: "POST",
      body: { ...rest, amountMinor: amount },
    }),
  );
}

/** Draft what a merchant is owed for a period, then open it for review. */
export async function draftSettlement(
  locale: string,
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  const parsed = z
    .object({
      merchantId: z.uuid(),
      periodFrom: day,
      periodTo: day,
      currency: z.string().length(3),
      deliveryFees: amountMinor(exponentOf(formData)).optional(),
    })
    .refine((value) => value.periodTo >= value.periodFrom, {
      path: ["periodTo"],
      message: "windowOrder",
    })
    .safeParse(pick(formData, "merchantId", "periodFrom", "periodTo", "currency", "deliveryFees"));
  if (!parsed.success) {
    return invalid(parsed.error);
  }
  const { deliveryFees, ...rest } = parsed.data;
  let draftId = "";
  const result = await runCommand(locale, async () => {
    const draft = await apiFetch<{ readonly id: string }>("/v1/finance/settlements", {
      method: "POST",
      idempotencyKey: randomUUID(),
      body: {
        ...rest,
        ...(deliveryFees === undefined ? {} : { deliveryFeesMinor: deliveryFees }),
      },
    });
    draftId = draft.id;
  });
  if (result.error !== null) {
    return result;
  }
  redirect(`/${toLocale(locale)}/finance/settlements/${encodeURIComponent(draftId)}`);
}

const settlementId = z.object({ settlementId: z.uuid() });

export async function approveSettlement(
  locale: string,
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  return settlementCommand(locale, formData, "approve");
}

export async function cancelSettlement(
  locale: string,
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  return settlementCommand(locale, formData, "cancel");
}

async function settlementCommand(
  locale: string,
  formData: FormData,
  command: "approve" | "cancel",
): Promise<FormState> {
  const parsed = settlementId.safeParse(pick(formData, "settlementId"));
  if (!parsed.success) {
    return invalid(parsed.error);
  }
  return runCommand(locale, () =>
    apiFetch(`/v1/finance/settlements/${parsed.data.settlementId}/${command}`, { method: "POST" }),
  );
}

/** The money has left: this posts it to the ledger and closes the parcels. */
export async function markSettlementPaid(
  locale: string,
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  const parsed = settlementId
    .extend({
      paymentMethod: z.enum(["BANK_TRANSFER", "CHEQUE", "CASH"]),
      paymentReference: z.string().max(200).optional(),
    })
    .safeParse(pick(formData, "settlementId", "paymentMethod", "paymentReference"));
  if (!parsed.success) {
    return invalid(parsed.error);
  }
  const { settlementId: id, ...body } = parsed.data;
  return runCommand(locale, () =>
    apiFetch(`/v1/finance/settlements/${id}/mark-paid`, { method: "POST", body }),
  );
}
