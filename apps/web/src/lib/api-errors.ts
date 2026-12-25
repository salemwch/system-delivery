import { inLocale } from "./copy";
import { ERROR_MESSAGES } from "./error-messages";
import { MESSAGES } from "./i18n";
import type { Locale } from "./i18n";

/**
 * Turns an API error code into something the person reading it can act on.
 *
 * ⚠️ The forms used to render a single "The request failed" for every non-field
 * error. A merchant registration rejected with `MERCHANT_CODE_TAKEN` — a
 * one-word fix the user could have made instantly — was indistinguishable from
 * the database being down. They retried the same code, got the same nothing,
 * and had no way to learn why.
 *
 * The fallback deliberately INCLUDES the raw code. An unmapped error is still
 * diagnosable over the phone, and the missing translation is visible rather
 * than silently swallowed.
 */

/** Errors whose cause belongs beside a specific input, not at the top of the form. */
export const FIELD_FOR_ERROR: Readonly<Record<string, string>> = {
  MERCHANT_CODE_TAKEN: "code",
  USER_EMAIL_TAKEN: "email",
  DRIVER_EMPLOYEE_CODE_TAKEN: "employeeCode",
  DRIVER_PHONE_TAKEN: "phone",
  USER_PHONE_TAKEN: "phone",
  USER_CANNOT_DEMOTE_SELF: "roles",
  VEHICLE_PLATE_TAKEN: "plateNumber",
  HUB_CODE_TAKEN: "code",
  HUB_PARENT_CYCLE: "parentHubId",
  SHIPMENT_EXTERNAL_REF_TAKEN: "externalRef",
  PICKUP_WINDOW_INVALID: "to",
  PICKUP_OUTSIDE_WORKING_HOURS: "from",
  OUTCOME_REASON_REQUIRED: "outcomeReason",
  COMPLAINT_ASSIGNEE_CANNOT_RESOLVE: "assignedToUserId",
  VARIANCE_REASON_REQUIRED: "varianceReason",
  OVER_REMITTANCE_REASON_REQUIRED: "notes",
  ADJUSTMENT_EXCEEDS_DIFFERENCE: "amount",
  SETTLEMENT_FEES_EXCEED_GROSS: "deliveryFees",
};

export function apiErrorMessage(code: string, locale: Locale): string {
  const messages = MESSAGES[locale];
  switch (code) {
    case "MERCHANT_CODE_TAKEN":
      return messages.errorCodeTaken;
    case "USER_EMAIL_TAKEN":
      return messages.errorEmailTaken;
    case "NOT_FOUND":
      return messages.errorNotFound;
    case "FORBIDDEN":
    case "PERMISSION_DENIED":
      return messages.errorForbidden;
    case "validation":
      return messages.errorValidation;
    default: {
      const known = ERROR_MESSAGES[code];
      return known === undefined ? `${messages.requestFailed} (${code})` : inLocale(known, locale);
    }
  }
}

/**
 * The message shown beneath a single input.
 *
 * Handles both sources that land there: the client schema's own keys
 * (`required`, `phone`, `format`) and an API code routed to a field by
 * {@link FIELD_FOR_ERROR}. Without this the box read "MERCHANT_CODE_TAKEN".
 */
export function fieldErrorMessage(value: string | undefined, locale: Locale): string | undefined {
  if (value === undefined) {
    return undefined;
  }
  const messages = MESSAGES[locale];
  switch (value) {
    case "required":
      return messages.errorRequired;
    case "phone":
      return messages.errorPhone;
    case "format":
      return messages.errorFormat;
    case "windowOrder":
    case "periodOrder":
      return messages.errorWindowOrder;
    default:
      // An API code routed here, or the schema's own English for a bad value.
      return /^[A-Z][A-Z_]+$/u.test(value) ? apiErrorMessage(value, locale) : messages.errorFormat;
  }
}
