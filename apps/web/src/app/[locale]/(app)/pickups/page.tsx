import Link from "next/link";
import { notFound } from "next/navigation";

import {
  DataTable,
  EmptyState,
  FilterSelect,
  LINK_BUTTON_CLASS,
  NextPage,
  PageHeader,
  StatusBadge,
} from "@/components/ui";
import { timezone } from "@/lib/config";
import { translate } from "@/lib/copy";
import { filled } from "@/lib/form-data";
import { formatDateTime } from "@/lib/format";
import { MESSAGES, toLocale } from "@/lib/i18n";
import { optionsOf } from "@/lib/labels";
import { P } from "@/lib/permissions";
import { PICKUPS } from "@/lib/pickup-copy";
import { fetchPickups } from "@/lib/pickup-queries";
import { hasPermission, requireSession } from "@/lib/session";

/**
 * Collections, newest first.
 *
 * A COMMERCIAL sees only their own portfolio's: the database narrows them
 * (invariant I25), so this page carries no portfolio filter of its own.
 */
export default async function PickupsPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ cursor?: string; status?: string }>;
}) {
  const { locale: raw } = await params;
  const locale = toLocale(raw);
  const t = translate(PICKUPS, locale);
  const messages = MESSAGES[locale];
  const tz = timezone();
  const session = await requireSession(locale);
  if (!hasPermission(session, P.PICKUP_READ)) {
    notFound();
  }
  const query = await searchParams;
  const base = `/${locale}/pickups`;
  const filters = filled("status", query.status);
  const pickups = await fetchPickups(query.cursor, filters);

  return (
    <div className="space-y-4">
      <PageHeader title={messages.pickups} />

      <form className="flex max-w-md items-end gap-3">
        <FilterSelect
          name="status"
          label={messages.status}
          all={t.allStatuses}
          value={query.status}
          options={optionsOf("pickup", locale)}
        />
        <button type="submit" className={LINK_BUTTON_CLASS}>
          {t.show}
        </button>
      </form>

      {pickups.data.length === 0 ? (
        <EmptyState>{t.empty}</EmptyState>
      ) : (
        <DataTable
          headers={[
            t.code,
            messages.status,
            t.merchant,
            t.window,
            t.collector,
            t.parcels,
            t.contact,
          ]}
        >
          {pickups.data.map((pickup) => (
            <tr key={pickup.id} className="hover:bg-slate-50">
              <td className="px-4 py-3">
                <Link
                  href={`${base}/${pickup.id}`}
                  className="ltr-isolate font-mono text-sm text-brand hover:underline"
                >
                  {pickup.code}
                </Link>
              </td>
              <td className="px-4 py-3">
                <StatusBadge kind="pickup" status={pickup.status} locale={locale} />
              </td>
              <td className="px-4 py-3 text-sm">
                <bdi>{pickup.merchantName ?? "—"}</bdi>
              </td>
              <td className="px-4 py-3 text-sm text-slate-600">
                {formatDateTime(pickup.requestedWindowFrom, locale, tz)}
              </td>
              <td className="px-4 py-3 text-sm">
                {pickup.assignedDriverId === session.userId ? (
                  <span className="font-medium text-emerald-700">{t.you}</span>
                ) : (
                  <bdi>{pickup.collectorName ?? "—"}</bdi>
                )}
              </td>
              <td className="px-4 py-3 text-sm tabular-nums">
                {pickup.actualParcelCount ?? pickup.estimatedParcelCount}
              </td>
              <td className="px-4 py-3 text-sm">
                <bdi>{pickup.contactName}</bdi>{" "}
                <span className="ltr-isolate text-slate-500">{pickup.contactPhone}</span>
              </td>
            </tr>
          ))}
        </DataTable>
      )}

      <NextPage cursor={pickups.cursor} base={base} query={filters} locale={locale} />
    </div>
  );
}
