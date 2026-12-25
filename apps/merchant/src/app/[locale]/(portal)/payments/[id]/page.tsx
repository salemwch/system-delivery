import Link from "next/link";
import { notFound } from "next/navigation";

import { SECONDARY_BUTTON_CLASS } from "@/components/ui";
import { orNotFound } from "@/lib/api";
import { timezone } from "@/lib/config";
import { translate } from "@/lib/copy";
import { formatDate, moneyText } from "@/lib/format";
import { toLocale } from "@/lib/i18n";
import { PAYMENTS } from "@/lib/payments-copy";
import { fetchPayment, fetchPaymentLines } from "@/lib/queries";

/** One payment, and exactly which parcels it covers. */
export default async function PaymentPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string; id: string }>;
  searchParams: Promise<{ cursor?: string }>;
}) {
  const { locale: raw, id } = await params;
  const locale = toLocale(raw);
  const t = translate(PAYMENTS, locale);
  const { cursor } = await searchParams;
  const timeZone = timezone();

  const [payment, lines] = await orNotFound(
    Promise.all([fetchPayment(id), fetchPaymentLines(id, cursor)]),
  );
  // Still being prepared, or withdrawn: not yet a promise to the merchant.
  if (payment.status !== "PAID" && payment.status !== "APPROVED") {
    notFound();
  }
  const money = (minor: string): string =>
    moneyText(minor, payment.currencyExponent, payment.currency, locale);
  const method = payment.paymentMethod;
  const methods: Readonly<Record<string, string>> = t;

  const facts: readonly (readonly [string, string | null])[] = [
    [t.period, `${payment.periodFrom} → ${payment.periodTo}`],
    [t.gross, money(payment.grossCodAmountMinor)],
    [t.fees, payment.deliveryFeesMinor === "0" ? null : money(payment.deliveryFeesMinor)],
    [t.adjustments, payment.adjustmentsMinor === "0" ? null : money(payment.adjustmentsMinor)],
    [t.paidOn, payment.paidAt === null ? null : formatDate(payment.paidAt, locale, timeZone)],
    [t.method, method === null ? null : (methods[method] ?? method)],
    [t.reference, payment.paymentReference],
  ];

  return (
    <div className="space-y-6">
      <header>
        <Link href={`/${locale}/payments`} className="text-sm text-brand">
          <span aria-hidden="true" className="inline-block rtl:rotate-180">
            ←
          </span>{" "}
          {t.title}
        </Link>
        <h1 className="mt-2 text-xl font-bold">
          {t.payment} <span className="ltr-isolate font-mono text-base">{payment.code}</span>
        </h1>
      </header>

      <section className="rounded-xl border border-brand/30 bg-brand-soft p-4">
        <p className="text-sm text-slate-600">{payment.status === "PAID" ? t.net : t.netDue}</p>
        <p className="ltr-isolate mt-1 text-2xl font-bold tabular-nums">
          {money(payment.netPayableMinor)}
        </p>
      </section>

      <section className="rounded-xl border border-slate-200 bg-white p-4">
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
          {facts.map(([label, value]) =>
            value === null ? null : (
              <div key={label} className="contents">
                <dt className="text-slate-600">{label}</dt>
                <dd className="ltr-isolate font-medium">{value}</dd>
              </div>
            ),
          )}
        </dl>
        <a
          className={`${SECONDARY_BUTTON_CLASS} mt-4`}
          href={`/${locale}/payments/${payment.id}/note`}
          target="_blank"
          rel="noreferrer"
        >
          {t.print}
        </a>
      </section>

      <section>
        <h2 className="mb-3 text-sm font-semibold text-slate-700">
          {t.parcels} ({payment.shipmentCount})
        </h2>
        <ul className="divide-y divide-slate-100 rounded-xl border border-slate-200 bg-white">
          {lines.data.map((line) => (
            <li
              key={`${line.shipmentId}-${String(line.recovered)}`}
              className="flex items-center justify-between gap-3 p-3 text-sm"
            >
              <div className="min-w-0">
                <Link
                  href={`/${locale}/shipments/${line.shipmentId}`}
                  className="ltr-isolate font-mono text-brand"
                >
                  {line.trackingNumber}
                </Link>
                <p className="text-xs text-slate-500">
                  {line.recovered
                    ? t.recovered
                    : line.collectedAt === null
                      ? null
                      : formatDate(line.collectedAt, locale, timeZone)}
                </p>
              </div>
              <span className="ltr-isolate font-semibold tabular-nums">
                {money(line.amountMinor)}
              </span>
            </li>
          ))}
        </ul>
        {lines.page.nextCursor === null ? null : (
          <Link
            href={`/${locale}/payments/${payment.id}?cursor=${encodeURIComponent(lines.page.nextCursor)}`}
            className={`${SECONDARY_BUTTON_CLASS} mt-3 w-full`}
          >
            {t.more}
          </Link>
        )}
      </section>
    </div>
  );
}
