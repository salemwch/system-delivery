import Link from "next/link";
import { notFound } from "next/navigation";

import { Difference, carriedDirection } from "@/components/difference";
import { BackLink, DataTable, EmptyState, Money, PageHeader, StatCard } from "@/components/ui";
import { timezone } from "@/lib/config";
import { translate } from "@/lib/copy";
import { FINANCE } from "@/lib/finance-copy";
import { fetchCashInField } from "@/lib/finance-queries";
import { formatDateTime } from "@/lib/format";
import { MESSAGES, toLocale } from "@/lib/i18n";
import { P } from "@/lib/permissions";
import { hasPermission, requireSession } from "@/lib/session";

/** Who is holding the courier's cash right now, the late ones first. */
export default async function CashInFieldPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale: raw } = await params;
  const locale = toLocale(raw);
  const messages = MESSAGES[locale];
  const t = translate(FINANCE, locale);

  const session = await requireSession(locale);
  if (!hasPermission(session, P.LEDGER_READ)) {
    notFound();
  }
  const canOpenDriver = hasPermission(session, P.COD_REMIT_RECEIVE);

  const cash = await fetchCashInField();
  const { currency, currencyExponent: exponent } = cash.total;
  const drivers = [...cash.byDriver].sort((a, b) => Number(b.overdue) - Number(a.overdue));

  return (
    <div className="space-y-4">
      <BackLink href={`/${locale}/finance`} label={messages.finance} />
      <PageHeader title={t.cashInField} />

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard
          label={t.cashInField}
          value={
            <Money
              minor={cash.total.amountMinor}
              currency={currency}
              exponent={exponent}
              locale={locale}
            />
          }
          tone="money"
        />
      </div>

      {drivers.length === 0 ? (
        <EmptyState>{t.nobodyHolds}</EmptyState>
      ) : (
        <DataTable headers={[t.driver, t.holding, t.waitingCount, t.carried, t.oldestCollection]}>
          {drivers.map((driver) => {
            const name = driver.fullName ?? driver.employeeCode ?? "—";
            return (
              <tr key={driver.driverId} className="hover:bg-slate-50">
                <td className="px-4 py-3 text-sm font-medium">
                  {canOpenDriver ? (
                    <Link
                      href={`/${locale}/finance/cash/${driver.driverId}`}
                      className="text-brand hover:underline"
                    >
                      {name}
                    </Link>
                  ) : (
                    name
                  )}
                </td>
                <td className="px-4 py-3 text-sm font-semibold">
                  <Money
                    minor={driver.amountMinor}
                    currency={currency}
                    exponent={exponent}
                    locale={locale}
                  />
                </td>
                <td className="px-4 py-3 text-sm">
                  {driver.pendingMinor === "0" ? (
                    "—"
                  ) : (
                    <Money
                      minor={driver.pendingMinor}
                      currency={currency}
                      exponent={exponent}
                      locale={locale}
                    />
                  )}
                </td>
                <td className="px-4 py-3 text-sm">
                  <Difference
                    minor={driver.carriedMinor}
                    direction={carriedDirection(driver.carriedMinor)}
                    currency={currency}
                    exponent={exponent}
                    locale={locale}
                    none="—"
                  />
                </td>
                <td className="px-4 py-3 text-sm text-slate-600">
                  {driver.oldestCollectionAt === null
                    ? "—"
                    : formatDateTime(driver.oldestCollectionAt, locale, timezone())}
                  {driver.overdue ? (
                    <span className="ms-2 rounded-full bg-red-50 px-2 py-1 text-xs font-medium text-red-800">
                      {t.overdue}
                    </span>
                  ) : null}
                </td>
              </tr>
            );
          })}
        </DataTable>
      )}
    </div>
  );
}
