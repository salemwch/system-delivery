import { Injectable } from "@nestjs/common";
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import type { SQL } from "drizzle-orm";

import { OutboxService } from "../../platform/index.js";
import { ShipmentService } from "../../shipment/index.js";
import { DatabaseService, TenantContext } from "../../../shared/database/index.js";
import type { TenantTransaction } from "../../../shared/database/index.js";
import { BusinessRuleError, NotFoundError } from "../../../shared/errors/index.js";
import { parseWithZod } from "../../../shared/http/index.js";
import { skipStopSchema } from "../domain/dtos.js";
import type { RouteStopStatus, RouteStopType } from "../domain/route-status.js";
import { routeStops, routes } from "../domain/schema.js";
import { DispatchExceptionService } from "./exception.service.js";

/** A route stop flattened with its coordinates resolved out of PostGIS. */
export interface RouteStopView {
  readonly id: string;
  readonly routeId: string;
  readonly sequence: number;
  readonly type: RouteStopType;
  readonly status: RouteStopStatus;
  readonly locked: boolean;
  readonly addressId: string | null;
  readonly hubId: string | null;
  readonly latitude: number | null;
  readonly longitude: number | null;
  readonly plannedArrivalAt: Date | null;
  readonly actualArrivalAt: Date | null;
  readonly actualDepartureAt: Date | null;
  readonly serviceDurationS: number;
  readonly legIds: string[];
  readonly failureReason: string | null;
}

/** A stop somebody still has to visit. */
export const OPEN_STOP_STATUSES = ["PENDING", "ARRIVED"] as const satisfies RouteStopStatus[];

/** Why a planned parcel is not on the van. Shown to the dispatcher, translated there. */
export type LeftBehindReason =
  "HELD_BY_ANOTHER_DRIVER" | "AT_ANOTHER_HUB" | "IN_TRANSIT" | "BACK_AT_HUB";

interface LeftBehind {
  readonly legId: string;
  readonly shipmentId: string;
  readonly reason: LeftBehindReason;
}

type StopRow = typeof routeStops.$inferSelect;

/** Minutes at a door when nothing has been measured yet. */
const DEFAULT_SERVICE_S = 300;
const MIN_SAMPLES_ADDRESS = 3;
const MIN_SAMPLES_TYPE = 20;

/**
 * What happens at the stops of a route once it is on the road (docs/02 §3.10).
 *
 * A stop is settled by its parcels, never by hand: when every leg it serves has
 * ended, it is COMPLETED if something was handed over, FAILED if somebody tried
 * and nothing was, SKIPPED if there was nothing left to try. A dispatcher may
 * also skip a stop outright, with a reason, which raises an exception (rule 6).
 *
 * Every method is safe to repeat: stops are locked and changed only while open,
 * because both the driver's own request and the event consumer come here.
 */
@Injectable()
export class RouteStopService {
  constructor(
    private readonly database: DatabaseService,
    private readonly outbox: OutboxService,
    private readonly shipments: ShipmentService,
    private readonly exceptions: DispatchExceptionService,
  ) {}

  async list(routeId: string): Promise<RouteStopView[]> {
    return this.database.withTenant((tx) => selectViews(tx, eq(routeStops.routeId, routeId)));
  }

  /** Settles whatever this parcel's outcome finishes, on any route it is still on. */
  async settleForShipment(shipmentId: string): Promise<void> {
    await TenantContext.withoutDriverScope(() =>
      this.database.withTenant(async (tx) => {
        const stops = await tx
          .select({ id: routeStops.id, routeId: routeStops.routeId, routeStatus: routes.status })
          .from(routeStops)
          .innerJoin(routes, eq(routes.id, routeStops.routeId))
          .where(
            and(
              servesShipment(shipmentId),
              inArray(routeStops.status, [...OPEN_STOP_STATUSES]),
              inArray(routes.status, ["DRAFT", "PUBLISHED", "IN_PROGRESS"]),
            ),
          );
        for (const stop of stops) {
          if (stop.routeStatus === "DRAFT") {
            await this.dropEndedFromDraft(tx, stop.routeId);
          } else {
            await this.settle(tx, stop.id);
          }
        }
      }),
    );
  }

