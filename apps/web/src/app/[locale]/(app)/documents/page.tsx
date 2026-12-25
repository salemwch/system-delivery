import Link from "next/link";
import { notFound } from "next/navigation";

import {
  DataTable,
  EmptyState,
  NextPage,
  PageHeader,
  PrintLink,
  StatusBadge,
  Tabs,
} from "@/components/ui";
import { formatDateTime } from "@/lib/format";
import { MESSAGES, toLocale } from "@/lib/i18n";
import { timezone } from "@/lib/config";
import { translate } from "@/lib/copy";
import { P } from "@/lib/permissions";
import { hasPermission, requireSession } from "@/lib/session";
import { SHIPMENTS } from "@/lib/shipment-copy";
import { fetchShipments } from "@/lib/shipment-queries";

/**
 * The print queue: parcels a given docket is for, each with its print link.
 * Someone working through a stack prints from here, not from parcel to parcel.
 */

/** The statuses each docket is meaningful for. */
const RELEVANT: Readonly<Record<DocumentKind, readonly string[]>> = {
  "delivery-note": [
    "CREATED",
    "ASSIGNED",
    "PICKED_UP",
    "AT_HUB",
    "IN_TRANSIT",
    "OUT_FOR_DELIVERY",
    "DELIVERED",
  ],
  // It travels with the parcel from the merchant, so it is wanted before
  // anyone has collected it.
  "consignment-note": ["CREATED", "ASSIGNED", "PICKED_UP"],
  "return-note": ["RETURN_PENDING", "RETURNED"],
};

type DocumentKind = "delivery-note" | "consignment-note" | "return-note";

function isDocumentKind(value: string): value is DocumentKind {
  return value === "delivery-note" || value === "consignment-note" || value === "return-note";
}

export default async function DocumentsPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ kind?: string; cursor?: string }>;
}) {
  const { locale: raw } = await params;
  const locale = toLocale(raw);
  const messages = MESSAGES[locale];
  const t = translate(SHIPMENTS, locale);
  const tz = timezone();
  const query = await searchParams;

  const session = await requireSession(locale);
  if (!hasPermission(session, P.SHIPMENT_LABEL)) {
    notFound();
  }

  const kind: DocumentKind =
    query.kind !== undefined && isDocumentKind(query.kind) ? query.kind : "delivery-note";

  const parcels = await fetchShipments(query.cursor, { status: RELEVANT[kind].join() });

  const tabs: readonly { readonly kind: DocumentKind; readonly label: string }[] = [
    { kind: "delivery-note", label: messages.deliveryNote },
    { kind: "consignment-note", label: messages.consignmentNote },
    { kind: "return-note", label: messages.returnNote },
  ];

  return (
    <div className="space-y-4">
      <PageHeader title={messages.documents} />

      <Tabs
        tabs={tabs.map((tab) => ({
          label: tab.label,
          href: `/${locale}/documents?kind=${tab.kind}`,
          active: tab.kind === kind,
        }))}
      />

      {parcels.data.length === 0 ? (
        <EmptyState>{messages.noResults}</EmptyState>
      ) : (
        <DataTable
          headers={[
            messages.reference,
            t.recipient,
            messages.status,
            t.createdAt,
            messages.actions,
          ]}
        >
          {parcels.data.map((shipment) => (
            <tr key={shipment.id} className="hover:bg-slate-50">
              <td className="px-4 py-3">
                <Link
                  href={`/${locale}/shipments/${shipment.id}`}
                  className="ltr-isolate font-mono text-sm text-brand hover:underline"
                >
                  {shipment.trackingNumber}
                </Link>
              </td>
              <td className="px-4 py-3 text-sm">{shipment.recipientName}</td>
              <td className="px-4 py-3">
                <StatusBadge kind="shipment" status={shipment.status} locale={locale} />
              </td>
              <td className="px-4 py-3 text-sm text-slate-500">
                {formatDateTime(shipment.createdAt, locale, tz)}
              </td>
              <td className="px-4 py-3">
                <PrintLink
                  href={`/${locale}/documents/${shipment.id}/${kind}`}
                  label={messages.print}
                />
              </td>
            </tr>
          ))}
        </DataTable>
      )}
      <NextPage
        cursor={parcels.cursor}
        base={`/${locale}/documents`}
        query={{ kind }}
        locale={locale}
      />
    </div>
  );
}
