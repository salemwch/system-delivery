import Link from "next/link";

import { ExceptionList } from "@/components/exception-list";
import { LiveMap } from "@/components/live-map";
import { QueuePlanner } from "@/components/queue-planner";
import { RouteDelay, RouteProgress } from "@/components/route-progress";
import {
  EmptyState,
  INPUT_CLASS,
  LINK_BUTTON_CLASS,
  NextPage,
  PageHeader,
  Panel,
  StatCard,
  StatusBadge,
  Tabs,
} from "@/components/ui";
import { mapStyleUrl, timezone } from "@/lib/config";
import { translate } from "@/lib/copy";
import { dayIn, toDay } from "@/lib/dates";
import { DISPATCH } from "@/lib/dispatch-copy";
import {
  fetchDispatchMap,
  fetchDispatchOverview,
  fetchExceptions,
  fetchLivePositions,
  fetchRouteChoices,
  fetchRoutes,
  fetchWorkQueue,
} from "@/lib/dispatch-queries";
import type { RouteSummary } from "@/lib/dispatch-queries";
import { toLocale } from "@/lib/i18n";
import type { Locale } from "@/lib/i18n";
import { P } from "@/lib/permissions";
import { hasPermission, requireSession } from "@/lib/session";

const STAGES = ["READY", "NOT_COLLECTED", "IN_TRANSIT"] as const;
const ALL_STAGES = "ALL";
const STAGE_COUNTS = {
  READY: "ready",
  NOT_COLLECTED: "notCollected",
  IN_TRANSIT: "inTransit",
} as const;

interface BoardQuery {
  readonly day?: string;
  readonly stage?: string;
  readonly hubId?: string;
  readonly city?: string;
  readonly q?: string;
  readonly needsReview?: string;
  readonly cursor?: string;
}

/**
 * The dispatcher's board (docs/08 §4.2): what went wrong first, then what is
 * waiting beside the day's routes. Someone who may read routes but not plan
 * them, a hub operator, sees the routes alone.
 */
export default async function DispatchPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<BoardQuery>;
}) {
  const { locale: raw } = await params;
  const locale = toLocale(raw);
  const t = translate(DISPATCH, locale);
  const query = await searchParams;
  const tz = timezone();
  const day = toDay(query.day) ?? dayIn(tz);
  const session = await requireSession(locale);
  const base = `/${locale}/dispatch`;

  if (!hasPermission(session, P.ROUTE_CREATE)) {
    const routes = await fetchRoutes({ plannedDate: day }, undefined, 100);
    return (
      <div className="space-y-4">
        <PageHeader title={t.board}>
          <DayPicker day={day} locale={locale} />
        </PageHeader>
        <DayRoutes routes={routes.data} locale={locale} />
      </div>
    );
  }

  // What can leave today, unless another stage or all of them were asked for.
  const stage =
    query.stage === ALL_STAGES
      ? ALL_STAGES
      : (STAGES.find((value) => value === query.stage) ?? "READY");
  const filters: Record<string, string> = {
    ...filled("hubId", query.hubId),
    ...filled("city", query.city),
    // The API refuses a one-letter search: it would match everyone.
    ...((query.q ?? "").trim().length < 2 ? {} : filled("q", query.q)),
    ...(query.needsReview === "true" ? { needsReview: "true" } : {}),
  };
  const [overview, waiting, exceptions, routes, choices, places, positions] = await Promise.all([
    fetchDispatchOverview(),
    fetchWorkQueue(query.cursor, { ...(stage === ALL_STAGES ? {} : { stage }), ...filters }),
    fetchExceptions("OPEN", undefined, 5),
    fetchRoutes({ plannedDate: day }, undefined, 100),
    fetchRouteChoices(),
    fetchDispatchMap(day),
    hasPermission(session, P.DRIVER_LOCATION_LIVE) ? fetchLivePositions() : null,
  ]);
  const link = (change: Record<string, string>) =>
    `${base}?${new URLSearchParams({ day, stage, ...filters, ...change }).toString()}`;

  return (
    <div className="space-y-4">
      <PageHeader title={t.board}>
        <DayPicker day={day} locale={locale} />
      </PageHeader>

      <Panel title={`${t.exceptions} (${String(overview.openExceptions)})`}>
        {exceptions.data.length === 0 ? (
          <p className="text-sm text-slate-600">{t.noExceptions}</p>
        ) : (
          <>
            <ExceptionList exceptions={exceptions.data} locale={locale} />
            {exceptions.cursor === null ? null : (
              <Link href={`${base}/exceptions`} className="text-sm text-brand hover:underline">
                {t.seeAll}
              </Link>
            )}
          </>
        )}
      </Panel>

      <div className="grid gap-4 sm:grid-cols-3">
        <StatCard
          label={t.lateRoutes}
          value={overview.lateRoutes}
          tone={overview.lateRoutes === 0 ? "plain" : "attention"}
        />
        <StatCard
          label={t.outWithoutRoute}
          value={overview.outWithoutRoute}
          tone={overview.outWithoutRoute === 0 ? "plain" : "attention"}
        />
        <StatCard
          label={t.addressesToCheck}
          value={overview.addressesToCheck}
          href={
            overview.addressesToCheck === 0
              ? undefined
              : link({ stage: ALL_STAGES, needsReview: "true" })
          }
          tone={overview.addressesToCheck === 0 ? "plain" : "attention"}
        />
      </div>

      <LiveMap
        places={places}
        positions={positions}
        driverNames={Object.fromEntries(choices.drivers.map((d) => [d.value, d.label]))}
        styleUrl={mapStyleUrl()}
        locale={locale}
        timeZone={tz}
      />

      <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <section className="space-y-3">
          <h2 className="text-lg font-semibold">{t.toPlan}</h2>
          <Tabs
            tabs={[
              ...STAGES.map((value) => ({
                label: `${t[value]} (${String(overview[STAGE_COUNTS[value]])})`,
                href: link({ stage: value }),
                active: value === stage,
              })),
              {
                label: t.all,
                href: link({ stage: ALL_STAGES }),
                active: stage === ALL_STAGES,
              },
            ]}
          />
          <form className="grid items-end gap-3 sm:grid-cols-[2fr_1fr_1fr_auto]">
            <input type="hidden" name="day" value={day} />
            <input type="hidden" name="stage" value={stage} />
            <input
              type="search"
              name="q"
              defaultValue={query.q}
              placeholder={t.search}
              aria-label={t.search}
              className={INPUT_CLASS}
            />
            <select
              name="hubId"
              defaultValue={query.hubId ?? ""}
              aria-label={t.hub}
              className={INPUT_CLASS}
            >
              <option value="">
                {t.hub}: {t.all}
              </option>
              {choices.hubs.map((hub) => (
                <option key={hub.value} value={hub.value}>
                  {hub.label}
                </option>
              ))}
            </select>
            <input
              name="city"
              defaultValue={query.city}
              placeholder={t.city}
              aria-label={t.city}
              className={INPUT_CLASS}
            />
            <button type="submit" className={LINK_BUTTON_CLASS}>
              {t.apply}
            </button>
            <label className="inline-flex items-center gap-2 text-sm sm:col-span-4">
              <input
                type="checkbox"
                name="needsReview"
                value="true"
                defaultChecked={query.needsReview === "true"}
                className="size-4 accent-brand"
              />
              {t.onlyReview}
            </label>
          </form>

          {waiting.data.length === 0 ? (
            <EmptyState>{t.queueEmpty}</EmptyState>
          ) : (
            <QueuePlanner
              parcels={waiting.data}
              day={day}
              choices={choices}
              locale={locale}
              timeZone={tz}
            />
          )}
          <NextPage
            cursor={waiting.cursor}
            base={base}
            query={{ day, stage, ...filters }}
            locale={locale}
          />
        </section>

        <DayRoutes routes={routes.data} locale={locale} />
      </div>
    </div>
  );
}

