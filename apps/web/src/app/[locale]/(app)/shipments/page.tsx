import Link from "next/link";
import { notFound } from "next/navigation";

import {
  DataTable,
  EmptyState,
  INPUT_CLASS,
  LINK_BUTTON_CLASS,
  Money,
  NextPage,
  PageHeader,
  StatusBadge,
} from "@/components/ui";
import { timezone } from "@/lib/config";
import { translate } from "@/lib/copy";
import { filled } from "@/lib/form-data";
import { formatDateTime } from "@/lib/format";
import { MESSAGES, toLocale } from "@/lib/i18n";
import { optionsOf } from "@/lib/labels";
import { P } from "@/lib/permissions";
import { hasPermission, requireSession } from "@/lib/session";
import { SHIPMENTS } from "@/lib/shipment-copy";
import { fetchMerchantChoices, fetchShipments } from "@/lib/shipment-queries";

/** Every parcel, newest first: how someone on the phone finds the one being asked about. */
export default async function ShipmentsPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ cursor?: string; q?: string; status?: string; merchantId?: string }>;
}) {
  const { locale: raw } = await params;
  const locale = toLocale(raw);
  const t = translate(SHIPMENTS, locale);
  const messages = MESSAGES[locale];
  const tz = timezone();
  const session = await requireSession(locale);
  if (!hasPermission(session, P.SHIPMENT_READ)) {
    notFound();
  }
  const seesCod = hasPermission(session, P.COD_READ_AMOUNT);
  const query = await searchParams;
  const base = `/${locale}/shipments`;
  const filters = {
    // The API refuses a one-letter search: it would match everyone.
    ...((query.q ?? "").trim().length < 2 ? {} : filled("q", query.q)),
    ...filled("status", query.status),
    ...filled("merchantId", query.merchantId),
  };
  const [parcels, merchants] = await Promise.all([
    fetchShipments(query.cursor, filters),
    hasPermission(session, P.MERCHANT_READ) ? fetchMerchantChoices() : [],
  ]);

  return (
    <div className="space-y-4">
      <PageHeader title={messages.shipments}>
        {hasPermission(session, P.SHIPMENT_CREATE) ? (
          <Link href={`${base}/new`} className={LINK_BUTTON_CLASS}>
            {t.create}
          </Link>
        ) : null}
      </PageHeader>

      <form className="grid items-end gap-3 md:grid-cols-[2fr_1fr_1fr_auto]">
        <input
          type="search"
          name="q"
          defaultValue={query.q}
          placeholder={t.search}
          aria-label={t.search}
          className={INPUT_CLASS}
        />
        <select
          name="status"
          defaultValue={query.status ?? ""}
          aria-label={messages.status}
          className={INPUT_CLASS}
        >
          <option value="">{t.allStatuses}</option>
          {optionsOf("shipment", locale).map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
        <select
          name="merchantId"
          defaultValue={query.merchantId ?? ""}
          aria-label={t.merchant}
          className={INPUT_CLASS}
        >
          <option value="">{t.allMerchants}</option>
          {merchants.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
        <button type="submit" className={LINK_BUTTON_CLASS}>
          {t.apply}
        </button>
      </form>

      {parcels.data.length === 0 ? (
        <EmptyState>{t.empty}</EmptyState>
      ) : (
        <DataTable
          headers={[
            t.tracking,
            messages.status,
            t.recipient,
            t.phone,
            t.merchant,
            ...(seesCod ? [t.cod] : []),
            t.createdAt,
          ]}
        >
          {parcels.data.map((parcel) => (
            <tr key={parcel.id} className="hover:bg-slate-50">
              <td className="px-4 py-3">
                <Link
                  href={`${base}/${parcel.id}`}
                  className="ltr-isolate font-mono text-sm text-brand hover:underline"
                >
                  {parcel.trackingNumber}
                </Link>
              </td>
              <td className="px-4 py-3">
                <StatusBadge kind="shipment" status={parcel.status} locale={locale} />
              </td>
              <td className="px-4 py-3 text-sm">
                <bdi>{parcel.recipientName}</bdi>
              </td>
              <td className="px-4 py-3 text-sm">
                <a
                  href={`tel:${parcel.recipientPhone}`}
                  className="ltr-isolate text-brand hover:underline"
                >
                  {parcel.recipientPhone}
                </a>
              </td>
              <td className="px-4 py-3 text-sm">
                <bdi>{parcel.merchantName ?? "—"}</bdi>
              </td>
              {seesCod ? (
                <td className="px-4 py-3 text-sm">
                  {parcel.codAmountMinor === "0" ? (
                    "—"
                  ) : (
                    <Money
                      minor={parcel.codAmountMinor}
                      currency={parcel.currency}
                      exponent={parcel.currencyExponent}
                      locale={locale}
                    />
                  )}
                </td>
              ) : null}
              <td className="px-4 py-3 text-sm text-slate-500">
                {formatDateTime(parcel.createdAt, locale, tz)}
              </td>
            </tr>
          ))}
        </DataTable>
      )}

      <NextPage cursor={parcels.cursor} base={base} query={filters} locale={locale} />
    </div>
  );
}
