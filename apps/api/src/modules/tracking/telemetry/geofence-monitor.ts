import { Inject, Injectable } from "@nestjs/common";
import { sql } from "drizzle-orm";
import { Redis } from "ioredis";

import { DatabaseService, asTenantId } from "../../../shared/database/index.js";
import { VALKEY_CLIENT } from "../../../shared/valkey/index.js";
import { evaluateGeofences } from "../../network/index.js";
import type { CircleGeofence, LatLng } from "../../network/index.js";
import { OutboxService } from "../../platform/index.js";

/** A stop the driver reached on this batch. */
export interface StopArrival {
  readonly stopId: string;
  readonly at: Date;
  readonly location: LatLng;
}

/** The stops a driver still has to reach, with the moment they were loaded. */
interface CachedStops {
  readonly fences: readonly CircleGeofence[];
  readonly loadedAt: number;
}

/** How long a driver's stops are trusted before reloading. */
const STOPS_CACHE_TTL_MS = 60_000;

/** How long a driver's inside-set survives idleness. Generous — a shift is long. */
const INSIDE_SET_TTL_S = 12 * 60 * 60;

/** How near counts as arrived where no zone says otherwise (docs/02 §3.4). */
const DEFAULT_ARRIVAL_RADIUS_M = 150;

/**
 * The one place the telemetry plane crosses into the business plane.
 *
 * docs/03-event-storming.md §2.4, *"the single most important rule in this
 * document"*: a GPS ping is not a business event. Raw telemetry never touches
 * the outbox — it would swamp every consumer and bankrupt the event store. Only
 * a geofence ENTER becomes a fact the business cares about
 * (`shipment.arrived_at_stop`). At Tier 3 that is a 170:1 reduction: 864 million
 * positions a day producing roughly 5 million events.
 *
 * Two things make that ratio hold:
 *
 *  - **Transitions, not states.** A driver parked inside a geofence for twenty
 *    minutes produces one ENTER, not 240 pings' worth. The prior inside-set
 *    lives in Valkey per driver, so the diff survives across requests and across
 *    API instances.
 *  - **Evaluation is pure and in-memory.** `evaluateGeofences` is one haversine
 *    per candidate, and a driver's stops are cached. There is no database round
 *    trip per GPS point, because at 10k points/sec there cannot be one.
 *
 * The fences are the driver's own open stops, read from the route they are
 * driving. Passing a colleague's stop, or one on tomorrow's route, is not an
 * arrival; and a stop added to the route is watched without anyone drawing a
 * fence round it first.
 */
@Injectable()
export class GeofenceMonitor {
  private readonly stops = new Map<string, CachedStops>();

  constructor(
    private readonly database: DatabaseService,
    private readonly outbox: OutboxService,
    @Inject(VALKEY_CLIENT) private readonly valkey: Redis,
  ) {}

  /**
   * Evaluates a driver's track against their open stops and publishes an
   * arrival for each one reached.
   *
   * Positions are processed in chronological order so the inside-set evolves the
   * way the driver actually moved. Out-of-order points — which offline sync
   * produces routinely — would otherwise manufacture phantom ENTER/EXIT pairs.
   */
  async evaluateTrack(
    tenantId: string,
    driverId: string,
    positions: readonly { readonly at: Date; readonly lat: number; readonly lon: number }[],
  ): Promise<StopArrival[]> {
    if (positions.length === 0) {
      return [];
    }

    const fences = await this.loadStops(tenantId, driverId);
    if (fences.length === 0) {
      return [];
    }

    const insideKey = `tenant:${tenantId}:driver:${driverId}:fences`;
    const stored = await this.valkey.smembers(insideKey);
    const inside = new Set<string>(stored);

    const ordered = [...positions].sort((a, b) => a.at.getTime() - b.at.getTime());
    const arrivals: StopArrival[] = [];
    const entered = new Set<string>();
    const exited = new Set<string>();

    for (const position of ordered) {
      const point: LatLng = { lat: position.lat, lng: position.lon };
      for (const evaluation of evaluateGeofences(point, fences, inside)) {
        if (evaluation.transition === "ENTER") {
          inside.add(evaluation.geofenceId);
          entered.add(evaluation.geofenceId);
          exited.delete(evaluation.geofenceId);
          arrivals.push({
            stopId: evaluation.geofenceId,
            at: position.at,
            location: point,
          });
        } else if (evaluation.transition === "EXIT") {
          inside.delete(evaluation.geofenceId);
          exited.add(evaluation.geofenceId);
          entered.delete(evaluation.geofenceId);
        }
      }
    }

    await this.persistInsideSet(insideKey, entered, exited);

    if (arrivals.length > 0) {
      await this.publishArrivals(tenantId, driverId, arrivals);
    }
    return arrivals;
  }

