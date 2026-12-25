import { BillingSettingsForm } from "@/components/billing-settings-form";
import { BackLink, PageHeader } from "@/components/ui";
import { MESSAGES, toLocale } from "@/lib/i18n";
import { toDecimal } from "@/lib/minor-units";
import { fetchBillingSettings, fetchCurrency } from "@/lib/queries";

/**
 * TVA rate, timbre fiscal, payment terms and the fiscal identity printed on
 * every invoice.
 *
 * The API returns the tenant's own values, or the Tunisian defaults (19% and a
 * 1.000 TND timbre) for a tenant that has never opened this screen — so the form
 * always renders real numbers rather than blanks the operator has to guess at.
 */
export default async function BillingSettingsPage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale: raw } = await params;
  const locale = toLocale(raw);
  const messages = MESSAGES[locale];

  const [settings, currency] = await Promise.all([fetchBillingSettings(), fetchCurrency()]);

  return (
    <div className="space-y-4">
      <BackLink href={`/${locale}/finance/invoices`} label={messages.invoices} />

      <PageHeader title={messages.billingSettings} />

      <BillingSettingsForm
        locale={locale}
        vatRateBp={settings.vatRateBp}
        stampDuty={toDecimal(settings.stampDutyMinor, currency.exponent)}
        paymentTermsDays={settings.paymentTermsDays}
        remittanceSlaHours={settings.remittanceSlaHours}
        legalName={settings.legalName}
        taxIdentifier={settings.taxIdentifier}
        legalAddress={settings.legalAddress}
        currency={currency.code}
        exponent={currency.exponent}
      />
    </div>
  );
}
