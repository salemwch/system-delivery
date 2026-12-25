import Link from "next/link";
import { notFound } from "next/navigation";

import { ActionForm } from "@/components/action-form";
import { ScanBox } from "@/components/scan-box";
import { BackLink, DataTable, Facts, Panel, StatusBadge } from "@/components/ui";
import { timezone } from "@/lib/config";
import { translate } from "@/lib/copy";
import {
  closeManifest,
  explainDifference,
  finishReceipt,
  loadParcel,
  receiveParcel,
  removeParcel,
  sealManifest,
  sendManifest,
} from "@/lib/custody-actions";
import { CUSTODY } from "@/lib/custody-copy";
import { fetchDiscrepancies, fetchManifest, fetchManifestItems } from "@/lib/custody-queries";
import type { Discrepancy, ManifestItem, ManifestSummary } from "@/lib/custody-queries";
import { formatDateTime } from "@/lib/format";
import { MESSAGES, toLocale } from "@/lib/i18n";
import type { Locale } from "@/lib/i18n";
import { labelOf } from "@/lib/labels";
import { P } from "@/lib/permissions";
import { fetchDriverChoices, fetchVehicleChoices } from "@/lib/queries";
import { hasPermission, requireSession, worksAt } from "@/lib/session";

/** One manifest, from the first parcel loaded to the last difference explained. */
export default async function ManifestPage({
  params,
}: {
  params: Promise<{ locale: string; id: string }>;
}) {
  const { locale: raw, id } = await params;
  const locale = toLocale(raw);
  const t = translate(CUSTODY, locale);
  const messages = MESSAGES[locale];
  const tz = timezone();
  const session = await requireSession(locale);
  if (!hasPermission(session, P.MANIFEST_READ)) {
    notFound();
  }
  const manifest = await fetchManifest(id);
  const [items, differences] = await Promise.all([
    fetchManifestItems(id),
    ["RECEIVED", "RECONCILED"].includes(manifest.status) ? fetchDiscrepancies(id) : [],
  ]);

  const sends =
    hasPermission(session, P.MANIFEST_SEAL) &&
    worksAt(session, manifest.fromHubId ?? manifest.toHubId);
  const receives =
    hasPermission(session, P.MANIFEST_RECEIVE) &&
    worksAt(session, manifest.toHubId ?? manifest.fromHubId);
  const receivable = manifest.status === "SEALED" || manifest.status === "IN_TRANSIT";
  // A driver's handover is counted on the spot; only a lorry has a departure.
  const travels = manifest.type === "LINEHAUL" || manifest.type === "TRANSFER";
  const at = (iso: string | null) => (iso === null ? null : formatDateTime(iso, locale, tz));
  const loading = manifest.status === "OPEN" && sends;

  return (
    <div className="space-y-6">
      <BackLink href={`/${locale}/custody`} label={t.back} />

      <div className="flex flex-wrap items-center gap-4">
        <h1 className="ltr-isolate font-mono text-xl font-bold">{manifest.code}</h1>
        <StatusBadge kind="manifest" status={manifest.status} locale={locale} />
        <span className="text-sm text-slate-600">
          {labelOf("manifestType", manifest.type, locale)}
        </span>
      </div>

      <Panel title={messages.details}>
        <Facts
          items={[
            {
              label: t.from,
              value: <bdi>{manifest.fromHubName ?? manifest.fromDriverName ?? "—"}</bdi>,
            },
            {
              label: t.to,
              value: <bdi>{manifest.toHubName ?? manifest.toDriverName ?? t.noDestination}</bdi>,
            },
            { label: t.vehicle, value: <bdi>{manifest.vehiclePlate ?? "—"}</bdi> },
            {
              label: t.driver,
              // For a lorry the driver is who took it, not one of the two ends.
              value:
                manifest.fromHubName === null || manifest.fromDriverName === null ? null : (
                  <bdi>{manifest.fromDriverName}</bdi>
                ),
            },
            { label: t.parcels, value: String(manifest.itemCount) },
            { label: t.openedAt, value: at(manifest.createdAt) },
            { label: t.sealedAt, value: at(manifest.sealedAt) },
            { label: t.sentAt, value: at(manifest.dispatchedAt) },
            { label: t.receivedAt, value: at(manifest.receivedAt) },
            { label: t.closedAt, value: at(manifest.reconciledAt) },
          ]}
        />
      </Panel>

      {loading ? (
        <Panel title={t.load} hint={t.loadHint}>
          <ScanBox scan={loadParcel.bind(null, locale, manifest.id)} locale={locale} />
          {items.length === 0 ? null : (
            <ActionForm
              action={sealManifest}
              locale={locale}
              submit={t.seal}
              note={t.sealNote}
              hidden={{ manifestId: manifest.id }}
            />
          )}
        </Panel>
      ) : null}

      {manifest.status === "SEALED" && travels && sends ? (
        <Departure manifest={manifest} locale={locale} />
      ) : null}

      {receivable && receives ? (
        <Receipt manifest={manifest} items={items} locale={locale} />
      ) : receivable ? (
        <p className="text-sm text-slate-600">{t.waitingFor}</p>
      ) : null}

      {differences.length === 0 ? null : (
        <Panel title={`${t.differences} (${String(differences.length)})`}>
          <ul className="divide-y divide-slate-100">
            {differences.map((difference) => (
              <Difference
                key={`${difference.kind}-${difference.trackingNumber}`}
                manifestId={manifest.id}
                difference={difference}
                locale={locale}
                editable={receives && manifest.status === "RECEIVED"}
              />
            ))}
          </ul>
        </Panel>
      )}

      {manifest.status === "RECEIVED" &&
      receives &&
      differences.every((difference) => difference.resolvedAt !== null) ? (
        <ActionForm
          action={closeManifest}
          locale={locale}
          submit={t.close}
          hidden={{ manifestId: manifest.id }}
        />
      ) : null}

      {items.length === 0 ? null : (
        <DataTable
          headers={[t.scan, messages.status, t.recipient, t.city, ...(loading ? [t.remove] : [])]}
        >
          {items.map((item) => (
            <tr key={item.shipmentId} className="hover:bg-slate-50">
              <td className="px-4 py-3">
                <Link
                  href={`/${locale}/shipments/${item.shipmentId}`}
                  className="ltr-isolate font-mono text-sm text-brand hover:underline"
                >
                  {item.trackingNumber}
                </Link>
              </td>
              <td className="px-4 py-3">
                <StatusBadge kind="scan" status={item.scanStatus} locale={locale} />
              </td>
              <td className="px-4 py-3 text-sm">
                <bdi>{item.recipientName}</bdi>
              </td>
              <td className="px-4 py-3 text-sm">
                <bdi>{item.destinationCity ?? "—"}</bdi>
              </td>
              {loading ? (
                <td className="px-4 py-3">
                  <ActionForm
                    action={removeParcel}
                    locale={locale}
                    submit={t.remove}
                    tone="quiet"
                    hidden={{ manifestId: manifest.id, shipmentId: item.shipmentId }}
                  />
                </td>
              ) : null}
            </tr>
          ))}
        </DataTable>
      )}
    </div>
  );
}

