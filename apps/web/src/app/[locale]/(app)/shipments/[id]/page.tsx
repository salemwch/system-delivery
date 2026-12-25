import Link from "next/link";
import { notFound } from "next/navigation";

import { ActionForm } from "@/components/action-form";
import { AmendmentPanel } from "@/components/amendment-panel";
import { Remarks } from "@/components/remarks";
import { BackLink, Disclosure, Facts, Money, Panel, PrintLink, StatusBadge } from "@/components/ui";
import { amendmentLines } from "@/lib/amendment-lines";
import { COMPLAINTS } from "@/lib/complaint-copy";
import { timezone } from "@/lib/config";
import { inLocale, translate } from "@/lib/copy";
import { offlineSeconds } from "@/lib/dates";
import {
  formatDateTime,
  formatDistance,
  formatDuration,
  formatPlace,
  formatTime,
  formatWeight,
} from "@/lib/format";
import { MESSAGES, toLocale } from "@/lib/i18n";
import type { Locale } from "@/lib/i18n";
import { PRINT_LABELS, labelOf } from "@/lib/labels";
import { P } from "@/lib/permissions";
import { fetchAmendmentsFor } from "@/lib/queries";
import { hasPermission, requireSession } from "@/lib/session";
import { cancelParcel, completeReturn, startReturn } from "@/lib/shipment-actions";
import { SHIPMENTS } from "@/lib/shipment-copy";
import {
  fetchProof,
  fetchShipment,
  fetchShipmentEvents,
  fetchShipmentLegs,
} from "@/lib/shipment-queries";
import type {
  ProofOfDelivery,
  ShipmentDetail,
  ShipmentEvent,
  ShipmentLeg,
} from "@/lib/shipment-queries";

/** A return note printed for a normal delivery hands the driver a docket with no reason on it. */
const RETURNING: readonly string[] = ["RETURN_PENDING", "RETURNED"];
const RETURNABLE: readonly string[] = ["AT_HUB", "ATTEMPT_FAILED"];
/** Nobody holds it yet, so whoever may cancel can do it alone. */
const NOT_COLLECTED: readonly string[] = ["CREATED", "ASSIGNED"];
/** Somebody holds it: cancelling needs the owner's authority. */
const HELD: readonly string[] = [
  "PICKED_UP",
  "AT_HUB",
  "IN_TRANSIT",
  "OUT_FOR_DELIVERY",
  "ATTEMPT_FAILED",
];

/** Nothing about it can change any more. */
const OVER: readonly string[] = ["DELIVERED", "RETURNED", "CANCELLED"];

