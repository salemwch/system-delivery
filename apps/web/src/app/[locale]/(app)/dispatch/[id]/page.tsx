import Link from "next/link";

import { ActionForm } from "@/components/action-form";
import { RouteDelay, RouteProgress } from "@/components/route-progress";
import { StopOrder } from "@/components/stop-order";
import {
  BackLink,
  Disclosure,
  EmptyState,
  Facts,
  LINK_BUTTON_CLASS,
  Money,
  Panel,
  StatusBadge,
} from "@/components/ui";
import { timezone } from "@/lib/config";
import { translate } from "@/lib/copy";
import {
  cancelRoute,
  completeRoute,
  optimizeRoute,
  publishRoute,
  removeStop,
  skipStop,
  startRoute,
  updateRoute,
} from "@/lib/dispatch-actions";
import { DISPATCH } from "@/lib/dispatch-copy";
import { fetchRoute, fetchRouteChoices, fetchRouteManifest } from "@/lib/dispatch-queries";
import type { RouteDetail, RouteStop } from "@/lib/dispatch-queries";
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
import { labelOf } from "@/lib/labels";
import { P } from "@/lib/permissions";
import { hasPermission, requireSession } from "@/lib/session";

const OPEN_STOPS = ["PENDING", "ARRIVED"];

/** One route: prepared while a draft, followed once published. */
export default async function RouteDetailPage({
  params,
}: {
  params: Promise<{ locale: string; id: string }>;
}) {
  const { locale: raw, id } = await params;
  const locale = toLocale(raw);
  const t = translate(DISPATCH, locale);
  const tz = timezone();
  const session = await requireSession(locale);
  const [route, manifest] = await Promise.all([fetchRoute(id), fetchRouteManifest(id)]);

  const draft = route.status === "DRAFT" && hasPermission(session, P.ROUTE_CREATE);
  const running = route.status === "PUBLISHED" || route.status === "IN_PROGRESS";
  const mayRun = running && hasPermission(session, P.ROUTE_PUBLISH);
  const { stops } = manifest;
  const { capacity } = route.load;
  const at = (iso: string | null) => (iso === null ? null : formatDateTime(iso, locale, tz));

  return (
    <div className="space-y-6">
      <BackLink href={`/${locale}/dispatch?day=${route.plannedDate}`} label={t.board} />

      <div className="flex flex-wrap items-center gap-4">
        <h1 className="ltr-isolate font-mono text-xl font-bold">{route.code}</h1>
        <StatusBadge kind="route" status={route.status} locale={locale} />
        <RouteDelay minutes={route.delayMinutes} locale={locale} />
        {/* The driver signs for it, so the API refuses one with no driver named. */}
        {route.driverId === null ? null : (
          <a
            href={`/${locale}/notes/distribution/${route.id}`}
            target="_blank"
            rel="noopener"
            className={LINK_BUTTON_CLASS}
          >
            {MESSAGES[locale].distributionNote}
          </a>
        )}
      </div>

      {stops.length === 0 ? null : <RouteProgress progress={route.progress} locale={locale} />}

      <Panel title={MESSAGES[locale].details}>
        <Facts
          items={[
            { label: t.driver, value: route.driverName ?? t.noDriverYet },
            {
              label: t.vehicle,
              value: <span className="ltr-isolate">{route.vehiclePlate ?? "—"}</span>,
            },
            { label: t.startHub, value: route.startHubName ?? "—" },
            {
              label: t.day,
              value: <span className="ltr-isolate">{route.plannedDate}</span>,
            },
            { label: t.startsAt, value: at(route.plannedStartAt) },
            { label: t.leftAt, value: at(route.actualStartAt) },
            { label: t.finishedAt, value: at(route.actualEndAt) },
            {
              label: t.distance,
              value: (
                <span className="ltr-isolate">
                  {formatDistance(route.actualDistanceM ?? route.plannedDistanceM)}
                </span>
              ),
            },
            {
              label: t.duration,
              value: (
                <span className="ltr-isolate">
                  {formatDuration(route.actualDurationS ?? route.plannedDurationS)}
                </span>
              ),
            },
            {
              label: t.capacity,
              value: (
                <span className="ltr-isolate">
                  {route.load.parcels}
                  {capacity?.parcels === null || capacity === null
                    ? ""
                    : ` / ${String(capacity.parcels)}`}{" "}
                  ({formatWeight(route.load.weightGrams)})
                </span>
              ),
            },
            {
              label: t.toCollect,
              value:
                manifest.summary.codExpected === undefined
                  ? null
                  : manifest.summary.codExpected.map((cod) => (
                      <Money
                        key={cod.currency}
                        minor={cod.amountMinor}
                        currency={cod.currency}
                        exponent={cod.currencyExponent}
                        locale={locale}
                      />
                    )),
            },
            { label: t.cancelledBecause, value: route.cancelReason },
          ]}
        />
      </Panel>

      {draft ? <Preparation route={route} hasStops={stops.length > 0} locale={locale} /> : null}
      {mayRun ? (
        <Running
          route={route}
          allDone={stops.every((stop) => !OPEN_STOPS.includes(stop.status))}
          locale={locale}
        />
      ) : null}

      <Panel title={t.stopsTitle}>
        {stops.length === 0 ? (
          <EmptyState>{t.emptyRoute}</EmptyState>
        ) : draft ? (
          <StopOrder
            // The list on screen is the one it was loaded with: reload it with a new one.
            key={stops.map((stop) => stop.id).join()}
            routeId={route.id}
            locale={locale}
            stops={stops.map((stop) => ({
              id: stop.id,
              content: (
                <StopLine stop={stop} locale={locale}>
                  <ActionForm
                    action={removeStop}
                    locale={locale}
                    submit={t.removeStop}
                    tone="quiet"
                    hidden={{ routeId: route.id, stopId: stop.id }}
                  />
                </StopLine>
              ),
            }))}
          />
        ) : (
          <ol className="divide-y divide-slate-100">
            {stops.map((stop, index) => (
              <li key={stop.id} className="flex gap-3 py-3">
                <span className="w-9 pt-0.5 text-center text-xs font-bold tabular-nums text-slate-600">
                  {index + 1}
                </span>
                <div className="min-w-0 flex-1">
                  <StopLine stop={stop} locale={locale}>
                    {mayRun && OPEN_STOPS.includes(stop.status) ? (
                      <Disclosure label={t.skip}>
                        <ActionForm
                          action={skipStop}
                          locale={locale}
                          submit={t.skip}
                          tone="danger"
                          hidden={{ routeId: route.id, stopId: stop.id }}
                          inputs={[
                            { name: "reason", label: t.reason, required: true, maxLength: 500 },
                          ]}
                        />
                      </Disclosure>
                    ) : null}
                  </StopLine>
                </div>
              </li>
            ))}
          </ol>
        )}
      </Panel>
    </div>
  );
}

