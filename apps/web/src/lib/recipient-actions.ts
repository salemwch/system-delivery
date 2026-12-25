"use server";

import { z } from "zod";

import { apiFetch } from "./api";
import { pick, pickOrClear } from "./form-data";
import type { FormState } from "./form-state";
import { LOCALES } from "./i18n";
import { invalid, runCommand } from "./run-command";
import { phoneNumber, requiredText } from "./schemas";

const recipientId = z.uuid();

export async function updateRecipient(
  locale: string,
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  const parsed = z
    .object({
      recipientId,
      fullName: requiredText(200),
      phoneAlt: phoneNumber.nullable(),
      preferredLanguage: z.enum(LOCALES).nullable(),
      notes: z.string().max(1000).nullable(),
    })
    .safeParse({
      ...pick(formData, "recipientId", "fullName"),
      ...pickOrClear(formData, "phoneAlt", "preferredLanguage", "notes"),
    });
  if (!parsed.success) {
    return invalid(parsed.error);
  }
  const { recipientId: id, ...body } = parsed.data;
  return runCommand(locale, () => apiFetch(`/v1/recipients/${id}`, { method: "PATCH", body }));
}

export async function blockRecipient(
  locale: string,
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  const parsed = z
    .object({ recipientId, reason: requiredText(500) })
    .safeParse(pick(formData, "recipientId", "reason"));
  if (!parsed.success) {
    return invalid(parsed.error);
  }
  const { recipientId: id, reason } = parsed.data;
  return runCommand(locale, () =>
    apiFetch(`/v1/recipients/${id}/block`, { method: "POST", body: { reason } }),
  );
}

export async function unblockRecipient(
  locale: string,
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  const parsed = z.object({ recipientId }).safeParse(pick(formData, "recipientId"));
  if (!parsed.success) {
    return invalid(parsed.error);
  }
  return runCommand(locale, () =>
    apiFetch(`/v1/recipients/${parsed.data.recipientId}/unblock`, { method: "POST" }),
  );
}