  /**
   * Takes legs that already ended off a route still being planned: cancelled, or
   * delivered some other way, since it was put there. Emptied stops go with them.
   */
  async dropEndedFromDraft(tx: TenantTransaction, routeId: string): Promise<void> {
    await tx.execute(sql`
      update route_stops rs
         set leg_ids = keep.ids, updated_at = now()
        from (select s.id,
                     array(select l.id from shipment_legs l
                            where l.id = any (s.leg_ids)
                              and l.status in ('PLANNED', 'ASSIGNED', 'IN_PROGRESS')) as ids
                from route_stops s
               where s.route_id = ${routeId}) keep
       where rs.id = keep.id and cardinality(keep.ids) > 0
         and cardinality(keep.ids) < cardinality(rs.leg_ids)`);
    await tx.execute(sql`
      delete from route_stops rs
       where rs.route_id = ${routeId}
         and cardinality(rs.leg_ids) > 0
         and not exists (select 1 from shipment_legs l
                          where l.id = any (rs.leg_ids)
                            and l.status in ('PLANNED', 'ASSIGNED', 'IN_PROGRESS'))`);
    await this.renumber(tx, routeId);
  }

  /** Sequences are contiguous from 0 (§3.10 rule 1), and the route knows its count. */
  async renumber(tx: TenantTransaction, routeId: string): Promise<void> {
    await tx.execute(sql`
      update route_stops rs
         set sequence = n.position, updated_at = now()
        from (select id, (row_number() over (order by sequence) - 1)::int as position
                from route_stops where route_id = ${routeId}) n
       where rs.id = n.id and rs.sequence <> n.position`);
    await tx.execute(sql`
      update routes
         set stop_count = (select count(*) from route_stops where route_id = ${routeId}),
             updated_at = now()
       where id = ${routeId}`);
  }

  /**
   * Takes parcels off a route on the road because they are not with its driver.
   *
   * They go back to the pool and the dispatcher is told, once per parcel. The
   * stop stays for whatever else it serves, and is SKIPPED when nothing is left:
   * without this it stayed open for ever and the route could not be completed.
   */
  async leaveBehind(
    route: { readonly id: string; readonly driverId: string | null },
    parcels: readonly LeftBehind[],
  ): Promise<void> {
    if (parcels.length === 0) {
      return;
    }
    const legIds = parcels.map((p) => p.legId);
    await this.database.withTenant(async (tx) => {
      const stops = await tx
        .select()
        .from(routeStops)
        .where(
          and(
            eq(routeStops.routeId, route.id),
            inArray(routeStops.status, [...OPEN_STOP_STATUSES]),
            sql`${routeStops.legIds} && ${uuidArray(legIds)}`,
          ),
        )
        .for("update");
      for (const stop of stops) {
        const rest = stop.legIds.filter((id) => !legIds.includes(id));
        if (rest.length === 0) {
          await this.close(tx, stop, "SKIPPED", "PARCEL_NOT_ON_BOARD");
        } else {
          await tx
            .update(routeStops)
            .set({ legIds: rest, updatedAt: sql`now()` })
            .where(eq(routeStops.id, stop.id));
          await this.settle(tx, stop.id);
        }
      }
      for (const parcel of parcels) {
        await this.exceptions.record(tx, {
          kind: "PARCEL_LEFT_BEHIND",
          dedupeKey: `left-behind:${route.id}:${parcel.legId}`,
          occurredAt: new Date(),
          shipmentId: parcel.shipmentId,
          routeId: route.id,
          driverId: route.driverId,
          detail: { reason: parcel.reason },
        });
      }
    });
    await this.shipments.releaseLegs(legIds);
  }

