import Link from "next/link";
import { notFound } from "next/navigation";

import { ActionForm } from "@/components/action-form";
import { ScanBox } from "@/components/scan-box";
import { BackLink, DataTable, Disclosure, Facts, Panel, StatusBadge } from "@/components/ui";
import { timezone } from "@/lib/config";
import { translate } from "@/lib/copy";
import { formatDateTime } from "@/lib/format";
import { MESSAGES, toLocale } from "@/lib/i18n";
import type { Locale } from "@/lib/i18n";
import { labelOf, optionsOf } from "@/lib/labels";
import { P } from "@/lib/permissions";
import {
  assignPickup,
  cancelPickup,
  collectPickup,
  movePickup,
  scanPickupParcel,
} from "@/lib/pickup-actions";
import { PICKUPS } from "@/lib/pickup-copy";
import { fetchPickup, fetchPickupParcels } from "@/lib/pickup-queries";
import type { Pickup, PickupParcels } from "@/lib/pickup-queries";
import { fetchDriverChoices } from "@/lib/queries";
import type { Choice } from "@/lib/queries";
import { hasPermission, requireSession } from "@/lib/session";

/** Once the parcels have left the merchant, taking them back is a return, not a cancellation. */
const CANCELLABLE: readonly string[] = ["REQUESTED", "ACCEPTED", "ASSIGNED"];

/** One collection: who goes, what they brought back, and what comes next. */
export default async function PickupPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string; id: string }>;
  searchParams: Promise<{ created?: string }>;
}) {
  const { locale: raw, id } = await params;
  const locale = toLocale(raw);
  const t = translate(PICKUPS, locale);
  const tz = timezone();
  const session = await requireSession(locale);
  if (!hasPermission(session, P.PICKUP_READ)) {
    notFound();
  }
  const can = (permission: string) => hasPermission(session, permission);
  const sends = can(P.PICKUP_ASSIGN) && can(P.DRIVER_READ);

  const [pickup, parcels, drivers, query] = await Promise.all([
    fetchPickup(id),
    fetchPickupParcels(id),
    sends ? fetchDriverChoices() : [],
    searchParams,
  ]);
  const at = (instant: string | null) =>
    instant === null ? null : formatDateTime(instant, locale, tz);

  return (
    <div className="max-w-5xl space-y-6">
      <BackLink href={`/${locale}/pickups`} label={t.back} />
      <div className="flex flex-wrap items-center gap-4">
        <h1 className="ltr-isolate font-mono text-xl font-bold">{pickup.code}</h1>
        <StatusBadge kind="pickup" status={pickup.status} locale={locale} />
      </div>
      {query.created === undefined || pickup.status !== "REQUESTED" ? null : (
        <p role="status" className="text-sm font-medium text-emerald-800">
          {t.created}
        </p>
      )}

      <div className="rounded-xl border border-slate-200 bg-white p-4">
        <Facts
          items={[
            {
              label: t.merchant,
              value: can(P.MERCHANT_READ) ? (
                <Link
                  href={`/${locale}/merchants/${pickup.merchantId}`}
                  className="text-brand hover:underline"
                >
                  <bdi>{pickup.merchantName ?? "—"}</bdi>
                </Link>
              ) : (
                <bdi>{pickup.merchantName ?? "—"}</bdi>
              ),
            },
            { label: t.address, value: <bdi>{pickup.pickupAddress ?? "—"}</bdi> },
            {
              label: t.contact,
              value: (
                <>
                  <bdi>{pickup.contactName}</bdi>{" "}
                  <a
                    href={`tel:${pickup.contactPhone}`}
                    className="ltr-isolate text-brand hover:underline"
                  >
                    {pickup.contactPhone}
                  </a>
                </>
              ),
            },
            {
              label: t.window,
              value: `${at(pickup.requestedWindowFrom) ?? ""} – ${at(pickup.requestedWindowTo) ?? ""}`,
            },
            { label: t.collector, value: <bdi>{pickup.collectorName ?? t.nobodyYet}</bdi> },
            { label: t.requestedAt, value: at(pickup.requestedAt) },
            { label: t.assignedAt, value: at(pickup.assignedAt) },
            { label: t.collectedAt, value: at(pickup.collectedAt) },
            { label: t.completedAt, value: at(pickup.completedAt) },
            {
              label: t.outcome,
              value:
                pickup.outcomeReason === null
                  ? null
                  : labelOf("pickupOutcome", pickup.outcomeReason, locale),
            },
            {
              label: t.cancelledBecause,
              value:
                pickup.cancellationReason === null ? null : <bdi>{pickup.cancellationReason}</bdi>,
            },
            { label: t.notes, value: pickup.notes === null ? null : <bdi>{pickup.notes}</bdi> },
          ]}
        />
      </div>

      <NextStep
        pickup={pickup}
        parcels={parcels}
        drivers={drivers}
        can={can}
        mine={pickup.assignedDriverId === session.userId}
        locale={locale}
      />

      <Parcels parcels={parcels} locale={locale} timeZone={tz} />

      {CANCELLABLE.includes(pickup.status) && can(P.PICKUP_ACCEPT) ? (
        <Disclosure label={t.cancel}>
          <div className="max-w-xl">
            <ActionForm
              action={cancelPickup}
              locale={locale}
              submit={t.cancel}
              tone="danger"
              hidden={{ pickupId: id }}
              inputs={[
                {
                  name: "reason",
                  label: t.cancelReason,
                  kind: "textarea",
                  required: true,
                  maxLength: 500,
                },
              ]}
            />
          </div>
        </Disclosure>
      ) : null}
    </div>
  );
}

