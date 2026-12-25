import { MESSAGES } from "./i18n";
import type { Locale } from "./i18n";

/**
 * Display formatting. Pure, so it is testable without a browser or a server.
 */

/**
 * Formats an integer minor-unit amount using the currency's OWN exponent.
 *
 * ⚠️ The exponent comes from the API, never from an assumption. **TND has three
 * decimal places**: 12500 minor units is 12.500 TND, not 125.00. Hardcoding 2
 * here would misprice every amount on the one page a recipient reads before
 * handing over cash — and it would be wrong in the direction that starts an
 * argument on a doorstep.
 */
export function formatMoney(amountMinor: number, exponent: number, locale: Locale): string {
  const negative = amountMinor < 0;
  const abs = Math.abs(amountMinor);

  if (exponent <= 0) {
    return `${negative ? "-" : ""}${groupDigits(String(abs), locale)}`;
  }

  const divisor = 10 ** exponent;
  const whole = Math.floor(abs / divisor);
  const fraction = String(abs % divisor).padStart(exponent, "0");
  // A comma is the decimal separator in French and Arabic Tunisian usage; a full
  // stop in English. Getting this backwards makes 12,500 look like twelve
  // thousand five hundred.
  const separator = locale === "en" ? "." : ",";
  return `${negative ? "-" : ""}${groupDigits(String(whole), locale)}${separator}${fraction}`;
}

/** Thousands separators, using a narrow no-break space as French typography does. */
function groupDigits(digits: string, locale: Locale): string {
  const separator = locale === "en" ? "," : " ";
  return digits.replace(/\B(?=(\d{3})+(?!\d))/gu, separator);
}

const LOCALE_TAGS: Readonly<Record<Locale, string>> = {
  // Latin digits even in Arabic: a tracking reference and a time are read back
  // to a call centre, and Eastern-Arabic numerals are a transcription error
  // waiting to happen.
  ar: "ar-TN-u-nu-latn",
  fr: "fr-TN",
  en: "en-GB",
};

/**
 * Dates and times in the courier's own zone, on a 24-hour clock.
 *
 * ⚠️ `timeZone` is explicit and always passed. Rendered on the server, the
 * default would be the SERVER's zone — so a UTC container would show a Tunisian
 * recipient times an hour out, which reads as the parcel arriving before it was
 * collected.
 */
function dateTimeFormat(locale: Locale, timeZone: string): Intl.DateTimeFormat {
  return new Intl.DateTimeFormat(LOCALE_TAGS[locale], {
    timeZone,
    hourCycle: "h23",
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function formatDateTime(iso: string, locale: Locale, timeZone: string): string {
  return dateTimeFormat(locale, timeZone).format(new Date(iso));
}

/**
 * When the parcel is promised, or null when it is not.
 *
 * ⚠️ Always with its DAY. The promise is usually days away, and a bare "17:25"
 * keeps somebody at home this afternoon for a parcel that is not collected yet.
 * With only an end it is a deadline, and says so.
 */
export function formatWindow(
  from: string | null,
  to: string | null,
  locale: Locale,
  timeZone: string,
): string | null {
  if (to === null) {
    return null;
  }
  const format = dateTimeFormat(locale, timeZone);
  return from === null
    ? `${MESSAGES[locale].before} ${format.format(new Date(to))}`
    : format.formatRange(new Date(from), new Date(to));
}
