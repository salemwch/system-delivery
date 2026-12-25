"use server";

import { randomUUID } from "node:crypto";

import { z } from "zod";

import { apiFetch } from "./api";
import { pick, pickOrClear } from "./form-data";
import type { FormState } from "./form-state";
import { LOCALES } from "./i18n";
import { invalid, runCommand, runForLogin } from "./run-command";
import type { IssuedLogin } from "./run-command";
import { phoneNumber, requiredText } from "./schemas";

const roles = z.array(z.string()).min(1, "required");
const hubScope = z.array(z.uuid());

/** Makes a login. Its password is generated, and shown once in the answer. */
export async function createUser(
  locale: string,
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  const parsed = z
    .object({
      requestKey: z.uuid(),
      email: z.email("format").max(254),
      fullName: requiredText(200),
      phone: phoneNumber.optional(),
      locale: z.enum(LOCALES),
      roles,
      hubScope,
    })
    .safeParse({
      ...pick(formData, "requestKey", "email", "fullName", "phone", "locale"),
      roles: formData.getAll("roles"),
      hubScope: formData.getAll("hubScope"),
    });
  if (!parsed.success) {
    return invalid(parsed.error);
  }
  const { requestKey, ...body } = parsed.data;
  return runForLogin(locale, () =>
    apiFetch<IssuedLogin>("/v1/users", { method: "POST", idempotencyKey: requestKey, body }),
  );
}

export async function updateUser(
  locale: string,
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  const parsed = z
    .object({
      userId: z.uuid(),
      fullName: requiredText(200),
      phone: z.null().or(phoneNumber),
      locale: z.enum(LOCALES),
      hubScope: hubScope.optional(),
    })
    .safeParse({
      ...pick(formData, "userId", "fullName", "locale"),
      ...pickOrClear(formData, "phone"),
      // Nothing ticked means every hub; the box not being there means nothing to change.
      ...(formData.has("worksAtHubs") ? { hubScope: formData.getAll("hubScope") } : {}),
    });
  if (!parsed.success) {
    return invalid(parsed.error);
  }
  const { userId, ...body } = parsed.data;
  return runCommand(locale, () => apiFetch(`/v1/users/${userId}`, { method: "PATCH", body }));
}

export async function changeRoles(
  locale: string,
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  const parsed = z
    .object({ userId: z.uuid(), roles })
    .safeParse({ ...pick(formData, "userId"), roles: formData.getAll("roles") });
  if (!parsed.success) {
    return invalid(parsed.error);
  }
  const { userId, ...body } = parsed.data;
  return runCommand(locale, () => apiFetch(`/v1/users/${userId}/roles`, { method: "PUT", body }));
}

export async function disableUser(
  locale: string,
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  const parsed = z
    .object({ userId: z.uuid(), reason: requiredText(500) })
    .safeParse(pick(formData, "userId", "reason"));
  if (!parsed.success) {
    return invalid(parsed.error);
  }
  const { userId, reason } = parsed.data;
  return runCommand(locale, () =>
    apiFetch(`/v1/users/${userId}/disable`, { method: "POST", body: { reason } }),
  );
}

const oneUser = z.object({ userId: z.uuid() });

export async function enableUser(
  locale: string,
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  const parsed = oneUser.safeParse(pick(formData, "userId"));
  return parsed.success
    ? runCommand(locale, () =>
        apiFetch(`/v1/users/${parsed.data.userId}/enable`, { method: "POST" }),
      )
    : invalid(parsed.error);
}

export async function resetSecondFactor(
  locale: string,
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  const parsed = oneUser.safeParse(pick(formData, "userId"));
  return parsed.success
    ? runCommand(locale, () =>
        apiFetch(`/v1/auth/mfa/${parsed.data.userId}/reset`, { method: "POST" }),
      )
    : invalid(parsed.error);
}

export async function resetPassword(
  locale: string,
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  const parsed = oneUser.safeParse(pick(formData, "userId"));
  return parsed.success
    ? runForLogin(locale, () =>
        apiFetch<IssuedLogin>(`/v1/users/${parsed.data.userId}/reset-password`, {
          method: "POST",
          idempotencyKey: randomUUID(),
          body: {},
        }),
      )
    : invalid(parsed.error);
}