/** What the person looking at it can do now, and nothing the API would refuse. */
function NextStep({
  pickup,
  parcels,
  drivers,
  can,
  mine,
  locale,
}: {
  pickup: Pickup;
  parcels: PickupParcels;
  drivers: readonly Choice[];
  can: (permission: string) => boolean;
  /** Whoever is signed in is the one going. Only they may scan. */
  mine: boolean;
  locale: Locale;
}) {
  const t = translate(PICKUPS, locale);
  const hidden = { pickupId: pickup.id };
  const send = (submit: string, note?: string) => (
    <ActionForm
      action={assignPickup}
      locale={locale}
      submit={submit}
      note={note}
      hidden={hidden}
      inputs={[
        {
          name: "driverId",
          label: t.driver,
          kind: "select",
          required: true,
          options: drivers,
          emptyLabel: t.chooseDriver,
        },
      ]}
    />
  );

  if (pickup.status === "REQUESTED" && can(P.PICKUP_ACCEPT)) {
    return (
      <Panel title={t.next} hint={t.acceptNote}>
        <ActionForm
          action={movePickup}
          locale={locale}
          submit={t.accept}
          hidden={{ ...hidden, to: "accept" }}
        />
      </Panel>
    );
  }
  if (pickup.status === "ACCEPTED" && (can(P.PICKUP_ASSIGN) || can(P.PICKUP_CLAIM))) {
    return (
      <Panel title={t.next}>
        <div className="max-w-xl space-y-6">
          {can(P.PICKUP_ASSIGN) ? send(t.assign) : null}
          {can(P.PICKUP_CLAIM) ? (
            <ActionForm
              action={movePickup}
              locale={locale}
              submit={t.claim}
              tone={can(P.PICKUP_ASSIGN) ? "quiet" : "primary"}
              hidden={{ ...hidden, to: "claim" }}
            />
          ) : null}
        </div>
      </Panel>
    );
  }
  if (pickup.status === "ASSIGNED" && mine) {
    return (
      <Panel title={t.scanTitle} hint={t.scanHint}>
        <ScanBox scan={scanPickupParcel.bind(null, locale, pickup.id)} locale={locale} />
        <Disclosure label={t.finish}>
          <div className="max-w-xl">
            <ActionForm
              action={collectPickup}
              locale={locale}
              submit={t.finish}
              note={t.finishNote}
              hidden={hidden}
              inputs={[
                ...(parcels.summary.scanned > 0
                  ? []
                  : [
                      {
                        name: "outcomeReason",
                        label: t.emptyReason,
                        kind: "select",
                        required: true,
                        options: optionsOf("pickupOutcome", locale),
                        emptyLabel: "—",
                      } as const,
                    ]),
                { name: "notes", label: t.notes, kind: "textarea", maxLength: 2000 },
              ]}
            />
          </div>
        </Disclosure>
      </Panel>
    );
  }
  if (pickup.status === "ASSIGNED") {
    return (
      <Panel title={t.next} hint={t.waiting}>
        {can(P.PICKUP_ASSIGN) && parcels.summary.scanned === 0 ? (
          <Disclosure label={t.reassign}>
            <div className="max-w-xl">{send(t.reassign, t.reassignNote)}</div>
          </Disclosure>
        ) : null}
      </Panel>
    );
  }
  if (pickup.status === "COLLECTED" && can(P.PICKUP_COLLECT)) {
    return (
      <Panel title={t.next} hint={t.arrivedNote}>
        <ActionForm
          action={movePickup}
          locale={locale}
          submit={t.arrived}
          hidden={{ ...hidden, to: "complete" }}
        />
      </Panel>
    );
  }
  return null;
}

function Parcels({
  parcels: { data, summary },
  locale,
  timeZone,
}: {
  parcels: PickupParcels;
  locale: Locale;
  timeZone: string;
}) {
  const t = translate(PICKUPS, locale);
  const messages = MESSAGES[locale];
  return (
    <section className="space-y-3">
      <h2 className="text-lg font-semibold">{t.parcels}</h2>
      <p className="flex flex-wrap gap-x-6 gap-y-1 text-sm text-slate-700">
        {(
          [
            [t.expected, summary.total],
            [t.scanned, summary.scanned],
            [t.missing, summary.missing],
          ] as const
        ).map(([label, count]) => (
          <span key={label}>
            {label}: <strong className="tabular-nums">{count}</strong>
          </span>
        ))}
      </p>
      {data.length === 0 ? (
        <p className="text-sm text-slate-600">{t.noParcels}</p>
      ) : (
        <DataTable headers={[t.parcelNumber, messages.status, t.scannedAt]}>
          {data.map((parcel) => (
            <tr key={parcel.shipmentId}>
              <td className="px-4 py-3">
                <Link
                  href={`/${locale}/shipments/${parcel.shipmentId}`}
                  className="ltr-isolate font-mono text-sm text-brand hover:underline"
                >
                  {parcel.trackingNumber}
                </Link>
              </td>
              <td className="px-4 py-3">
                <StatusBadge kind="scan" status={parcel.scanStatus} locale={locale} />
              </td>
              <td className="px-4 py-3 text-sm text-slate-600">
                {parcel.scannedAt === null
                  ? "—"
                  : formatDateTime(parcel.scannedAt, locale, timeZone)}
              </td>
            </tr>
          ))}
        </DataTable>
      )}
    </section>
  );
}