function filled(key: string, value: string | undefined): Record<string, string> {
  const text = value?.trim() ?? "";
  return text === "" ? {} : { [key]: text };
}

function DayPicker({ day, locale }: { day: string; locale: Locale }) {
  const t = translate(DISPATCH, locale);
  return (
    <form className="flex items-center gap-2">
      <input
        type="date"
        name="day"
        defaultValue={day}
        required
        aria-label={t.day}
        className={INPUT_CLASS}
      />
      <button type="submit" className={LINK_BUTTON_CLASS}>
        {t.apply}
      </button>
    </form>
  );
}

function DayRoutes({ routes, locale }: { routes: readonly RouteSummary[]; locale: Locale }) {
  const t = translate(DISPATCH, locale);
  const current = routes.filter((route) => route.status !== "CANCELLED");
  return (
    <section className="space-y-3">
      <div className="flex items-baseline justify-between gap-3">
        <h2 className="text-lg font-semibold">{t.routesToday}</h2>
        <Link href={`/${locale}/dispatch/routes`} className="text-sm text-brand hover:underline">
          {t.allRoutes}
        </Link>
      </div>
      {current.length === 0 ? (
        <EmptyState>{t.noRoutes}</EmptyState>
      ) : (
        <ul className="divide-y divide-slate-100 rounded-xl border border-slate-200 bg-white">
          {current.map((route) => (
            <li key={route.id}>
              <Link
                href={`/${locale}/dispatch/${route.id}`}
                className="block space-y-2 p-3 transition hover:bg-slate-50"
              >
                <span className="flex flex-wrap items-center gap-2">
                  <bdi className="text-sm font-semibold">{route.driverName ?? t.noDriverYet}</bdi>
                  <span className="ltr-isolate font-mono text-xs text-slate-600">{route.code}</span>
                  <StatusBadge kind="route" status={route.status} locale={locale} />
                  <RouteDelay minutes={route.delayMinutes} locale={locale} />
                </span>
                <RouteProgress progress={route.progress} locale={locale} />
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
