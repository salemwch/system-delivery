import { z } from "zod";

import { toMinorUnits } from "./minor-units";
import { toE164 } from "./phone";

/** Input shapes several forms share. A message here is a key `fieldErrorMessage` translates. */

export const requiredText = (max: number) =>
  z.string("required").trim().min(1, "required").max(max);

/** A decimal as typed. A comma is what a French or Arabic keyboard produces. */
export const decimalAmount = z
  .string("required")
  .trim()
  .min(1, "required")
  .regex(/^\d{1,12}([.,]\d{1,6})?$/u, "format");

/**
 * An amount typed in a currency with this many decimals, as minor units.
 *
 * More decimals than the currency has is a mistyped amount, not something to
 * round: 12.3456 TND is refused rather than booked as 12.345.
 */
export const amountMinor = (exponent: number) =>
  decimalAmount
    .refine((value) => (value.split(/[.,]/u)[1] ?? "").length <= exponent, "format")
    .transform((value) => toMinorUnits(value, exponent));

/** A count or a weight. Every way of getting it wrong is the same mistake to the person typing. */
export const wholeNumber = (max: number) =>
  z.coerce.number({ error: "format" }).int("format").min(0, "format").max(max, "format");

/** The decimals the form was rendered with, carried beside the amount. */
export const exponentField = z.coerce.number().int().min(0).max(6);

/** Typed as people write it, sent as E.164: `24201314` becomes `+21624201314`. */
export const phoneNumber = z
  .string("required")
  .trim()
  .transform(toE164)
  .refine((value): value is string => value !== null, "phone");

export const day = z.iso.date("required");
