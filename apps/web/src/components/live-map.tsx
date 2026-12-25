"use client";

import "maplibre-gl/dist/maplibre-gl.css";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";

import { StatusBadge } from "@/components/ui";
import type { BoardMap, MapMark } from "@/lib/board-map";
import { translate } from "@/lib/copy";
import { refreshBoard } from "@/lib/dispatch-actions";
import { DISPATCH } from "@/lib/dispatch-copy";
import type { DispatchMap, LivePositions } from "@/lib/dispatch-queries";
import { formatTime } from "@/lib/format";
import type { Locale } from "@/lib/i18n";
import { labelOf } from "@/lib/labels";
import { parseFrame } from "@/lib/live-frames";
import { currentPositions, withFrame } from "@/lib/live-positions";
import type { Positions } from "@/lib/live-positions";
import { STOP_PINS, pinImage, stopPin } from "@/lib/map-pins";
import type { Pin } from "@/lib/map-pins";

/** Even if nobody says anything: planning elsewhere moves parcels in silence. */
const REFRESH_EVERY_MS = 60_000;
/** A van unloading at the hub is forty scans, and one refresh. */
const REFRESH_AFTER_CHANGE_MS = 3_000;
const RECONNECT_AFTER_MS = 10_000;

type Channel = "connecting" | "live" | "lost";

/**
 * Where everybody is, moving as they move (docs/01 §4, 3.3 and 3.6). Whatever is
 * on it is also in the lists below: the map is the quick way to see it, never the
 * only one.
 */
export function LiveMap({
  places,
  positions,
  driverNames,
  styleUrl,
  locale,
  timeZone,
}: {
  places: DispatchMap;
  /** Null for somebody who may plan but not watch the drivers. */
  positions: LivePositions | null;
  driverNames: Readonly<Record<string, string>>;
  styleUrl: string | null;
  locale: Locale;
  timeZone: string;
}) {
  const t = translate(DISPATCH, locale);
  const { channel, heard } = useLiveBoard(`/${locale}/dispatch/live`, positions !== null);
  const [selected, setSelected] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const [map, setMap] = useState<BoardMap | null>(null);
  const container = useRef<HTMLDivElement>(null);
  const fitted = useRef(false);

  const drivers = useMemo(
    () => (positions === null ? [] : currentPositions(positions, heard)),
    [positions, heard],
  );
  const placeMarks = useMemo<readonly MapMark[]>(
    () => [
      ...places.waiting.map((parcel) => ({
        ...parcel,
        key: `waiting:${parcel.shipmentId}`,
        pin: parcel.needsReview ? ("review" as const) : ("waiting" as const),
      })),
      ...places.stops.map((stop) => ({
        ...stop,
        key: `stop:${stop.id}`,
        pin: stopPin(stop.status),
      })),
      ...places.hubs.map((hub) => ({ ...hub, key: `hub:${hub.id}`, pin: "hub" as const })),
    ],
    [places],
  );
  const driverMarks = useMemo<readonly MapMark[]>(
    () =>
      drivers.map((driver) => {
        const name = driverNames[driver.driverId];
        return {
          key: `driver:${driver.driverId}`,
          pin: "driver",
          lat: driver.lat,
          lng: driver.lon,
          heading: driver.hdg ?? 0,
          ...(name === undefined ? {} : { label: name }),
        };
      }),
    [drivers, driverNames],
  );

  useEffect(() => {
    let made: BoardMap | null = null;
    let gone = false;
    const texts = translate(DISPATCH, locale);
    // A megabyte that only this screen needs, and only in a browser.
    import("@/lib/board-map")
      .then(({ BoardMap }) => {
        if (container.current !== null && !gone) {
          made = new BoardMap(container.current, {
            styleUrl,
            texts: {
              title: texts.map,
              zoomIn: texts.mapZoomIn,
              zoomOut: texts.mapZoomOut,
              scrollHelp: texts.mapScrollHelp,
              touchHelp: texts.mapTouchHelp,
            },
            onSelect: setSelected,
          });
          setMap(made);
        }
      })
      .catch(() => {
        // No WebGL, or the file could not be fetched. The lists say it all too.
        setFailed(true);
      });
    return () => {
      gone = true;
      made?.destroy();
      setMap(null);
    };
  }, [styleUrl, locale]);

  useEffect(() => {
    void map?.showPlaces(placeMarks);
  }, [map, placeMarks]);

  useEffect(() => {
    void map?.showDrivers(driverMarks);
  }, [map, driverMarks]);

  useEffect(() => {
    // Once. Afterwards the view belongs to whoever is looking at it.
    if (map !== null && !fitted.current) {
      fitted.current = true;
      map.fit(worthSeeing(placeMarks, driverMarks));
    }
  }, [map, placeMarks, driverMarks]);

  if (failed) {
    return <p className="text-sm text-slate-600">{t.mapFailed}</p>;
  }
  return (
    <section className="space-y-2" aria-label={t.map}>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
        <h2 className="text-lg font-semibold">{t.map}</h2>
        {positions === null ? null : (
          <p role="status" className="flex items-center gap-2 text-slate-600">
            <span
              aria-hidden="true"
              className={`size-2 rounded-full ${channel === "live" ? "bg-green-600" : "bg-amber-500"}`}
            />
            {channel === "live"
              ? `${t.mapLive}, ${String(drivers.length)} ${t.driversLive}`
              : channel === "lost"
                ? t.mapLost
                : t.mapConnecting}
          </p>
        )}
        <button
          type="button"
          onClick={() => {
            map?.fit(worthSeeing(placeMarks, driverMarks));
          }}
          className="ms-auto min-h-9 rounded-lg border border-slate-300 bg-white px-3 text-sm font-medium transition hover:bg-slate-50"
        >
          {t.mapFit}
        </button>
      </div>
      <div className="relative overflow-hidden rounded-xl border border-slate-200">
        {/* Geography does not mirror: east stays on the right in Arabic. */}
        <div ref={container} dir="ltr" className="h-[26rem] w-full bg-slate-100" />
        {selected === null ? null : (
          <Selection
            selection={selected}
            places={places}
            drivers={drivers}
            driverNames={driverNames}
            locale={locale}
            timeZone={timeZone}
            onClose={() => {
              setSelected(null);
            }}
          />
        )}
      </div>
      <Legend locale={locale} />
      {places.truncated ? <p className="text-xs text-slate-600">{t.mapTruncated}</p> : null}
    </section>
  );
}