/** One parcel: where it is, who has it, what happened, and what can still be done. */
export default async function ShipmentDetailPage({
  params,
}: {
  params: Promise<{ locale: string; id: string }>;
}) {
  const { locale: raw, id } = await params;
  const locale = toLocale(raw);
  const t = translate(SHIPMENTS, locale);
  const messages = MESSAGES[locale];
  const tz = timezone();
  const session = await requireSession(locale);
  if (!hasPermission(session, P.SHIPMENT_READ)) {
    notFound();
  }
  const can = (permission: string) => hasPermission(session, permission);

  const [shipment, events, legs, proof, amendments] = await Promise.all([
    fetchShipment(id),
    fetchShipmentEvents(id),
    can(P.ROUTE_READ) ? fetchShipmentLegs(id) : [],
    fetchProof(id),
    fetchAmendmentsFor(id),
  ]);
  const { destination } = shipment;

  return (
    <div className="space-y-6">
      <BackLink href={`/${locale}/shipments`} label={messages.shipments} />

      <div className="flex flex-wrap items-center gap-4">
        <h1 className="ltr-isolate font-mono text-xl font-bold">{shipment.trackingNumber}</h1>
        <StatusBadge kind="shipment" status={shipment.status} locale={locale} />
        {can(P.COMPLAINT_CREATE) ? (
          <Link
            href={`/${locale}/complaints/new?parcel=${shipment.trackingNumber}`}
            className="ms-auto text-sm font-medium text-brand hover:underline"
          >
            {inLocale(COMPLAINTS.raise, locale)}
          </Link>
        ) : null}
      </div>

      {can(P.SHIPMENT_LABEL) ? (
        <div className="flex flex-wrap gap-2">
          <PrintLink href={`/${locale}/labels?ids=${id}`} label={inLocale(PRINT_LABELS, locale)} />
          <PrintLink
            href={`/${locale}/documents/${id}/delivery-note`}
            label={messages.deliveryNote}
          />
          <PrintLink
            href={`/${locale}/documents/${id}/consignment-note`}
            label={messages.consignmentNote}
          />
          {RETURNING.includes(shipment.status) ? (
            <PrintLink
              href={`/${locale}/documents/${id}/return-note`}
              label={messages.returnNote}
            />
          ) : null}
        </div>
      ) : null}

      <div className="grid gap-6 lg:grid-cols-2">
        <Panel title={t.recipient}>
          <p className="text-base font-semibold">
            <bdi>{shipment.recipientName}</bdi>
          </p>
          <p className="flex flex-wrap gap-2">
            <Call phone={shipment.recipientPhone} label={t.call} />
            {shipment.recipientPhoneAlt === null ? null : (
              <Call phone={shipment.recipientPhoneAlt} label={t.call} />
            )}
          </p>
          <p className="text-sm">
            <bdi>{formatPlace(destination.line1 ?? destination.rawInput, destination.city)}</bdi>
          </p>
          {destination.accessNotes === null ? null : (
            <p className="text-sm text-slate-600">
              {t.accessNotes}: <bdi>{destination.accessNotes}</bdi>
            </p>
          )}
          {shipment.trackingUrl === null ? null : (
            <p>
              <PrintLink href={shipment.trackingUrl} label={t.trackingPage} />
            </p>
          )}
        </Panel>

        <Panel title={t.whereNow}>
          <WhereNow shipment={shipment} events={events} legs={legs} locale={locale} />
        </Panel>
      </div>

      <Panel title={t.details}>
        <Facts
          items={[
            {
              label: t.merchant,
              value:
                shipment.merchantId === null ? (
                  <bdi>{shipment.senderName}</bdi>
                ) : (
                  <Link
                    href={`/${locale}/merchants/${shipment.merchantId}`}
                    className="text-brand hover:underline"
                  >
                    <bdi>{shipment.merchantName ?? shipment.senderName}</bdi>
                  </Link>
                ),
            },
            {
              label: t.reference,
              value:
                shipment.externalReference === null ? null : (
                  <span className="ltr-isolate">{shipment.externalReference}</span>
                ),
            },
            {
              label: t.cod,
              value:
                shipment.codAmountMinor === null ? null : shipment.codAmountMinor === "0" ? (
                  "—"
                ) : (
                  <Money
                    minor={shipment.codAmountMinor}
                    currency={shipment.currency}
                    exponent={shipment.currencyExponent}
                    locale={locale}
                  />
                ),
            },
            { label: t.codStatus, value: labelOf("cod", shipment.codStatus, locale) },
            {
              label: t.attempts,
              value: (
                <span className="ltr-isolate">
                  {shipment.attemptCount} / {shipment.maxAttempts}
                </span>
              ),
            },
            {
              label: t.promised,
              value:
                shipment.promisedTo === null
                  ? null
                  : formatDateTime(shipment.promisedTo, locale, tz),
            },
            { label: t.service, value: labelOf("serviceLevel", shipment.serviceLevel, locale) },
            { label: t.boxes, value: String(shipment.parcelCount) },
            {
              label: t.weight,
              value:
                shipment.weightGrams === 0 ? null : (
                  <span className="ltr-isolate">{formatWeight(shipment.weightGrams)}</span>
                ),
            },
            { label: t.createdAt, value: formatDateTime(shipment.createdAt, locale, tz) },
          ]}
        />
      </Panel>

      {proof === null ? null : (
        <Proof shipmentId={id} proof={proof} locale={locale} timeZone={tz} />
      )}

      <Decisions shipment={shipment} can={can} locale={locale} />

      <Panel title={t.history}>
        <ol className="space-y-3 border-s-2 border-slate-200 ps-4">
          {events.map((event) => (
            <HistoryLine key={event.id} event={event} locale={locale} timeZone={tz} />
          ))}
        </ol>
      </Panel>

      <AmendmentPanel
        locale={locale}
        shipmentId={id}
        currency={shipment.currency}
        exponent={shipment.currencyExponent}
        canRequest={!OVER.includes(shipment.status) && can(P.SHIPMENT_UPDATE)}
        canChangeCod={NOT_COLLECTED.includes(shipment.status)}
        appliesImmediately={can(P.SHIPMENT_AMEND_APPROVE)}
        amendments={amendments.map((amendment) => ({
          id: amendment.id,
          status: amendment.status,
          reason: amendment.reason,
          decisionReason: amendment.decisionReason,
          lines: amendmentLines(amendment, locale),
          // Formatted here: a client component has no courier timezone to use.
          at: formatDateTime(amendment.createdAt, locale, tz),
        }))}
      />

      <Remarks subjectType="SHIPMENT" subjectId={id} session={session} locale={locale} />
    </div>
  );
}