  /** The dispatcher tells the driver not to go there (§3.10 rule 6). */
  async skip(routeId: string, stopId: string, input: unknown): Promise<RouteStopView> {
    const dto = parseWithZod(skipStopSchema, input);
    const legIds = await this.database.withTenant(async (tx) => {
      const rows = await tx
        .select({ stop: routeStops, routeStatus: routes.status, driverId: routes.driverId })
        .from(routeStops)
        .innerJoin(routes, eq(routes.id, routeStops.routeId))
        .where(and(eq(routeStops.id, stopId), eq(routeStops.routeId, routeId)))
        .for("update", { of: routeStops });
      const row = rows[0];
      if (row === undefined) {
        throw new NotFoundError("RouteStop");
      }
      if (row.routeStatus !== "PUBLISHED" && row.routeStatus !== "IN_PROGRESS") {
        throw new BusinessRuleError(
          "ROUTE_NOT_PUBLISHED",
          `This route is ${row.routeStatus}: a stop is skipped only once the driver has it.`,
        );
      }
      if (!isOpen(row.stop.status)) {
        throw new BusinessRuleError(
          "STOP_NOT_OPEN",
          `This stop is already ${row.stop.status}; it cannot be skipped.`,
        );
      }
      await this.close(tx, row.stop, "SKIPPED", dto.reason);
      await this.exceptions.record(tx, {
        kind: "STOP_SKIPPED",
        dedupeKey: `skipped:${stopId}`,
        occurredAt: new Date(),
        routeId,
        driverId: row.driverId,
        detail: {
          routeStopId: stopId,
          sequence: row.stop.sequence,
          parcels: row.stop.legIds.length,
        },
      });
      return row.stop.legIds;
    });
    await this.shipments.releaseLegs(legIds);
    return this.byId(stopId);
  }

  /** The driver reached the stop: the geofence saw it (§3.10 rule 3). */
  async markArrived(stopId: string, at: Date): Promise<void> {
    await this.database.withTenant(async (tx) => {
      const rows = await tx
        .select({ stop: routeStops })
        .from(routeStops)
        .innerJoin(routes, eq(routes.id, routeStops.routeId))
        .where(
          and(
            eq(routeStops.id, stopId),
            eq(routeStops.status, "PENDING"),
            eq(routes.status, "IN_PROGRESS"),
          ),
        )
        .for("update", { of: routeStops });
      const stop = rows[0]?.stop;
      if (stop === undefined) {
        return; // already arrived or settled, or the route is not on the road
      }
      await tx
        .update(routeStops)
        .set({ status: "ARRIVED", actualArrivalAt: at, updatedAt: sql`now()` })
        .where(eq(routeStops.id, stopId));
      await this.outbox.publish(tx, {
        eventType: "stop.arrived",
        aggregateType: "route",
        aggregateId: stop.routeId,
        payload: {
          routeStopId: stopId,
          routeId: stop.routeId,
          legIds: stop.legIds,
          occurredAt: at.toISOString(),
        },
      });
    });
  }

  /** A pin was corrected: the stops still to be visited there move with it. */
  async followAddress(addressId: string): Promise<void> {
    await this.database.withTenant((tx) =>
      tx.execute(sql`
        update route_stops rs
           set location = a.location, updated_at = now()
          from addresses a, routes r
         where a.id = ${addressId} and a.location is not null
           and rs.address_id = a.id and r.id = rs.route_id
           and rs.status in ('PENDING', 'ARRIVED')
           and r.status in ('DRAFT', 'PUBLISHED', 'IN_PROGRESS')`),
    );
  }

  /**
   * How long a visit takes, from the visits already made (§3.10 rule 7): the
   * median for that address, else for that kind of stop, else five minutes.
   */
  async serviceDurations(
    tx: TenantTransaction,
    targets: readonly { readonly type: RouteStopType; readonly addressId: string | null }[],
  ): Promise<(target: { type: RouteStopType; addressId: string | null }) => number> {
    const addressIds = targets.flatMap((t) => t.addressId ?? []);
    const rows = await tx.execute<{
      type: string;
      address_id: string | null;
      median_s: number;
      samples: number;
    }>(sql`
      select type, address_id,
             percentile_cont(0.5) within group (
               order by extract(epoch from actual_departure_at - actual_arrival_at))::int as median_s,
             count(*)::int as samples
        from route_stops
       where status in ('COMPLETED', 'FAILED')
         and actual_arrival_at > now() - interval '180 days'
         and actual_departure_at > actual_arrival_at
         and actual_departure_at < actual_arrival_at + interval '1 hour'
       group by grouping sets ((type), (type, address_id))
      having grouping(address_id) = 1
          or address_id = any (${uuidArray(addressIds)})`);
    const known = new Map<string, number>();
    for (const row of rows) {
      const needed = row.address_id === null ? MIN_SAMPLES_TYPE : MIN_SAMPLES_ADDRESS;
      if (row.samples >= needed) {
        known.set(`${row.type}:${row.address_id ?? ""}`, row.median_s);
      }
    }
    return ({ type, addressId }) =>
      known.get(`${type}:${addressId ?? ""}`) ?? known.get(`${type}:`) ?? DEFAULT_SERVICE_S;
  }

