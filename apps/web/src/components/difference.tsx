import { Money } from "@/components/ui";
import type { Locale } from "@/lib/i18n";
import { labelOf } from "@/lib/labels";

/**
 * A cash difference in words, not as a signed number.
 *
 * "-5,000" leaves the reader to work out who is short. Colour repeats the word
 * for a glance down a column; it is never the only signal.
 */
export function Difference({
  minor,
  direction,
  currency,
  exponent,
  locale,
  none,
}: {
  minor: string;
  /** Null when there is no difference. */
  direction: "SHORTAGE" | "SURPLUS" | null;
  currency: string;
  exponent: number;
  locale: Locale;
  /** What to show when the count matched. */
  none: string;
}) {
  if (direction === null) {
    return <span className="text-slate-500">{none}</span>;
  }
  const value = BigInt(minor);
  return (
    <span className={direction === "SHORTAGE" ? "text-red-700" : "text-amber-800"}>
      {labelOf("variance", direction, locale)}{" "}
      <Money
        minor={value < 0n ? -value : value}
        currency={currency}
        exponent={exponent}
        locale={locale}
      />
    </span>
  );
}

/** A remittance's own difference: counted less than expected is a shortage. */
export function varianceDirection(minor: string): "SHORTAGE" | "SURPLUS" | null {
  const value = BigInt(minor);
  return value === 0n ? null : value < 0n ? "SHORTAGE" : "SURPLUS";
}

/** What a driver still carries from earlier counts: owing more than their parcels is a shortage. */
export function carriedDirection(minor: string): "SHORTAGE" | "SURPLUS" | null {
  const value = BigInt(minor);
  return value === 0n ? null : value > 0n ? "SHORTAGE" : "SURPLUS";
}