function StopLine({
  stop,
  locale,
  children,
}: {
  stop: RouteStop;
  locale: Locale;
  children?: React.ReactNode;
}) {
  const t = translate(DISPATCH, locale);
  const tz = timezone();
  return (
    <div className="space-y-2">
      <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
        <bdi className="font-medium text-slate-900">
          {formatPlace(stop.address?.line1 ?? null, stop.address?.city ?? null)}
        </bdi>
        <StatusBadge kind="stop" status={stop.status} locale={locale} />
        {stop.type === "DELIVERY" ? null : (
          <span className="text-xs text-slate-600">{labelOf("stopType", stop.type, locale)}</span>
        )}
        {stop.plannedArrivalAt === null ? null : (
          <span className="text-xs text-slate-600">
            {t.planned} <span className="ltr-isolate">{formatTime(stop.plannedArrivalAt, tz)}</span>
          </span>
        )}
        {stop.actualArrivalAt === null ? null : (
          <span className="text-xs text-slate-600">
            {t.arrived} <span className="ltr-isolate">{formatTime(stop.actualArrivalAt, tz)}</span>
          </span>
        )}
      </p>
      {stop.address?.accessNotes ? (
        <p className="text-xs text-slate-600">
          {t.accessNotes}: <bdi>{stop.address.accessNotes}</bdi>
        </p>
      ) : null}
      {stop.failureReason === null ? null : (
        <p className="text-sm text-amber-800">
          {labelOf("stopReason", stop.failureReason, locale)}
        </p>
      )}
      <ul className="space-y-1">
        {stop.shipments.map((shipment) => (
          <li key={shipment.shipmentId} className="flex flex-wrap items-center gap-x-3 text-sm">
            <Link
              href={`/${locale}/shipments/${shipment.shipmentId}`}
              className="ltr-isolate font-mono text-xs text-brand hover:underline"
            >
              {shipment.trackingNumber}
            </Link>
            <StatusBadge kind="shipment" status={shipment.status} locale={locale} />
            <bdi>{shipment.recipientName}</bdi>
            <a
              href={`tel:${shipment.recipientPhone}`}
              className="ltr-isolate text-brand hover:underline"
            >
              {shipment.recipientPhone}
            </a>
            {shipment.cod === undefined || shipment.cod.amountMinor === "0" ? null : (
              <Money
                minor={shipment.cod.amountMinor}
                currency={shipment.cod.currency}
                exponent={shipment.cod.currencyExponent}
                locale={locale}
              />
            )}
          </li>
        ))}
      </ul>
      {children}
    </div>
  );
}

