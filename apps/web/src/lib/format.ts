import type { Locale } from "./i18n";

/**
 * Renders minor units with the currency's OWN exponent.
 *
 * Accepts `bigint` as well as `number` because some endpoints return COD totals
 * as decimal STRINGS — sums that can exceed `Number.MAX_SAFE_INTEGER` in a
 * three-decimal currency and would silently round if parsed as floats. The
 * arithmetic below is integer division on BigInt, so it is exact either way.
 *
 * ⚠️ `exponent` is always supplied by the API. TND has THREE decimals; a
 * hardcoded ÷100 misprices every Tunisian amount by a factor of ten.
 */
export function formatMoney(
  amountMinor: number | bigint,
  exponent: number,
  locale: Locale,
): string {
  const value = typeof amountMinor === "bigint" ? amountMinor : BigInt(Math.trunc(amountMinor));
  const negative = value < 0n;
  const abs = negative ? -value : value;
  const sign = negative ? "-" : "";

  if (exponent <= 0) {
    return `${sign}${groupDigits(abs.toString(), locale)}`;
  }

  const divisor = 10n ** BigInt(exponent);
  const whole = abs / divisor;
  const fraction = (abs % divisor).toString().padStart(exponent, "0");
  const separator = locale === "en" ? "." : ",";
  return `${sign}${groupDigits(whole.toString(), locale)}${separator}${fraction}`;
}

function groupDigits(digits: string, locale: Locale): string {
  const separator = locale === "en" ? "," : " ";
  return digits.replace(/\B(?=(\d{3})+(?!\d))/gu, separator);
}

const LOCALE_TAGS: Readonly<Record<Locale, string>> = {
  ar: "ar-TN-u-nu-latn",
  fr: "fr-TN",
  en: "en-GB",
};

export function formatDateTime(iso: string, locale: Locale, timeZone: string): string {
  return new Intl.DateTimeFormat(LOCALE_TAGS[locale], {
    timeZone,
    hourCycle: "h23",
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(iso));
}

/** A calendar day, `YYYY-MM-DD`: the same day wherever it is read. */
export function formatDay(day: string, locale: Locale): string {
  return new Intl.DateTimeFormat(LOCALE_TAGS[locale], {
    timeZone: "UTC",
    weekday: "short",
    day: "numeric",
    month: "long",
    year: "numeric",
  }).format(new Date(`${day}T00:00:00Z`));
}

/** 1 = Monday … 7 = Sunday, as ISO 8601 numbers them. */
export function weekdayName(isoDay: number, locale: Locale): string {
  // 1 January 2024 was a Monday.
  return new Intl.DateTimeFormat(LOCALE_TAGS[locale], {
    timeZone: "UTC",
    weekday: "long",
  }).format(new Date(Date.UTC(2024, 0, isoDay)));
}

export function formatRate(rate: number, locale: Locale, fractionDigits = 0): string {
  return new Intl.NumberFormat(LOCALE_TAGS[locale], {
    style: "percent",
    minimumFractionDigits: fractionDigits,
    maximumFractionDigits: fractionDigits,
  }).format(rate);
}

/**
 * Metres to kilometres, or an em dash.
 *
 * The API stores distances in METRES (docs: distances in metres, durations in
 * seconds) and leaves them null until a route is optimised — a route built by
 * hand has no distance, which is not the same as zero.
 */
export function formatDistance(metres: number | null): string {
  if (metres === null || metres <= 0) {
    return "—";
  }
  return `${(metres / 1000).toFixed(1)} km`;
}

/** Grams as kilograms: `4.2 kg`. */
export function formatWeight(grams: number): string {
  return `${(grams / 1000).toFixed(1)} kg`;
}

/** Seconds as `6 h 04`, or `25 min` under an hour. An em dash when unknown. */
export function formatDuration(seconds: number | null): string {
  if (seconds === null) {
    return "—";
  }
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) {
    return `${String(minutes)} min`;
  }
  return `${String(Math.floor(minutes / 60))} h ${String(minutes % 60).padStart(2, "0")}`;
}

/** The hour and minute of an instant, on the courier's clock. */
export function formatTime(iso: string, timeZone: string): string {
  return new Intl.DateTimeFormat("en-GB", {
    timeZone,
    hourCycle: "h23",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(iso));
}

/** Street and city on one line. A city already typed in the street is not repeated. */
export function formatPlace(street: string | null, city: string | null): string {
  if (street === null || street === "") {
    return city ?? "—";
  }
  return city === null || street.toLowerCase().includes(city.toLowerCase())
    ? street
    : `${street}, ${city}`;
}