/**
 * The day's work. The hubs only when there is none: a courier with one in Tunis
 * and one in Sfax would otherwise start every morning looking at 230 km of road.
 */
function worthSeeing(places: readonly MapMark[], drivers: readonly MapMark[]): readonly MapMark[] {
  const work = [...places.filter(({ pin }) => pin !== "hub"), ...drivers];
  return work.length === 0 ? places : work;
}

/** What the mark somebody clicked stands for, and where to go from it. */
function Selection({
  selection,
  places,
  drivers,
  driverNames,
  locale,
  timeZone,
  onClose,
}: {
  selection: string;
  places: DispatchMap;
  drivers: LivePositions["positions"];
  driverNames: Readonly<Record<string, string>>;
  locale: Locale;
  timeZone: string;
  onClose: () => void;
}) {
  const t = translate(DISPATCH, locale);
  const [kind, id] = selection.split(":");
  const driver = kind === "driver" ? drivers.find((d) => d.driverId === id) : undefined;
  const stop = kind === "stop" ? places.stops.find((s) => s.id === id) : undefined;
  const parcel = kind === "waiting" ? places.waiting.find((p) => p.shipmentId === id) : undefined;
  const hub = kind === "hub" ? places.hubs.find((h) => h.id === id) : undefined;
  const link = "ltr-isolate font-mono text-brand hover:underline";
  return (
    <div className="absolute inset-x-3 bottom-3 flex items-center gap-3 rounded-lg border border-slate-200 bg-white px-4 py-3 text-sm shadow-lg sm:end-auto">
      {driver === undefined ? null : (
        <p>
          <bdi className="font-semibold">{driverNames[driver.driverId] ?? t.pinDriver}</bdi>
          <span className="ms-3 text-slate-600">
            {t.seenAt} <span className="ltr-isolate">{formatTime(driver.at, timeZone)}</span>
            {driver.bat === null ? null : (
              <>
                , {t.battery} <span className="ltr-isolate">{driver.bat}%</span>
              </>
            )}
          </span>
        </p>
      )}
      {stop === undefined ? null : (
        <p className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <Link href={`/${locale}/dispatch/${stop.routeId}`} className={link}>
            {stop.routeCode}
          </Link>
          <span>
            {t.pinStop} {stop.sequence + 1}
          </span>
          <StatusBadge kind="stop" status={stop.status} locale={locale} />
          <bdi>{stop.driverName ?? t.noDriverYet}</bdi>
        </p>
      )}
      {parcel === undefined ? null : (
        <p className="flex flex-wrap items-center gap-x-3">
          <Link href={`/${locale}/shipments/${parcel.shipmentId}`} className={link}>
            {parcel.trackingNumber}
          </Link>
          {parcel.needsReview ? t.pinReview : t.pinWaiting}
        </p>
      )}
      {hub === undefined ? null : <bdi className="font-semibold">{hub.name}</bdi>}
      <button
        type="button"
        onClick={onClose}
        aria-label={t.close}
        className="ms-auto size-8 rounded-lg text-lg leading-none text-slate-500 hover:bg-slate-100"
      >
        ×
      </button>
    </div>
  );
}