/** Everything done to a draft: who drives, the order, then sending it. */
async function Preparation({
  route,
  hasStops,
  locale,
}: {
  route: RouteDetail;
  hasStops: boolean;
  locale: Locale;
}) {
  const t = translate(DISPATCH, locale);
  const choices = await fetchRouteChoices();
  const hidden = { routeId: route.id };
  return (
    <div className="grid items-start gap-6 lg:grid-cols-2">
      <Panel title={t.plan}>
        <ActionForm
          action={updateRoute}
          locale={locale}
          submit={t.save}
          done={t.saved}
          columns={2}
          hidden={{ ...hidden, plannedDate: route.plannedDate }}
          inputs={[
            {
              name: "driverId",
              label: t.driver,
              kind: "select",
              options: choices.drivers,
              emptyLabel: t.noDriverYet,
              defaultValue: route.driverId ?? "",
            },
            {
              name: "vehicleId",
              label: t.vehicle,
              kind: "select",
              options: choices.vehicles,
              emptyLabel: "—",
              defaultValue: route.vehicleId ?? "",
            },
            {
              name: "startHubId",
              label: t.startHub,
              kind: "select",
              options: choices.hubs,
              emptyLabel: "—",
              defaultValue: route.startHubId ?? "",
            },
            {
              name: "startsAt",
              label: t.startsAt,
              kind: "time",
              defaultValue:
                route.plannedStartAt === null ? "" : formatTime(route.plannedStartAt, timezone()),
            },
          ]}
        />
      </Panel>
      <Panel title={t.publish} hint={t.publishNote}>
        {hasStops ? (
          <div className="flex flex-wrap items-start gap-3">
            <ActionForm
              action={optimizeRoute}
              locale={locale}
              submit={t.optimize}
              tone="quiet"
              done={t.optimized}
              hidden={hidden}
            />
            <ActionForm action={publishRoute} locale={locale} submit={t.publish} hidden={hidden} />
          </div>
        ) : null}
        <Cancel route={route} locale={locale} />
      </Panel>
    </div>
  );
}

function Running({
  route,
  allDone,
  locale,
}: {
  route: RouteDetail;
  allDone: boolean;
  locale: Locale;
}) {
  const t = translate(DISPATCH, locale);
  const hidden = { routeId: route.id };
  return (
    <div className="flex flex-wrap items-start gap-3">
      {route.status === "PUBLISHED" ? (
        <Disclosure label={t.start}>
          <ActionForm
            action={startRoute}
            locale={locale}
            submit={t.start}
            note={t.startNote}
            hidden={hidden}
          />
        </Disclosure>
      ) : null}
      {route.status === "IN_PROGRESS" && allDone ? (
        <ActionForm action={completeRoute} locale={locale} submit={t.complete} hidden={hidden} />
      ) : null}
      <Cancel route={route} locale={locale} />
    </div>
  );
}

function Cancel({ route, locale }: { route: RouteDetail; locale: Locale }) {
  const t = translate(DISPATCH, locale);
  return (
    <Disclosure label={t.cancelRoute}>
      <ActionForm
        action={cancelRoute}
        locale={locale}
        submit={t.cancelRoute}
        tone="danger"
        note={t.cancelRouteNote}
        hidden={{ routeId: route.id }}
        inputs={[{ name: "reason", label: t.reason, required: true, maxLength: 500 }]}
      />
    </Disclosure>
  );
}
