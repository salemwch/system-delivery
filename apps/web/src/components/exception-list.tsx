import Link from "next/link";

import { ActionForm } from "@/components/action-form";
import { Disclosure, StatusBadge } from "@/components/ui";
import { apiErrorMessage } from "@/lib/api-errors";
import { timezone } from "@/lib/config";
import { translate } from "@/lib/copy";
import { resolveException } from "@/lib/dispatch-actions";
import { DISPATCH } from "@/lib/dispatch-copy";
import type { DispatchException } from "@/lib/dispatch-queries";
import { formatDateTime, formatDistance } from "@/lib/format";
import type { Locale } from "@/lib/i18n";
import { labelOf } from "@/lib/labels";

/** What went wrong, where, and the box to say what was done about it. */
export function ExceptionList({
  exceptions,
  locale,
}: {
  exceptions: readonly DispatchException[];
  locale: Locale;
}) {
  const t = translate(DISPATCH, locale);
  return (
    <ul className="divide-y divide-slate-100">
      {exceptions.map((exception) => {
        const cause = causeOf(exception, locale);
        return (
          <li key={exception.id} className="flex flex-wrap items-start justify-between gap-3 py-3">
            <div className="min-w-0 space-y-1">
              <p className="text-sm font-semibold text-slate-900">
                {labelOf("exception", exception.kind, locale)}
              </p>
              {cause === null ? null : <p className="text-sm text-slate-700">{cause}</p>}
              <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-600">
                <Reference
                  code={exception.trackingNumber}
                  href={`/${locale}/shipments/${exception.shipmentId ?? ""}`}
                />
                {exception.shipmentStatus === null ? null : (
                  <StatusBadge kind="shipment" status={exception.shipmentStatus} locale={locale} />
                )}
                <Reference
                  code={exception.routeCode}
                  href={`/${locale}/dispatch/${exception.routeId ?? ""}`}
                />
                <Reference
                  code={exception.manifestCode}
                  href={`/${locale}/custody/${exception.manifestId ?? ""}`}
                />
                {exception.driverName === null ? null : <span>{exception.driverName}</span>}
                <span>{formatDateTime(exception.occurredAt, locale, timezone())}</span>
              </p>
              {exception.resolution === null ? null : (
                <p className="text-sm text-emerald-800">{exception.resolution}</p>
              )}
            </div>
            {exception.resolvedAt === null ? (
              <Disclosure label={t.resolve}>
                <ActionForm
                  action={resolveException}
                  locale={locale}
                  submit={t.resolve}
                  hidden={{ exceptionId: exception.id }}
                  inputs={[
                    {
                      name: "resolution",
                      label: t.resolution,
                      kind: "textarea",
                      required: true,
                      maxLength: 1000,
                    },
                  ]}
                />
              </Disclosure>
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}

function Reference({ code, href }: { code: string | null; href: string }) {
  return code === null ? null : (
    <Link href={href} className="ltr-isolate font-mono text-brand hover:underline">
      {code}
    </Link>
  );
}

/** The part of the story each kind carries, in words. */
function causeOf(exception: DispatchException, locale: Locale): string | null {
  const { detail } = exception;
  switch (exception.kind) {
    case "OFFLINE_ITEM_REFUSED": {
      const action = labelOf("driverAction", String(detail["type"]), locale);
      return `${action}: ${apiErrorMessage(String(detail["code"]), locale)}`;
    }
    case "PARCEL_LEFT_BEHIND":
      return labelOf("leftBehind", String(detail["reason"]), locale);
    case "STOP_SKIPPED":
      return exception.skipReason;
    case "POD_FAR_FROM_ADDRESS":
      return typeof detail["distanceM"] === "number" ? formatDistance(detail["distanceM"]) : null;
    case "MANIFEST_DISCREPANCY":
      return typeof detail["discrepancyCount"] === "number"
        ? `${String(detail["discrepancyCount"])} ${translate(DISPATCH, locale).parcels}`
        : null;
    default:
      return null;
  }
}
