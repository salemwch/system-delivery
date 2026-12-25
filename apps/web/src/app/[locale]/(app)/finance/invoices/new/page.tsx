import { InvoiceForm } from "@/components/invoice-form";
import { BackLink, PageHeader } from "@/components/ui";
import { MESSAGES, toLocale } from "@/lib/i18n";
import { fetchCurrency, fetchMerchants } from "@/lib/queries";

/**
 * Draft a new facture.
 *
 * The period defaults to LAST month, not this one. A courier invoices a merchant
 * for a closed period; defaulting to the current month produces an invoice for
 * work still in progress, which is the one thing an operator must never be
 * nudged into.
 */
export default async function NewInvoicePage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale: raw } = await params;
  const locale = toLocale(raw);
  const messages = MESSAGES[locale];

  // 100 is the whole merchant list for a courier of any realistic size; a
  // select with a cursor would be worse than a long list.
  const [merchants, currency] = await Promise.all([fetchMerchants(null, 100), fetchCurrency()]);
  const { from, to } = lastMonth();

  return (
    <div className="space-y-4">
      <BackLink href={`/${locale}/finance/invoices`} label={messages.invoices} />

      <PageHeader title={messages.newInvoice} />

      <InvoiceForm
        locale={locale}
        merchants={merchants.data.map((merchant) => ({
          id: merchant.id,
          name: merchant.name,
        }))}
        currency={currency.code}
        exponent={currency.exponent}
        defaultPeriodFrom={from}
        defaultPeriodTo={to}
      />
    </div>
  );
}

/**
 * The first and last day of the previous calendar month, as ISO dates.
 *
 * `Date.UTC` with day 0 of the following month gives the last day without any
 * knowledge of month lengths or leap years. UTC throughout: these are calendar
 * dates on a document, not instants, and a local-time construction shifts them
 * by a day for anyone east of Greenwich at the wrong hour.
 */
function lastMonth(): { from: string; to: string } {
  const now = new Date();
  const year = now.getUTCFullYear();
  const month = now.getUTCMonth();
  const first = new Date(Date.UTC(year, month - 1, 1));
  const last = new Date(Date.UTC(year, month, 0));
  return { from: isoDate(first), to: isoDate(last) };
}

function isoDate(at: Date): string {
  return at.toISOString().slice(0, 10);
}