  private async byId(stopId: string): Promise<RouteStopView> {
    const views = await this.database.withTenant((tx) =>
      selectViews(tx, eq(routeStops.id, stopId)),
    );
    const view = views[0];
    if (view === undefined) {
      throw new NotFoundError("RouteStop");
    }
    return view;
  }

  /** Closes a stop once every parcel it serves has ended, whichever way. */
  private async settle(tx: TenantTransaction, stopId: string): Promise<void> {
    const locked = await tx
      .select()
      .from(routeStops)
      .where(eq(routeStops.id, stopId))
      .for("update");
    const stop = locked[0];
    if (stop === undefined || !isOpen(stop.status)) {
      return;
    }
    const legs = await tx.execute<{ status: string }>(
      sql`select status from shipment_legs where id = any (${uuidArray(stop.legIds)})`,
    );
    const ended = new Set(legs.map((leg) => leg.status));
    if (ended.size === 0 || ["PLANNED", "ASSIGNED", "IN_PROGRESS"].some((s) => ended.has(s))) {
      return;
    }
    if (ended.has("COMPLETED")) {
      await this.close(tx, stop, "COMPLETED", null);
    } else if (ended.has("FAILED")) {
      await this.close(tx, stop, "FAILED", "NO_PARCEL_DELIVERED");
    } else {
      await this.close(tx, stop, "SKIPPED", "PARCEL_CANCELLED");
    }
  }

  private async close(
    tx: TenantTransaction,
    stop: StopRow,
    outcome: "COMPLETED" | "FAILED" | "SKIPPED",
    reason: string | null,
  ): Promise<void> {
    const departedAt = new Date();
    await tx
      .update(routeStops)
      .set({
        status: outcome,
        failureReason: reason,
        // A stop nobody visited has no departure, and must not count as a visit.
        ...(outcome === "SKIPPED" ? {} : { actualDepartureAt: departedAt }),
        updatedAt: sql`now()`,
      })
      .where(eq(routeStops.id, stop.id));
    await this.outbox.publish(tx, {
      eventType: "stop.completed",
      aggregateType: "route",
      aggregateId: stop.routeId,
      payload: {
        routeStopId: stop.id,
        routeId: stop.routeId,
        legIds: stop.legIds,
        outcome,
        occurredAt: departedAt.toISOString(),
      },
    });
  }
}

function isOpen(status: string): boolean {
  return status === "PENDING" || status === "ARRIVED";
}

/** A bound uuid[]: an untyped JS array fails at plan time. */
export function uuidArray(ids: readonly string[]): SQL {
  return ids.length === 0
    ? sql`'{}'::uuid[]`
    : sql`ARRAY[${sql.join(
        ids.map((id) => sql`${id}`),
        sql`, `,
      )}]::uuid[]`;
}

function servesShipment(shipmentId: string): SQL {
  return sql`${routeStops.legIds} && array(
    select l.id from shipment_legs l where l.shipment_id = ${shipmentId})`;
}

async function selectViews(
  tx: TenantTransaction,
  where: SQL | undefined,
): Promise<RouteStopView[]> {
  const rows = await tx
    .select({
      id: routeStops.id,
      routeId: routeStops.routeId,
      sequence: routeStops.sequence,
      type: routeStops.type,
      status: routeStops.status,
      locked: routeStops.locked,
      addressId: routeStops.addressId,
      hubId: routeStops.hubId,
      latitude: sql<number | null>`ST_Y(${routeStops.location}::geometry)`,
      longitude: sql<number | null>`ST_X(${routeStops.location}::geometry)`,
      plannedArrivalAt: routeStops.plannedArrivalAt,
      actualArrivalAt: routeStops.actualArrivalAt,
      actualDepartureAt: routeStops.actualDepartureAt,
      serviceDurationS: routeStops.serviceDurationS,
      legIds: routeStops.legIds,
      failureReason: routeStops.failureReason,
    })
    .from(routeStops)
    .where(where)
    .orderBy(asc(routeStops.sequence));
  return rows.map((r) => ({
    ...r,
    type: r.type as RouteStopType,
    status: r.status as RouteStopStatus,
  }));
}
