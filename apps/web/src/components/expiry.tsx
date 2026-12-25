import { timezone } from "@/lib/config";
import { inLocale } from "@/lib/copy";
import type { Copy } from "@/lib/copy";
import { dayIn, validityOn } from "@/lib/dates";
import type { Locale } from "@/lib/i18n";

const WARNING = {
  expired: { copy: ["منتهية", "expiré", "expired"], className: "text-red-700" },
  soon: { copy: ["تنتهي قريبًا", "expire bientôt", "expires soon"], className: "text-amber-800" },
} as const satisfies Record<string, { copy: Copy; className: string }>;

/** The day a licence or an insurance runs out, and whether somebody has to act on it. */
export function Expiry({ day, locale }: { day: string | null; locale: Locale }) {
  if (day === null) {
    return "—";
  }
  const validity = validityOn(day, dayIn(timezone()));
  const warning = validity === "valid" ? null : WARNING[validity];
  return (
    <span className={warning === null ? undefined : `font-semibold ${warning.className}`}>
      <span className="ltr-isolate">{day}</span>
      {warning === null ? null : ` (${inLocale(warning.copy, locale)})`}
    </span>
  );
}
