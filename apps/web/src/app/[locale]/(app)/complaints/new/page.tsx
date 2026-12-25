import { randomUUID } from "node:crypto";

import { notFound } from "next/navigation";

import { ActionForm } from "@/components/action-form";
import { BackLink, PageHeader } from "@/components/ui";
import { raiseComplaint } from "@/lib/complaint-actions";
import { COMPLAINTS } from "@/lib/complaint-copy";
import { translate } from "@/lib/copy";
import { toLocale } from "@/lib/i18n";
import { optionsOf } from "@/lib/labels";
import { P } from "@/lib/permissions";
import { fetchDriverChoices } from "@/lib/queries";
import { hasPermission, requireSession } from "@/lib/session";
import { fetchMerchantChoices } from "@/lib/shipment-queries";

export default async function NewComplaintPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ parcel?: string }>;
}) {
  const { locale: raw } = await params;
  const locale = toLocale(raw);
  const t = translate(COMPLAINTS, locale);
  const session = await requireSession(locale);
  if (!hasPermission(session, P.COMPLAINT_CREATE)) {
    notFound();
  }
  const [merchants, drivers, query] = await Promise.all([
    hasPermission(session, P.MERCHANT_READ) ? fetchMerchantChoices() : [],
    hasPermission(session, P.DRIVER_READ) ? fetchDriverChoices() : [],
    searchParams,
  ]);

  return (
    <div className="max-w-3xl space-y-4">
      <BackLink href={`/${locale}/complaints`} label={t.back} />
      <PageHeader title={t.raise} />
      <div className="rounded-xl border border-slate-200 bg-white p-4">
        <ActionForm
          action={raiseComplaint}
          locale={locale}
          submit={t.raise}
          columns={2}
          hidden={{ requestKey: randomUUID() }}
          inputs={[
            {
              name: "type",
              label: t.type,
              kind: "select",
              required: true,
              options: optionsOf("complaintType", locale),
              emptyLabel: "—",
            },
            {
              name: "severity",
              label: t.severity,
              kind: "select",
              options: optionsOf("severity", locale),
              defaultValue: "MEDIUM",
            },
            {
              name: "raisedByType",
              label: t.raisedBy,
              kind: "select",
              options: optionsOf("complaintRaiser", locale),
              defaultValue: "RECIPIENT",
            },
            {
              name: "trackingNumber",
              label: t.parcel,
              kind: "code",
              maxLength: 100,
              hint: t.parcelHint,
              defaultValue: query.parcel,
            },
            {
              name: "merchantId",
              label: t.merchant,
              kind: "select",
              options: merchants,
              emptyLabel: t.notConcerned,
            },
            {
              name: "driverId",
              label: t.driver,
              kind: "select",
              options: drivers,
              emptyLabel: t.notConcerned,
            },
            {
              name: "description",
              label: t.description,
              kind: "textarea",
              required: true,
              maxLength: 4000,
              hint: t.descriptionHint,
            },
          ]}
        />
      </div>
    </div>
  );
}