  /** Forgets where a driver was — used when a shift ends. */
  async clear(tenantId: string, driverId: string): Promise<void> {
    this.stops.delete(driverId);
    await this.valkey.del(`tenant:${tenantId}:driver:${driverId}:fences`);
  }

  // ── Private ────────────────────────────────────────────────────────────────

  /**
   * The driver's open stops as circles, cached briefly.
   *
   * Reloading per batch would put a query on the hottest path in the system.
   * A route started now is watched within a minute, and nothing in this domain
   * needs it sooner.
   *
   * Raw SQL rather than an import of `dispatch`: `tracking` may depend only on
   * platform, fleet, and network (docs/04-context-map.md §3.9). RLS scopes it to
   * the tenant, and to the driver when the driver is who is asking.
   */
  private async loadStops(tenantId: string, driverId: string): Promise<readonly CircleGeofence[]> {
    const cached = this.stops.get(driverId);
    if (cached !== undefined && Date.now() - cached.loadedAt < STOPS_CACHE_TTL_MS) {
      return cached.fences;
    }
    const fences = await this.database.withTenant(async (tx) => {
      const rows = await tx
        .select({
          id: sql<string>`rs.id`,
          lat: sql<number>`ST_Y(rs.location::geometry)`,
          lng: sql<number>`ST_X(rs.location::geometry)`,
          // The smallest zone covering the stop decides, as for a drawn fence.
          radiusM: sql<number>`coalesce(
            (select z.default_geofence_radius_m
               from zones z
              where z.active and ST_Covers(z.boundary, rs.location)
              order by ST_Area(z.boundary)
              limit 1),
            ${DEFAULT_ARRIVAL_RADIUS_M}::int)`,
        })
        .from(sql`route_stops rs join routes r on r.id = rs.route_id`)
        .where(
          sql`r.driver_id = ${driverId}
              and r.status = 'IN_PROGRESS'
              and rs.status = 'PENDING'
              and rs.location is not null`,
        );
      return rows.map((row) => ({
        id: row.id,
        centre: { lat: row.lat, lng: row.lng },
        radiusM: row.radiusM,
      }));
    }, asTenantId(tenantId));
    this.stops.set(driverId, { fences, loadedAt: Date.now() });
    return fences;
  }

  private async persistInsideSet(
    key: string,
    entered: ReadonlySet<string>,
    exited: ReadonlySet<string>,
  ): Promise<void> {
    if (entered.size === 0 && exited.size === 0) {
      return;
    }
    const pipeline = this.valkey.pipeline();
    if (entered.size > 0) {
      pipeline.sadd(key, ...entered);
    }
    if (exited.size > 0) {
      pipeline.srem(key, ...exited);
    }
    // Refreshed on every change so an active driver's set never expires
    // mid-shift, while an abandoned one does not linger forever.
    pipeline.expire(key, INSIDE_SET_TTL_S);
    await pipeline.exec();
  }

  /**
   * Publishes `shipment.arrived_at_stop` — the only outbox write in this module.
   * One per parcel served at the stop, because that is what each of them did.
   */
  private async publishArrivals(
    tenantId: string,
    driverId: string,
    arrivals: readonly StopArrival[],
  ): Promise<void> {
    await this.database.withTenant(async (tx) => {
      for (const arrival of arrivals) {
        const { lat, lng } = arrival.location;
        const parcels = await tx
          .select({
            routeId: sql<string>`rs.route_id`,
            shipmentId: sql<string>`sl.shipment_id`,
            legId: sql<string>`sl.id`,
            distanceM: sql<number>`ST_Distance(
              rs.location, ST_SetSRID(ST_MakePoint(${lng}, ${lat}), 4326)::geography)`,
          })
          .from(sql`route_stops rs join shipment_legs sl on sl.id = any(rs.leg_ids)`)
          .where(sql`rs.id = ${arrival.stopId}`);

        for (const parcel of parcels) {
          await this.outbox.publish(tx, {
            eventType: "shipment.arrived_at_stop",
            aggregateType: "shipment",
            aggregateId: parcel.shipmentId,
            payload: {
              shipmentId: parcel.shipmentId,
              legId: parcel.legId,
              routeStopId: arrival.stopId,
              routeId: parcel.routeId,
              driverId,
              location: arrival.location,
              distanceFromDestinationM: Math.round(parcel.distanceM),
              detectionMethod: "GEOFENCE",
              occurredAt: arrival.at.toISOString(),
            },
          });
        }
      }
    }, asTenantId(tenantId));
  }
}
