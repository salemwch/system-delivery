import Link from "next/link";

import { PaymentRow } from "@/components/payment-row";
import { EmptyState, SECONDARY_BUTTON_CLASS, StatCard } from "@/components/ui";
import { timezone } from "@/lib/config";
import { translate } from "@/lib/copy";
import { moneyText } from "@/lib/format";
import { toLocale } from "@/lib/i18n";
import { PAYMENTS } from "@/lib/payments-copy";
import { fetchBootstrap, fetchDashboard, fetchPayments } from "@/lib/queries";

/** What the courier owes this merchant, and every payment it has made. */
export default async function PaymentsPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ cursor?: string }>;
}) {
  const { locale: raw } = await params;
  const locale = toLocale(raw);
  const t = translate(PAYMENTS, locale);
  const { cursor } = await searchParams;
  const timeZone = timezone();

  const { currency } = await fetchBootstrap();
  const [stats, coming, paid] = await Promise.all([
    fetchDashboard(currency.code),
    fetchPayments("APPROVED"),
    fetchPayments("PAID", cursor),
  ]);
  const money = (minor: string): string =>
    moneyText(minor, currency.exponent, currency.code, locale);

  return (
    <div className="space-y-6">
      <h1 className="text-xl font-bold">{t.title}</h1>

      <section className="grid gap-3 sm:grid-cols-3">
        <StatCard label={t.owed} value={money(stats.codOwedMinor)} hint={t.owedHint} tone="money" />
        <StatCard label={t.toCollect} value={money(stats.codPendingMinor)} hint={t.toCollectHint} />
        <StatCard label={t.paid} value={money(stats.codSettledMinor)} />
      </section>

      {coming.data.length === 0 ? null : (
        <section>
          <h2 className="mb-3 text-sm font-semibold text-slate-700">{t.coming}</h2>
          <ul className="space-y-2">
            {coming.data.map((payment) => (
              <li key={payment.id}>
                <PaymentRow payment={payment} locale={locale} timeZone={timeZone} />
              </li>
            ))}
          </ul>
        </section>
      )}

      <section>
        <h2 className="mb-3 text-sm font-semibold text-slate-700">{t.history}</h2>
        {paid.data.length === 0 ? (
          <EmptyState title={t.none} hint={t.noneHint} />
        ) : (
          <ul className="space-y-2">
            {paid.data.map((payment) => (
              <li key={payment.id}>
                <PaymentRow payment={payment} locale={locale} timeZone={timeZone} />
              </li>
            ))}
          </ul>
        )}
      </section>

      {paid.page.nextCursor === null ? null : (
        <Link
          href={`/${locale}/payments?cursor=${encodeURIComponent(paid.page.nextCursor)}`}
          className={`${SECONDARY_BUTTON_CLASS} w-full`}
        >
          {t.more}
        </Link>
      )}
    </div>
  );
}
