import { translate } from "@/lib/copy";
import { DISPATCH } from "@/lib/dispatch-copy";
import type { RouteSummary } from "@/lib/dispatch-queries";
import type { Locale } from "@/lib/i18n";

/** How far along a route is: delivered, failed and skipped stops, then what is left. */
export function RouteProgress({
  progress,
  locale,
}: {
  progress: RouteSummary["progress"];
  locale: Locale;
}) {
  const t = translate(DISPATCH, locale);
  const { total, completed, failed, skipped } = progress;
  const done = completed + failed + skipped;
  const parts = [
    { count: completed, className: "bg-emerald-600", label: t.delivered },
    { count: failed, className: "bg-red-600", label: t.failed },
    { count: skipped, className: "bg-amber-500", label: t.skipped },
  ].filter((part) => part.count > 0);
  const text = [
    `${String(done)} / ${String(total)} ${t.stops}`,
    ...parts.map((part) => `${String(part.count)} ${part.label}`),
  ].join(", ");
  return (
    <div>
      <div
        role="img"
        aria-label={text}
        className="flex h-2 w-full overflow-hidden rounded-full bg-slate-200"
      >
        {parts.map((part) => (
          <span
            key={part.label}
            className={part.className}
            style={{ inlineSize: `${String((part.count / total) * 100)}%` }}
          />
        ))}
      </div>
      <p aria-hidden="true" className="mt-1 text-xs text-slate-600">
        {text}
      </p>
    </div>
  );
}

/** Behind plan or not. Nothing for a route with no plan to be behind. */
export function RouteDelay({ minutes, locale }: { minutes: number | null; locale: Locale }) {
  if (minutes === null) {
    return null;
  }
  const t = translate(DISPATCH, locale);
  return minutes <= 0 ? (
    <span className="text-xs font-medium text-emerald-700">{t.onTime}</span>
  ) : (
    <span className={`text-xs font-semibold ${minutes >= 30 ? "text-red-700" : "text-amber-800"}`}>
      {t.late}{" "}
      <span className="ltr-isolate">
        {minutes} {t.minutesShort}
      </span>
    </span>
  );
}
