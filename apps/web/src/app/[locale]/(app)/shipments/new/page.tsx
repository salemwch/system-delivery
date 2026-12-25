import { randomUUID } from "node:crypto";

import { notFound } from "next/navigation";

import { ActionForm } from "@/components/action-form";
import { BackLink, PageHeader, Panel } from "@/components/ui";
import { translate } from "@/lib/copy";
import { MESSAGES, toLocale } from "@/lib/i18n";
import { optionsOf } from "@/lib/labels";
import { P } from "@/lib/permissions";
import { fetchCurrency } from "@/lib/queries";
import { hasPermission, requireSession } from "@/lib/session";
import { createParcel } from "@/lib/shipment-actions";
import { SHIPMENTS } from "@/lib/shipment-copy";
import { fetchCityChoices, fetchMerchantChoices } from "@/lib/shipment-queries";

/** One parcel, entered by hand for a merchant who called or came to the counter. */
export default async function NewShipmentPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ merchantId?: string }>;
}) {
  const { locale: raw } = await params;
  const locale = toLocale(raw);
  const t = translate(SHIPMENTS, locale);
  const session = await requireSession(locale);
  if (!hasPermission(session, P.SHIPMENT_CREATE)) {
    notFound();
  }
  const { merchantId } = await searchParams;
  const [merchants, cities, currency] = await Promise.all([
    fetchMerchantChoices(),
    fetchCityChoices(),
    fetchCurrency(),
  ]);

  return (
    <div className="max-w-4xl space-y-6">
      <BackLink href={`/${locale}/shipments`} label={MESSAGES[locale].shipments} />
      <PageHeader title={t.create} />
      <Panel title={t.details}>
        <ActionForm
          action={createParcel}
          locale={locale}
          submit={t.save}
          columns={2}
          hidden={{
            requestKey: randomUUID(),
            currency: currency.code,
            exponent: String(currency.exponent),
          }}
          inputs={[
            {
              name: "merchantId",
              label: t.merchant,
              kind: "select",
              required: true,
              hint: t.merchantHint,
              options: merchants,
              emptyLabel: t.chooseMerchant,
              defaultValue: merchantId,
            },
            {
              name: "codAmount",
              label: `${t.cod} (${currency.code})`,
              kind: "amount",
              hint: t.codHint,
            },
            { name: "recipientName", label: t.recipient, required: true, maxLength: 200 },
            { name: "recipientPhone", label: t.phone, kind: "tel", required: true },
            { name: "address", label: t.address, required: true, maxLength: 500 },
            cities.length === 0
              ? { name: "city", label: t.city, maxLength: 200 }
              : {
                  name: "city",
                  label: t.city,
                  kind: "select",
                  required: true,
                  options: cities,
                  emptyLabel: "—",
                },
            {
              name: "accessNotes",
              label: t.accessNotes,
              hint: t.accessNotesHint,
              maxLength: 1000,
            },
            { name: "recipientPhoneAlt", label: t.altPhone, kind: "tel" },
            {
              name: "serviceLevel",
              label: t.service,
              kind: "select",
              defaultValue: "STANDARD",
              options: optionsOf("serviceLevel", locale),
            },
            { name: "externalReference", label: t.reference, kind: "code", maxLength: 200 },
            { name: "parcelCount", label: t.boxes, kind: "number", min: 1, defaultValue: "1" },
            { name: "weightGrams", label: t.weightInGrams, kind: "number", min: 0 },
          ]}
        />
      </Panel>
    </div>
  );
}
