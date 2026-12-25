"use server";

import { z } from "zod";

import { apiFetch } from "./api";
import { pick, text } from "./form-data";
import type { FormState } from "./form-state";
import { optionsOf } from "./labels";
import { invalid, runCommand } from "./run-command";
import { day, requiredText, wholeNumber } from "./schemas";

const WEEK = [1, 2, 3, 4, 5, 6, 7] as const;
const time = z.string("required").regex(/^\d{2}:\d{2}$/u, "format");

/** The whole week at once, so no day is ever left undefined. */
export async function saveWeek(
  locale: string,
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  const fields: Record<string, z.ZodType<string>> = {};
  for (const weekday of WEEK) {
    fields[`opens${String(weekday)}`] = time;
    fields[`closes${String(weekday)}`] = time;
  }
  const parsed = z
    .object(fields)
    .superRefine((value, ctx) => {
      for (const weekday of WEEK) {
        const closes = `closes${String(weekday)}`;
        if ((value[closes] ?? "") <= (value[`opens${String(weekday)}`] ?? "")) {
          ctx.addIssue({ code: "custom", path: [closes], message: "windowOrder" });
        }
      }
      if (WEEK.every((weekday) => text(formData, `working${String(weekday)}`) === "")) {
        ctx.addIssue({ code: "custom", path: ["working1"], message: "WEEK_WITHOUT_WORK" });
      }
    })
    .safeParse(pick(formData, ...Object.keys(fields)));
  if (!parsed.success) {
    return invalid(parsed.error);
  }
  const days = WEEK.map((weekday) => ({
    dayOfWeek: weekday,
    opensAt: parsed.data[`opens${String(weekday)}`],
    closesAt: parsed.data[`closes${String(weekday)}`],
    isWorking: text(formData, `working${String(weekday)}`) !== "",
  }));
  return runCommand(locale, () =>
    apiFetch("/v1/operating-config/working-hours", { method: "PUT", body: { days } }),
  );
}

export async function addHoliday(
  locale: string,
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  const parsed = z
    .object({ day, label: requiredText(200).optional() })
    .safeParse(pick(formData, "day", "label"));
  if (!parsed.success) {
    return invalid(parsed.error);
  }
  return runCommand(locale, () =>
    apiFetch("/v1/operating-config/holidays", { method: "POST", body: parsed.data }),
  );
}

export async function removeHoliday(
  locale: string,
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  const parsed = z.object({ day }).safeParse(pick(formData, "day"));
  if (!parsed.success) {
    return invalid(parsed.error);
  }
  return runCommand(locale, () =>
    apiFetch(`/v1/operating-config/holidays/${parsed.data.day}`, { method: "DELETE" }),
  );
}

/** Adds a reason or changes one: the code says which. */
export async function saveFailureReason(
  locale: string,
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  const label = requiredText(200).optional();
  const parsed = z
    .object({
      // Typed as "Immeuble gardé", kept as IMMEUBLE_GARDE.
      code: requiredText(49)
        .transform((value) =>
          value
            .normalize("NFD")
            .replace(/\p{M}/gu, "")
            .toUpperCase()
            .replace(/[^A-Z0-9]+/gu, "_")
            .replace(/^_+|_+$/gu, ""),
        )
        .refine((value) => /^[A-Z][A-Z0-9_]+$/u.test(value), "format"),
      ar: label,
      fr: label,
      en: label,
      after: z.enum(["RETRY", "RETURN"], "required"),
      fault: z.enum(["RECIPIENT", "COURIER", "MERCHANT", "EXTERNAL"], "required"),
      displayOrder: wholeNumber(1000),
      offered: z.enum(["YES", "NO"]),
    })
    .refine((value) => [value.ar, value.fr, value.en].some((text) => text !== undefined), {
      path: ["fr"],
      message: "required",
    })
    .safeParse(
      pick(formData, "code", "ar", "fr", "en", "after", "fault", "displayOrder", "offered"),
    );
  if (!parsed.success) {
    return invalid(parsed.error);
  }
  const { code, ar, fr, en, after, offered, ...rest } = parsed.data;
  return runCommand(locale, () =>
    apiFetch(`/v1/operating-config/failure-reasons/${code}`, {
      method: "PUT",
      body: {
        ...rest,
        labels: { ar, fr, en },
        allowsReattempt: after === "RETRY",
        active: offered === "YES",
      },
    }),
  );
}

export async function savePromise(
  locale: string,
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  const parsed = z
    .object({
      serviceLevel: z.enum(["STANDARD", "EXPRESS", "SCHEDULED"]),
      deliveryHours: wholeNumber(8760).refine((hours) => hours >= 1, "format"),
      reattemptDelayHours: wholeNumber(720),
      maxAttempts: wholeNumber(10).refine((tries) => tries >= 1, "format"),
    })
    .safeParse(
      pick(formData, "serviceLevel", "deliveryHours", "reattemptDelayHours", "maxAttempts"),
    );
  if (!parsed.success) {
    return invalid(parsed.error);
  }
  const { serviceLevel, ...body } = parsed.data;
  return runCommand(locale, () =>
    apiFetch(`/v1/operating-config/sla-templates/${serviceLevel}`, { method: "PUT", body }),
  );
}

/** One figure per kind of complaint. Each is its own setting, so a repeat is harmless. */
export async function saveComplaintDeadlines(
  locale: string,
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  const types = optionsOf("complaintType", "en").map((option) => option.value);
  const hours = wholeNumber(8760).refine((value) => value >= 1, "format");
  const parsed = z
    .object(Object.fromEntries(types.map((type) => [type, hours])))
    .safeParse(pick(formData, ...types));
  if (!parsed.success) {
    return invalid(parsed.error);
  }
  return runCommand(locale, () =>
    Promise.all(
      Object.entries(parsed.data).map(([type, dueHours]) =>
        apiFetch("/v1/complaints/sla-policies", { method: "PUT", body: { type, dueHours } }),
      ),
    ),
  );
}
