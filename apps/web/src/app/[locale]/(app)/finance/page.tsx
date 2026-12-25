import Link from "next/link";
import { notFound } from "next/navigation";

import { Difference, varianceDirection } from "@/components/difference";
import { BUTTON_CLASS, INPUT_CLASS, Money, PageHeader, StatCard } from "@/components/ui";
import { translate } from "@/lib/copy";
import { toDay } from "@/lib/dates";
import { FINANCE } from "@/lib/finance-copy";
import { fetchCashInField, fetchReconciliation } from "@/lib/finance-queries";
import type { CashInField, DailyReconciliation } from "@/lib/finance-queries";
import { MESSAGES, toLocale } from "@/lib/i18n";
import type { Locale } from "@/lib/i18n";
import { NAV_GATES, P, mayOpen } from "@/lib/permissions";
import { hasPermission, requireSession } from "@/lib/session";

/**
 * Where the money is, then where to go to move it.
 *
 * The figures are the ledger's, so they need `ledger:read`. A hub operator
 * lands here for the cash counter and sees only the sections they work in.
 */
export default async function FinancePage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ date?: string }>;
}) {
  const { locale: raw } = await params;
  const locale = toLocale(raw);
  const messages = MESSAGES[locale];
  const t = translate(FINANCE, locale);
  const { date } = await searchParams;

  const session = await requireSession(locale);
  if (!mayOpen(session.permissions, NAV_GATES.finance)) {
    notFound();
  }
  const figures = hasPermission(session, P.LEDGER_READ)
    ? await Promise.all([fetchReconciliation(toDay(date)), fetchCashInField()])
    : null;

  const base = `/${locale}/finance`;
  const sections = [
    { label: t.handovers, href: `${base}/remittances`, permission: P.COD_REMIT_RECEIVE },
    { label: t.cashInField, href: `${base}/cash`, permission: P.LEDGER_READ },
    { label: t.settlements, href: `${base}/settlements`, permission: P.SETTLEMENT_READ },
    { label: messages.invoices, href: `${base}/invoices`, permission: P.INVOICE_READ },
    { label: messages.expenses, href: `${base}/expenses`, permission: P.EXPENSE_READ },
  ].filter((section) => hasPermission(session, section.permission));

  return (
    <div className="space-y-6">
      <PageHeader title={messages.finance} />

      {figures === null ? null : (
        <Figures day={figures[0]} cash={figures[1]} base={base} locale={locale} />
      )}

      <nav className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {sections.map((section) => (
          <Link
            key={section.href}
            href={section.href}
            className="block rounded-xl border border-slate-200 bg-white p-5 text-base font-semibold transition hover:border-brand hover:shadow-sm"
          >
            {section.label}
          </Link>
        ))}
      </nav>
    </div>
  );
}

function Figures({
  day,
  cash,
  base,
  locale,
}: {
  day: DailyReconciliation;
  cash: CashInField;
  base: string;
  locale: Locale;
}) {
  const t = translate(FINANCE, locale);
  const money = (minor: string) => (
    <Money minor={minor} currency={day.currency} exponent={day.currencyExponent} locale={locale} />
  );
  const late = cash.byDriver.filter((driver) => driver.overdue).length;

  return (
    <section className="space-y-4">
      <form className="flex flex-wrap items-end gap-3">
        <div>
          <label htmlFor="date" className="block text-sm font-medium text-slate-800">
            {t.day}
          </label>
          <input
            id="date"
            type="date"
            name="date"
            defaultValue={day.date}
            className={`${INPUT_CLASS} mt-1.5`}
          />
        </div>
        <button type="submit" className={BUTTON_CLASS}>
          {t.show}
        </button>
      </form>

      <p
        role="status"
        className={
          day.reconciled
            ? "rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-medium text-emerald-900"
            : "rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm font-medium text-amber-900"
        }
      >
        {day.reconciled ? t.dayReconciled : t.dayOpen}
      </p>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard
          label={t.collectedOnDay}
          value={money(day.collectedMinor)}
          hint={`${String(day.collectedCount)} ${t.parcels}`}
        />
        <StatCard label={t.countedOnDay} value={money(day.remittedMinor)} />
        <StatCard
          label={t.differenceOnDay}
          value={
            <Difference
              minor={day.varianceMinor}
              direction={varianceDirection(day.varianceMinor)}
              currency={day.currency}
              exponent={day.currencyExponent}
              locale={locale}
              none={t.noDifference}
            />
          }
          tone={day.varianceMinor === "0" ? "plain" : "attention"}
        />
        <StatCard
          label={t.stillOut}
          value={money(day.outstandingMinor)}
          hint={`${String(day.outstandingCount)} ${t.parcels}`}
          tone={day.outstandingCount > 0 ? "attention" : "plain"}
        />
      </div>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard
          label={t.cashInField}
          value={money(cash.total.amountMinor)}
          hint={late === 0 ? undefined : `${t.overdueDrivers}: ${String(late)}`}
          href={`${base}/cash`}
          tone={late > 0 ? "attention" : "money"}
        />
        <StatCard
          label={t.owedToMerchants}
          value={money(cash.owedToMerchants.amountMinor)}
          href={`${base}/settlements`}
          tone="money"
        />
        {day.reversedMinor === "0" ? null : (
          <StatCard label={t.reversedOnDay} value={money(day.reversedMinor)} />
        )}
      </div>
    </section>
  );
}
