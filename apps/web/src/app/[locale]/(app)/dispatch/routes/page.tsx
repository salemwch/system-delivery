import Link from "next/link";

import { RouteProgress } from "@/components/route-progress";
import {
  BackLink,
  DataTable,
  EmptyState,
  NextPage,
  PageHeader,
  StatusBadge,
  Tabs,
} from "@/components/ui";
import { translate } from "@/lib/copy";
import { DISPATCH } from "@/lib/dispatch-copy";
import { fetchRoutes } from "@/lib/dispatch-queries";
import { formatDistance } from "@/lib/format";
import { MESSAGES, toLocale } from "@/lib/i18n";
import { labelOf, optionsOf } from "@/lib/labels";

/** Every route of every day, the newest first. */
export default async function RoutesPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ cursor?: string; status?: string }>;
}) {
  const { locale: raw } = await params;
  const locale = toLocale(raw);
  const messages = MESSAGES[locale];
  const t = translate(DISPATCH, locale);
  const query = await searchParams;
  // OPTIMIZING lasts seconds: nobody looks for it in a list.
  const statuses = optionsOf("route", locale).filter(({ value }) => value !== "OPTIMIZING");
  const status = statuses.find(({ value }) => value === query.status)?.value;
  const base = `/${locale}/dispatch/routes`;
  const result = await fetchRoutes(status === undefined ? {} : { status }, query.cursor);

  return (
    <div className="space-y-4">
      <BackLink href={`/${locale}/dispatch`} label={t.board} />
      <PageHeader title={t.allRoutes} />
      <Tabs
        tabs={[
          { label: t.all, href: base, active: status === undefined },
          ...statuses.map(({ value }) => ({
            label: labelOf("route", value, locale),
            href: `${base}?status=${value}`,
            active: status === value,
          })),
        ]}
      />
      {result.data.length === 0 ? (
        <EmptyState>{messages.noResults}</EmptyState>
      ) : (
        <DataTable headers={[t.route, t.day, messages.status, t.driver, t.stopsTitle, t.distance]}>
          {result.data.map((route) => (
            <tr key={route.id} className="hover:bg-slate-50">
              <td className="px-4 py-3">
                <Link
                  href={`/${locale}/dispatch/${route.id}`}
                  className="ltr-isolate font-mono text-sm text-brand hover:underline"
                >
                  {route.code}
                </Link>
              </td>
              <td className="px-4 py-3 text-sm ltr-isolate tabular-nums">{route.plannedDate}</td>
              <td className="px-4 py-3">
                <StatusBadge kind="route" status={route.status} locale={locale} />
              </td>
              <td className="px-4 py-3 text-sm">{route.driverName ?? "—"}</td>
              <td className="min-w-48 px-4 py-3">
                <RouteProgress progress={route.progress} locale={locale} />
              </td>
              <td className="px-4 py-3 text-sm tabular-nums ltr-isolate">
                {formatDistance(route.actualDistanceM ?? route.plannedDistanceM)}
              </td>
            </tr>
          ))}
        </DataTable>
      )}
      <NextPage cursor={result.cursor} base={base} query={{ status }} locale={locale} />
    </div>
  );
}