function Legend({ locale }: { locale: Locale }) {
  const t = translate(DISPATCH, locale);
  const entries: readonly (readonly [Pin, string])[] = [
    ["driver", t.pinDriver],
    ["hub", t.pinHub],
    ["waiting", t.pinWaiting],
    ["review", t.pinReview],
    ...STOP_PINS.map((pin) => [pin, `${t.pinStop}: ${labelOf("stop", pin, locale)}`] as const),
  ];
  return (
    <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-600">
      {entries.map(([pin, label]) => (
        <li key={pin} className="flex items-center gap-1.5">
          <img src={pinImage(pin)} alt="" className="size-4" />
          {label}
        </li>
      ))}
    </ul>
  );
}

/**
 * Holds the live channel open and keeps the board true: drivers move with every
 * frame, and anything else that changed asks the server for the board again.
 */
function useLiveBoard(url: string, mayWatch: boolean): { channel: Channel; heard: Positions } {
  const [channel, setChannel] = useState<Channel>("connecting");
  const [heard, setHeard] = useState<Positions>(new Map());

  useEffect(() => {
    let due: ReturnType<typeof setTimeout> | undefined;
    const redraw = () => {
      due = undefined;
      if (!document.hidden) {
        // One tab at a time: two renewing the session in the same moment would
        // spend its single-use token twice and sign the person out of both.
        void navigator.locks.request("board-refresh", () => refreshBoard());
      }
    };
    const soon = () => {
      due ??= setTimeout(redraw, REFRESH_AFTER_CHANGE_MS);
    };
    const onReturn = () => {
      if (!document.hidden) {
        soon();
      }
    };
    const regularly = setInterval(redraw, REFRESH_EVERY_MS);
    document.addEventListener("visibilitychange", onReturn);

    let source: EventSource | undefined;
    let retry: ReturnType<typeof setTimeout> | undefined;
    const connect = () => {
      source = new EventSource(url);
      source.onopen = () => {
        setChannel("live");
      };
      source.onerror = () => {
        setChannel("lost");
        // Refused rather than dropped: the browser will not try again by itself.
        if (source?.readyState === EventSource.CLOSED) {
          retry = setTimeout(connect, RECONNECT_AFTER_MS);
        }
      };
      source.onmessage = ({ data }: MessageEvent<string>) => {
        const frame = parseFrame(data);
        if (frame?.op === "positions") {
          setHeard((before) => withFrame(before, frame));
        } else if (frame !== null) {
          soon();
        }
      };
    };
    if (mayWatch) {
      connect();
    }
    return () => {
      clearTimeout(due);
      clearTimeout(retry);
      clearInterval(regularly);
      document.removeEventListener("visibilitychange", onReturn);
      source?.close();
    };
  }, [url, mayWatch]);

  return { channel, heard };
}
