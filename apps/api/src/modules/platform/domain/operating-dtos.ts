import { z } from "zod";

import { parseTimeToMinutes } from "./working-calendar.js";

/**
 * Validated input for the courier's operating settings (docs/01 §4.1 #1.8).
 *
 * The rule these share: a setting that would stop the system working is refused
 * here, where the person can still see the form, not discovered by the first
 * parcel created afterwards.
 */

export const FAILURE_FAULTS = ["RECIPIENT", "COURIER", "MERCHANT", "EXTERNAL"] as const;

/** Exactly `shipments_service_level_chk`. */
export const SERVICE_LEVELS = ["STANDARD", "EXPRESS", "SCHEDULED"] as const;

/** Stable: it is written on every failed attempt, so it can never be renamed. */
export const failureCodeSchema = z
  .string()
  .regex(/^[A-Z][A-Z0-9_]{1,48}$/u, "must be SCREAMING_SNAKE_CASE");

const label = z.string().trim().min(1).max(200).optional();

export const failureReasonSchema = z.strictObject({
  /**
   * Any SUBSET of the supported locales: a tenant that operates only in French
   * and Arabic should not have to invent an English label.
   *
   * Not `z.record(z.enum([...]), …)`: with an enum key Zod treats the key set as
   * exhaustive and demands every locale, which would reject exactly that case.
   * At least one is required, because a reason with no labels renders as a blank
   * row in the driver's picker.
   */
  labels: z
    .strictObject({ ar: label, fr: label, en: label })
    .refine((value) => Object.values(value).some((text) => text !== undefined), {
      message: "at least one locale label is required",
    }),
  allowsReattempt: z.boolean(),
  fault: z.enum(FAILURE_FAULTS),
  displayOrder: z.number().int().min(0).max(1000),
  /** False retires it: hidden from drivers, kept for the attempts that used it. */
  active: z.boolean(),
});

const timeOfDay = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/u, "must be HH:MM");

export const workingHoursSchema = z.strictObject({
  days: z
    .array(
      z
        .strictObject({
          /** ISO-8601: 1 = Monday … 7 = Sunday. */
          dayOfWeek: z.number().int().min(1).max(7),
          opensAt: timeOfDay,
          closesAt: timeOfDay,
          isWorking: z.boolean(),
        })
        .refine((day) => parseTimeToMinutes(day.closesAt) > parseTimeToMinutes(day.opensAt), {
          path: ["closesAt"],
          message: "must be after the opening time",
        }),
    )
    .length(7, "all seven days must be supplied: a partial week is ambiguous")
    .refine((days) => new Set(days.map((day) => day.dayOfWeek)).size === 7, {
      message: "each day of the week must appear once",
    })
    // A promised date is counted in working hours. With no working day there is
    // no such date, and every parcel created afterwards would fail.
    .refine((days) => days.some((day) => day.isWorking), {
      message: "at least one day must be a working day",
    }),
});

export const holidayDaySchema = z.iso.date("must be YYYY-MM-DD");

export const holidaySchema = z.strictObject({
  day: holidayDaySchema,
  label: z.string().trim().max(200).optional(),
});

export const serviceLevelSchema = z.enum(SERVICE_LEVELS);

export const slaTemplateSchema = z.strictObject({
  deliveryHours: z.number().int().min(1).max(8760),
  reattemptDelayHours: z.number().int().min(0).max(720),
  maxAttempts: z.number().int().min(1).max(10),
});