async function Departure({ manifest, locale }: { manifest: ManifestSummary; locale: Locale }) {
  const t = translate(CUSTODY, locale);
  const [drivers, vehicles] = await Promise.all([fetchDriverChoices(), fetchVehicleChoices()]);
  return (
    <Panel title={t.send} hint={t.sendHint}>
      <ActionForm
        action={sendManifest}
        locale={locale}
        submit={t.send}
        columns={2}
        hidden={{ manifestId: manifest.id }}
        inputs={[
          {
            name: "vehicleId",
            label: t.vehicle,
            kind: "select",
            options: vehicles,
            defaultValue: manifest.vehicleId ?? "",
            emptyLabel: t.unknownYet,
          },
          {
            name: "driverId",
            label: t.driver,
            kind: "select",
            options: drivers,
            emptyLabel: t.unknownYet,
          },
        ]}
      />
    </Panel>
  );
}

function Receipt({
  manifest,
  items,
  locale,
}: {
  manifest: ManifestSummary;
  items: readonly ManifestItem[];
  locale: Locale;
}) {
  const t = translate(CUSTODY, locale);
  const scanned = items.filter((item) => item.scanStatus === "SCANNED").length;
  const missing = items.length - scanned;
  return (
    <Panel title={t.receive} hint={t.receiveHint}>
      <p className="ltr-isolate text-2xl font-bold tabular-nums">
        {scanned} / {items.length}
      </p>
      <ScanBox scan={receiveParcel.bind(null, locale, manifest.id)} locale={locale} />
      <ActionForm
        action={finishReceipt}
        locale={locale}
        submit={t.finish}
        tone={missing === 0 ? "primary" : "danger"}
        note={missing === 0 ? undefined : `${t.finishNote} ${String(missing)}`}
        hidden={{ manifestId: manifest.id }}
      />
    </Panel>
  );
}

function Difference({
  manifestId,
  difference,
  editable,
  locale,
}: {
  manifestId: string;
  difference: Discrepancy;
  editable: boolean;
  locale: Locale;
}) {
  const t = translate(CUSTODY, locale);
  return (
    <li className="space-y-3 py-3">
      <p className="flex flex-wrap items-center gap-3 text-sm">
        <StatusBadge kind="discrepancy" status={difference.kind} locale={locale} />
        {difference.shipmentId === null ? (
          <span className="ltr-isolate font-mono">{difference.trackingNumber}</span>
        ) : (
          <Link
            href={`/${locale}/shipments/${difference.shipmentId}`}
            className="ltr-isolate font-mono text-brand hover:underline"
          >
            {difference.trackingNumber}
          </Link>
        )}
        {difference.resolutionReason === null ? null : <bdi>{difference.resolutionReason}</bdi>}
      </p>
      {editable && difference.resolvedAt === null ? (
        <ActionForm
          action={explainDifference}
          locale={locale}
          submit={t.explained}
          note={
            difference.kind === "UNEXPECTED" && difference.shipmentId !== null
              ? t.unexpectedNote
              : undefined
          }
          hidden={{ manifestId, trackingNumber: difference.trackingNumber }}
          inputs={[{ name: "reason", label: t.explain, required: true, maxLength: 500 }]}
        />
      ) : null}
    </li>
  );
}
