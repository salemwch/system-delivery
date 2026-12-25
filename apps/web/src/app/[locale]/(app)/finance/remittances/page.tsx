import Link from "next/link";
import { notFound } from "next/navigation";

import { Difference } from "@/components/difference";
import {
  BackLink,
  DataTable,
  EmptyState,
  LINK_BUTTON_CLASS,
  Money,
  NextPage,
  PageHeader,
  StatusBadge,
  Tabs,
} from "@/components/ui";
import { timezone } from "@/lib/config";
import { translate } from "@/lib/copy";
import { FINANCE } from "@/lib/finance-copy";
import { fetchRemittances } from "@/lib/finance-queries";
import { formatDateTime } from "@/lib/format";
import { MESSAGES, toLocale } from "@/lib/i18n";
import { labelOf } from "@/lib/labels";
import { P } from "@/lib/permissions";
import { hasPermission, requireSession } from "@/lib/session";

/** `OPEN` is the counter's queue: everything not posted to the ledger yet. */
const TABS = ["OPEN", "CONFIRMED", "RESOLVED"] as const;

/** The cash counter: what drivers brought back, what they say it is, and what was counted. */
export default async function RemittancesPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ cursor?: string; status?: string }>;
}) {
  const { locale: raw } = await params;
  const locale = toLocale(raw);
  const messages = MESSAGES[locale];
  const t = translate(FINANCE, locale);
  const query = await searchParams;

  const session = await requireSession(locale);
  if (!hasPermission(session, P.COD_REMIT_RECEIVE)) {
    notFound();
  }

  const status = TABS.find((tab) => tab === query.status) ?? "OPEN";
  const base = `/${locale}/finance/remittances`;
  const result = await fetchRemittances(query.cursor, { status });

  return (
    <div className="space-y-4">
      <BackLink href={`/${locale}/finance`} label={messages.finance} />
      <PageHeader title={t.handovers} />

      <Tabs
        tabs={TABS.map((tab) => ({
          label: tab === "OPEN" ? t.open : labelOf("remittance", tab, locale),
          href: tab === "OPEN" ? base : `${base}?status=${tab}`,
          active: tab === status,
        }))}
      />

      {result.data.length === 0 ? (
        <EmptyState>{t.noHandovers}</EmptyState>
      ) : (
        <DataTable
          headers={[
            messages.reference,
            t.driver,
            t.expected,
            t.declared,
            t.counted,
            t.difference,
            messages.status,
            "",
          ]}
        >
          {result.data.map((row) => {
            const money = (minor: string) => (
              <Money
                minor={minor}
                currency={row.currency}
                exponent={row.currencyExponent}
                locale={locale}
              />
            );
            return (
              <tr key={row.id} className="align-top hover:bg-slate-50">
                <td className="px-4 py-3 text-sm">
                  <span className="ltr-isolate font-mono">{row.code}</span>
                  <span className="mt-1 block text-xs text-slate-500">
                    {row.hubName ?? "—"}
                    {row.submittedAt === null
                      ? null
                      : ` · ${formatDateTime(row.submittedAt, locale, timezone())}`}
                  </span>
                </td>
                <td className="px-4 py-3 text-sm">
                  <span className="font-medium">{row.driverName ?? row.driverCode ?? "—"}</span>
                  {row.recentVariances.count === 0 ? null : (
                    // A pattern of small shortages only shows beside the name.
                    <span className="mt-1 block text-xs text-amber-800">
                      {t.last30Days}: {row.recentVariances.count} {t.countsWithDifference}
                    </span>
                  )}
                </td>
                <td className="px-4 py-3 text-sm">
                  {money(row.expectedAmountMinor)}
                  <span className="mt-1 block text-xs text-slate-500">
                    {row.shipmentCount} {t.parcels}
                  </span>
                </td>
                <td className="px-4 py-3 text-sm">{money(row.declaredAmountMinor)}</td>
                <td className="px-4 py-3 text-sm font-semibold">
                  {row.countedAmountMinor === null ? "—" : money(row.countedAmountMinor)}
                </td>
                <td className="px-4 py-3 text-sm">
                  {row.countedAmountMinor === null ? (
                    "—"
                  ) : (
                    <Difference
                      minor={row.varianceMinor}
                      direction={row.varianceDirection}
                      currency={row.currency}
                      exponent={row.currencyExponent}
                      locale={locale}
                      none={t.noDifference}
                    />
                  )}
                </td>
                <td className="px-4 py-3">
                  <StatusBadge kind="remittance" status={row.status} locale={locale} />
                </td>
                <td className="px-4 py-3 text-end">
                  <Link
                    href={`${base}/${row.id}`}
                    className={
                      row.status === "SUBMITTED"
                        ? LINK_BUTTON_CLASS
                        : "text-sm font-medium text-brand hover:underline"
                    }
                  >
                    {row.status === "SUBMITTED" ? t.count : t.see}
                  </Link>
                </td>
              </tr>
            );
          })}
        </DataTable>
      )}

      <NextPage cursor={result.cursor} base={base} query={{ status }} locale={locale} />
    </div>
  );
}
