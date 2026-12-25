import Link from "next/link";

import { translate } from "@/lib/copy";
import { formatDate, formatPeriod, moneyText } from "@/lib/format";
import type { Locale } from "@/lib/i18n";
import { PAYMENTS } from "@/lib/payments-copy";
import type { Payment } from "@/lib/queries";

export function PaymentRow({
  payment,
  locale,
  timeZone,
}: {
  payment: Payment;
  locale: Locale;
  timeZone: string;
}) {
  const t = translate(PAYMENTS, locale);
  return (
    <Link
      href={`/${locale}/payments/${payment.id}`}
      className="flex items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-3 transition hover:border-brand"
    >
      <div className="min-w-0">
        <p className="text-sm font-semibold">
          {payment.paidAt === null
            ? `${t.period} ${formatPeriod(payment.periodFrom, payment.periodTo, locale)}`
            : `${t.paidOn} ${formatDate(payment.paidAt, locale, timeZone)}`}
        </p>
        <p className="ltr-isolate truncate font-mono text-xs text-slate-500">{payment.code}</p>
      </div>
      <p className="ltr-isolate shrink-0 font-bold tabular-nums">
        {moneyText(payment.netPayableMinor, payment.currencyExponent, payment.currency, locale)}
      </p>
    </Link>
  );
}