function Call({ phone, label }: { phone: string; label: string }) {
  return (
    <a
      href={`tel:${phone}`}
      className="inline-flex min-h-9 items-center gap-2 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm font-medium text-brand transition hover:bg-slate-50"
    >
      {label} <span className="ltr-isolate">{phone}</span>
    </a>
  );
}

/** Who holds it, and the route it is on: the first thing anyone calling asks. */
function WhereNow({
  shipment,
  events,
  legs,
  locale,
}: {
  shipment: ShipmentDetail;
  events: readonly ShipmentEvent[];
  legs: readonly ShipmentLeg[];
  locale: Locale;
}) {
  const t = translate(SHIPMENTS, locale);
  const { currentCustodyType: type, currentCustodyId: holder } = shipment;
  const handover = events.findLast(
    (event) => holder !== null && (event.hubId === holder || event.driverId === holder),
  );
  const name = type === "HUB" ? handover?.hubName : handover?.driverName;
  return (
    <>
      {type === null ? null : (
        <p className="text-sm">
          {t.heldBy} <span className="font-semibold">{labelOf("custodian", type, locale)}</span>
          {name === undefined || name === null ? null : (
            <>
              : <bdi className="font-semibold">{name}</bdi>
            </>
          )}
        </p>
      )}
      <ul className="space-y-2">
        {legs.map((leg) => (
          <li key={leg.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
            <span className="font-medium">{labelOf("leg", leg.legType, locale)}</span>
            <StatusBadge kind="legStatus" status={leg.status} locale={locale} />
            {leg.fromHubName === null && leg.toHubName === null ? null : (
              <span className="text-slate-600">
                <bdi>{leg.fromHubName ?? "—"}</bdi>{" "}
                <span aria-hidden="true" className="inline-block rtl:rotate-180">
                  →
                </span>{" "}
                <bdi>{leg.toHubName ?? labelOf("shipment", "DELIVERED", locale)}</bdi>
              </span>
            )}
            {leg.routeId === null || leg.routeCode === null ? null : (
              <Link
                href={`/${locale}/dispatch/${leg.routeId}`}
                className="ltr-isolate font-mono text-xs text-brand hover:underline"
              >
                {leg.routeCode}
              </Link>
            )}
            {leg.driverName === null ? null : <bdi>{leg.driverName}</bdi>}
            {leg.stopSequence === null ? null : (
              <span className="text-slate-600">
                {t.stop} {leg.stopSequence + 1}
              </span>
            )}
          </li>
        ))}
      </ul>
    </>
  );
}

function HistoryLine({
  event,
  locale,
  timeZone,
}: {
  event: ShipmentEvent;
  locale: Locale;
  timeZone: string;
}) {
  const t = translate(SHIPMENTS, locale);
  const offline = offlineSeconds(event.occurredAt, event.recordedAt);
  const who = event.driverName ?? event.hubName;
  return (
    <li className="relative">
      <span
        aria-hidden="true"
        className="absolute -start-[21px] top-1.5 size-2.5 rounded-full border-2 border-white bg-brand"
      />
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <StatusBadge kind="shipmentEvent" status={event.eventType} locale={locale} />
        <span className="text-xs text-slate-500">
          {formatDateTime(event.occurredAt, locale, timeZone)}
        </span>
        {who === null ? null : <bdi className="text-sm">{who}</bdi>}
        {offline === null ? null : (
          <span className="text-xs font-medium text-amber-800">
            {t.synced} <span className="ltr-isolate">{formatTime(event.recordedAt, timeZone)}</span>{" "}
            ({t.offline} <span className="ltr-isolate">{formatDuration(offline)}</span>)
          </span>
        )}
      </div>
      {event.reasonCode === null ? null : (
        <p className="mt-1 text-sm text-slate-700">
          <bdi>{event.reasonLabels?.[locale] ?? event.reasonCode}</bdi>
        </p>
      )}
    </li>
  );
}

function Proof({
  shipmentId,
  proof,
  locale,
  timeZone,
}: {
  shipmentId: string;
  proof: ProofOfDelivery;
  locale: Locale;
  timeZone: string;
}) {
  const t = translate(SHIPMENTS, locale);
  return (
    <Panel title={t.proof}>
      <Facts
        items={[
          {
            label: t.receivedBy,
            value: (
              <bdi>
                {proof.recipientName}
                {proof.recipientRelationship === null ? "" : ` (${proof.recipientRelationship})`}
              </bdi>
            ),
          },
          { label: t.proofType, value: labelOf("pod", proof.podType, locale) },
          { label: t.capturedAt, value: formatDateTime(proof.capturedAt, locale, timeZone) },
          {
            label: t.distance,
            value:
              proof.distanceFromDestinationM === null ? null : (
                <span className="ltr-isolate">
                  {proof.distanceFromDestinationM < 1000
                    ? `${String(proof.distanceFromDestinationM)} m`
                    : formatDistance(proof.distanceFromDestinationM)}
                </span>
              ),
          },
        ]}
      />
      <div className="flex flex-wrap gap-4">
        {proof.media.map((media) => {
          const label = media.purpose === "POD_SIGNATURE" ? t.signature : t.photo;
          const href = `/${locale}/shipments/${shipmentId}/proof/${media.id}`;
          return (
            <figure key={media.id} className="space-y-1">
              {media.status === "AVAILABLE" ? (
                <a href={href} target="_blank" rel="noopener">
                  {/* Proxied, private and never cached: next/image would store a copy of it. */}
                  <img
                    src={href}
                    alt={label}
                    className="h-40 rounded-lg border border-slate-200 bg-white object-contain"
                  />
                </a>
              ) : (
                <p className="max-w-56 rounded-lg border border-dashed border-slate-300 p-4 text-sm text-slate-600">
                  {media.status === "REJECTED" ? t.imageRefused : t.imagePending}
                </p>
              )}
              <figcaption className="text-xs text-slate-500">{label}</figcaption>
            </figure>
          );
        })}
      </div>
    </Panel>
  );
}

/** What may still be decided, for whoever may decide it. Nothing at all once it is over. */
function Decisions({
  shipment: { id, status },
  can,
  locale,
}: {
  shipment: ShipmentDetail;
  can: (permission: string) => boolean;
  locale: Locale;
}) {
  const t = translate(SHIPMENTS, locale);
  const reason = { name: "reason", label: t.reason, required: true, maxLength: 500 };
  const mayReturn = RETURNABLE.includes(status) && can(P.SHIPMENT_UPDATE);
  const mayClose = status === "RETURN_PENDING" && can(P.SHIPMENT_DELIVER);
  const mayCancel =
    can(P.SHIPMENT_CANCEL) &&
    (NOT_COLLECTED.includes(status) || (HELD.includes(status) && can(P.SHIPMENT_OVERRIDE)));
  if (!mayReturn && !mayClose && !mayCancel) {
    return null;
  }
  return (
    <Panel title={t.actions}>
      <div className="flex flex-wrap items-start gap-3">
        {mayReturn ? (
          <Disclosure label={t.startReturn}>
            <ActionForm
              action={startReturn}
              locale={locale}
              submit={t.startReturn}
              note={t.startReturnNote}
              hidden={{ shipmentId: id }}
              inputs={[reason]}
            />
          </Disclosure>
        ) : null}
        {mayClose ? (
          <Disclosure label={t.completeReturn}>
            <ActionForm
              action={completeReturn}
              locale={locale}
              submit={t.completeReturn}
              hidden={{ shipmentId: id }}
              inputs={[{ name: "receivedByName", label: t.returnReceivedBy, maxLength: 200 }]}
            />
          </Disclosure>
        ) : null}
        {mayCancel ? (
          <Disclosure label={t.cancel}>
            <ActionForm
              action={cancelParcel}
              locale={locale}
              submit={t.cancel}
              tone="danger"
              note={t.cancelNote}
              hidden={{ shipmentId: id }}
              inputs={[reason]}
            />
          </Disclosure>
        ) : null}
      </div>
    </Panel>
  );
}
