import { Injectable } from "@nestjs/common";
import { sql } from "drizzle-orm";
import type { SQL } from "drizzle-orm";

import {
  AUTO_DISPATCH_CONFIDENCE_FLOOR,
  AddressService,
  streetLine,
} from "../../directory/index.js";
import { VehicleService } from "../../fleet/index.js";
import type { Capacity } from "../../fleet/index.js";
import { ShipmentService } from "../../shipment/index.js";
import type { PlanningLeg } from "../../shipment/index.js";
import { DatabaseService, containsPattern } from "../../../shared/database/index.js";
import { ValidationError } from "../../../shared/errors/index.js";
import { parseWithZod } from "../../../shared/http/index.js";
import { dispatchMapSchema, suggestRoutesSchema, workQueueSchema } from "../domain/dtos.js";
import type { WorkQueueInput } from "../domain/dtos.js";
import { haversineMetres } from "../domain/geo.js";
import type { LatLng } from "../domain/geo.js";
import { RouteService } from "./route.service.js";
import type { RouteSummary } from "./route.service.js";
import { uuidArray } from "./route-stop.service.js";

/** READY: at a hub or with a driver. NOT_COLLECTED: still at the merchant. */
type LegStage = "READY" | "NOT_COLLECTED" | "IN_TRANSIT";

export interface WorkQueueItem {
  readonly legId: string;
  readonly legType: string;
  readonly shipmentId: string;
  readonly trackingNumber: string;
  readonly shipmentStatus: string;
  readonly merchantName: string;
  /** Who is met there: the recipient, or the merchant for a parcel going back. */
  readonly contactName: string;
  readonly contactPhone: string;
  readonly addressId: string | null;
  readonly street: string | null;
  readonly city: string | null;
  /** False: nowhere to drive to. It cannot be planned until somebody places it. */
  readonly located: boolean;
  /** The map position is a guess somebody should check (01-mvp-scope §6, D2). */
  readonly needsReview: boolean;
  readonly parcelCount: number;
  readonly weightGrams: number;
  readonly attemptCount: number;
  readonly dueAt: Date;
  readonly heldAt: {
    readonly type: "HUB" | "DRIVER";
    readonly id: string;
    readonly name: string;
  } | null;
  readonly codAmountMinor: bigint;
  readonly currency: string;
}

export interface WorkQueuePage {
  readonly items: readonly WorkQueueItem[];
  readonly nextCursor: string | null;
}

/** What the board always shows, whatever is filtered (docs/08 §4.2). */
export interface DispatchOverview {
  readonly ready: number;
  readonly notCollected: number;
  readonly inTransit: number;
  /** Waiting, and impossible to plan until somebody places the address. */
  readonly addressesToCheck: number;
  /** Out for delivery on no route on the road: cancelled, skipped or left open. */
  readonly outWithoutRoute: number;
  readonly lateRoutes: number;
  readonly openExceptions: number;
}

/** What the live map draws around the drivers (docs/08 §4.2). */
export interface DispatchMap {
  readonly hubs: readonly { id: string; name: string; lat: number; lng: number }[];
  /** Parcels nobody has planned. Those without a position are not here. */
  readonly waiting: readonly {
    readonly shipmentId: string;
    readonly trackingNumber: string;
    readonly needsReview: boolean;
    readonly lat: number;
    readonly lng: number;
  }[];
  /** The day's stops, on every route still to be driven or being driven. */
  readonly stops: readonly {
    readonly id: string;
    readonly routeId: string;
    readonly routeCode: string;
    readonly driverName: string | null;
    readonly sequence: number;
    readonly status: string;
    readonly lat: number;
    readonly lng: number;
  }[];
  /** More pins than a map can usefully show: the oldest are drawn. */
  readonly truncated: boolean;
}

/** A draft these parcels could join, with the reasons to choose it or not. */
export interface RouteSuggestion {
  readonly routeId: string;
  readonly code: string;
  readonly driverId: string | null;
  readonly driverName: string | null;
  readonly vehiclePlate: string | null;
  /** Extra metres, going to each new stop from its place in the current order. */
  readonly detourM: number;
  readonly stopsBefore: number;
  readonly stopsAfter: number;
  readonly fits: boolean;
  readonly parcels: { readonly planned: number; readonly capacity: number | null };
  /** Deliveries this driver made in these cities over the last 90 days. */
  readonly deliveriesInArea: number;
}

const DEFAULT_PAGE_SIZE = 50;

/** Pins of one kind on the map (docs/08 §12 asks for 2,000 at 60 fps). */
const MAX_PINS = 2_000;

/** Statuses a parcel can be planned from, by where it is. */
const STAGE_STATUSES: Readonly<Record<LegStage, readonly string[]>> = {
  READY: ["AT_HUB", "PICKED_UP", "ATTEMPT_FAILED", "RETURN_PENDING"],
  NOT_COLLECTED: ["CREATED", "ASSIGNED"],
  IN_TRANSIT: ["IN_TRANSIT"],
};

/** A leg nobody is going to serve: open, and on no stop still to be visited. */
const UNPLANNED = sql`
  l.status in ('PLANNED', 'ASSIGNED', 'IN_PROGRESS')
  and not exists (
    select 1 from route_stops rs join routes r on r.id = rs.route_id
     where rs.leg_ids @> array[l.id]
       and rs.status in ('PENDING', 'ARRIVED')
       and r.status in ('DRAFT', 'OPTIMIZING', 'PUBLISHED', 'IN_PROGRESS'))`;

/** No position, or one the geocoder only guessed: it cannot go on a route yet. */
const NEEDS_REVIEW = sql`
  (a.location is null or coalesce(a.geocode_confidence, 0) < ${AUTO_DISPATCH_CONFIDENCE_FLOOR})`;

/** When it should be out: the agreed retry, else the promise, else oldest first. */
const DUE = sql`coalesce(s.next_attempt_at, s.promised_to, s.created_at)`;

/** Where the leg ends: the address to visit. */
const TARGET_ADDRESS = sql`case when l.leg_type = 'PICKUP' then l.from_address_id else l.to_address_id end`;

/**
 * What is waiting to be planned (docs/08 §4.2, the board's left column).
 *
 * The queue is read from the parcels and the routes, not kept as a list of its
 * own: a parcel is in it because it has somewhere to go and no stop will take it
 * there. So a cancelled route, a skipped stop or a failed delivery puts parcels
 * back without anything having to remember to.
 */
@Injectable()
export class WorkQueueService {
  constructor(
    private readonly database: DatabaseService,
    private readonly shipments: ShipmentService,
    private readonly addresses: AddressService,
    private readonly vehicles: VehicleService,
    private readonly routes: RouteService,
  ) {}

  async list(input: unknown): Promise<WorkQueuePage> {
    const dto = parseWithZod(workQueueSchema, input);
    const limit = dto.limit ?? DEFAULT_PAGE_SIZE;
    const rows = await this.database.withTenant((tx) =>
      tx.execute<QueueRow>(sql`
        select l.id as leg_id, l.leg_type, s.id as shipment_id, s.tracking_number, s.status,
               m.name as merchant_name,
               case when l.leg_type = 'RETURN' then s.sender_name else s.recipient_name end
                 as contact_name,
               case when l.leg_type = 'RETURN' then s.sender_phone else s.recipient_phone end
                 as contact_phone,
               a.id as address_id, a.location is not null as located,
               ${NEEDS_REVIEW} as needs_review,
               s.parcel_count, s.weight_grams, s.attempt_count,
               to_char(${DUE} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as due_at,
               s.current_custody_type as custody_type, s.current_custody_id as custody_id,
               coalesce(h.name, d.full_name) as custody_name,
               case when l.leg_type = 'RETURN' then 0 else s.cod_amount_minor end::text
                 as cod_amount_minor,
               s.currency
          from shipment_legs l
          join shipments s on s.id = l.shipment_id
          join merchants m on m.id = s.merchant_id
          left join addresses a on a.id = ${TARGET_ADDRESS}
          left join hubs h on s.current_custody_type = 'HUB' and h.id = s.current_custody_id
          left join drivers d on s.current_custody_type = 'DRIVER' and d.id = s.current_custody_id
         where ${UNPLANNED} and ${filtersOf(dto)}
         order by ${DUE}, l.id
         limit ${limit + 1}`),
    );
    const page = rows.slice(0, limit);
    const addressById = await this.addresses.getManyByIds(page.flatMap((r) => r.address_id ?? []));
    const last = page.at(-1);
    return {
      items: page.map((row) => {
        const address = addressById.get(row.address_id ?? "");
        return {
          legId: row.leg_id,
          legType: row.leg_type,
          shipmentId: row.shipment_id,
          trackingNumber: row.tracking_number,
          shipmentStatus: row.status,
          merchantName: row.merchant_name,
          contactName: row.contact_name,
          contactPhone: row.contact_phone,
          addressId: row.address_id,
          street: address === undefined ? null : streetLine(address),
          city: address?.city ?? null,
          located: row.located,
          needsReview: row.needs_review,
          parcelCount: row.parcel_count,
          weightGrams: row.weight_grams,
          attemptCount: row.attempt_count,
          dueAt: new Date(row.due_at),
          heldAt:
            (row.custody_type === "HUB" || row.custody_type === "DRIVER") &&
            row.custody_id !== null &&
            row.custody_name !== null
              ? { type: row.custody_type, id: row.custody_id, name: row.custody_name }
              : null,
          codAmountMinor: BigInt(row.cod_amount_minor),
          currency: row.currency,
        };
      }),
      nextCursor:
        rows.length > limit && last !== undefined ? `${last.due_at}|${last.leg_id}` : null,
    };
  }

  async overview(): Promise<DispatchOverview> {
    const rows = await this.database.withTenant((tx) =>
      tx.execute<{
        ready: number;
        not_collected: number;
        in_transit: number;
        addresses_to_check: number;
        out_without_route: number;
        late_routes: number;
        open_exceptions: number;
      }>(sql`
        with waiting as (
          select s.status, ${NEEDS_REVIEW} as needs_review
            from shipment_legs l
            join shipments s on s.id = l.shipment_id
            left join addresses a on a.id = ${TARGET_ADDRESS}
           where ${UNPLANNED})
        select count(*) filter (where ${statusIn("READY")})::int as ready,
               count(*) filter (where ${statusIn("NOT_COLLECTED")})::int as not_collected,
               count(*) filter (where ${statusIn("IN_TRANSIT")})::int as in_transit,
               count(*) filter (where ${statusIn()} and needs_review)::int as addresses_to_check,
               count(*) filter (where status = 'OUT_FOR_DELIVERY')::int as out_without_route,
               (select count(*) from routes r
                 where (r.status = 'PUBLISHED' and r.planned_start_at < now() - interval '15 minutes')
                    or (r.status = 'IN_PROGRESS'
                        and (select min(rs.planned_arrival_at) from route_stops rs
                              where rs.route_id = r.id and rs.status in ('PENDING', 'ARRIVED'))
                            < now() - interval '15 minutes'))::int as late_routes,
               (select count(*) from dispatch_exceptions where resolved_at is null)::int
                 as open_exceptions
          from waiting`),
    );
    const row = rows[0];
    if (row === undefined) {
      throw new Error("Dispatch overview returned no row");
    }
    return {
      ready: row.ready,
      notCollected: row.not_collected,
      inTransit: row.in_transit,
      addressesToCheck: row.addresses_to_check,
      outWithoutRoute: row.out_without_route,
      lateRoutes: row.late_routes,
      openExceptions: row.open_exceptions,
    };
  }

  /** Positions only, no names or phones: the list beside the map has those. */
  async map(input: unknown): Promise<DispatchMap> {
    const { plannedDate } = parseWithZod(dispatchMapSchema, input);
    return this.database.withTenant(async (tx) => {
      const hubs = await tx.execute<{ id: string; name: string; lat: number; lng: number }>(sql`
        select id, name, ST_Y(location::geometry) as lat, ST_X(location::geometry) as lng
          from hubs where status = 'ACTIVE' order by name limit ${MAX_PINS}`);
      const waiting = await tx.execute<{
        shipment_id: string;
        tracking_number: string;
        needs_review: boolean;
        lat: number;
        lng: number;
      }>(sql`
        select s.id as shipment_id, s.tracking_number, ${NEEDS_REVIEW} as needs_review,
               ST_Y(a.location::geometry) as lat, ST_X(a.location::geometry) as lng
          from shipment_legs l
          join shipments s on s.id = l.shipment_id
          join addresses a on a.id = ${TARGET_ADDRESS}
         where ${UNPLANNED} and s.${statusIn()} and a.location is not null
         order by ${DUE}, l.id
         limit ${MAX_PINS + 1}`);
      const stops = await tx.execute<{
        id: string;
        route_id: string;
        code: string;
        driver_name: string | null;
        sequence: number;
        status: string;
        lat: number;
        lng: number;
      }>(sql`
        select rs.id, r.id as route_id, r.code, d.full_name as driver_name, rs.sequence, rs.status,
               ST_Y(rs.location::geometry) as lat, ST_X(rs.location::geometry) as lng
          from route_stops rs
          join routes r on r.id = rs.route_id
          left join drivers d on d.id = r.driver_id
         where r.planned_date = ${plannedDate}
           and r.status in ('DRAFT', 'OPTIMIZING', 'PUBLISHED', 'IN_PROGRESS')
           and rs.location is not null
         order by r.code, rs.sequence
         limit ${MAX_PINS + 1}`);
      return {
        hubs,
        waiting: waiting.slice(0, MAX_PINS).map((row) => ({
          shipmentId: row.shipment_id,
          trackingNumber: row.tracking_number,
          needsReview: row.needs_review,
          lat: row.lat,
          lng: row.lng,
        })),
        stops: stops.slice(0, MAX_PINS).map((row) => ({
          id: row.id,
          routeId: row.route_id,
          routeCode: row.code,
          driverName: row.driver_name,
          sequence: row.sequence,
          status: row.status,
          lat: row.lat,
          lng: row.lng,
        })),
        truncated: waiting.length > MAX_PINS || stops.length > MAX_PINS,
      };
    });
  }

  /**
   * Which of the day's drafts could take these parcels, best first.
   *
   * Arithmetic a dispatcher can check, not a model (01-mvp-scope §4.6): how far
   * out of the way, whether they still fit, and whether the driver knows the
   * area. Only drafts: a published route is already the driver's.
   */
  async suggestRoutes(input: unknown): Promise<readonly RouteSuggestion[]> {
    const dto = parseWithZod(suggestRoutesSchema, input);
    const legs = await this.shipments.getLegsForPlanning(dto.legIds);
    const targets = [...(await this.routes.targetsFor(legs)).values()].map((t) => t.location);
    const drafts = (
      await this.routes.list({ status: "DRAFT", plannedDate: dto.plannedDate, limit: 100 })
    ).items;
    const familiar = await this.deliveriesInArea(legs, drafts);

    const suggestions = await Promise.all(
      drafts.map(async (route) => {
        const plan = await this.routes.getPlan(route.id);
        const path = plan.stops.flatMap((s) =>
          s.latitude === null || s.longitude === null
            ? []
            : [{ lat: s.latitude, lng: s.longitude }],
        );
        const added = loadOf(legs);
        const capacity = plan.capacity.capacity;
        return {
          routeId: route.id,
          code: route.code,
          driverId: route.driverId,
          driverName: route.driverName,
          vehiclePlate: route.vehiclePlate,
          detourM: targets.reduce((sum, target) => sum + cheapestInsertion(path, target), 0),
          stopsBefore: path.length,
          stopsAfter: path.length + new Set(targets.map((t) => `${t.lat}:${t.lng}`)).size,
          fits: fits(capacity, {
            parcels: plan.capacity.parcels + added.parcels,
            weightGrams: plan.capacity.weightGrams + added.weightGrams,
            volumeCm3: plan.capacity.volumeCm3 + added.volumeCm3,
          }),
          parcels: {
            planned: plan.capacity.parcels + added.parcels,
            capacity: capacity === null || capacity.parcels === 0 ? null : capacity.parcels,
          },
          deliveriesInArea: familiar.get(route.driverId ?? "") ?? 0,
        };
      }),
    );
    return suggestions.sort(
      (a, b) =>
        Number(b.fits) - Number(a.fits) ||
        a.detourM - b.detourM ||
        b.deliveriesInArea - a.deliveriesInArea,
    );
  }

  private async deliveriesInArea(
    legs: readonly PlanningLeg[],
    drafts: readonly RouteSummary[],
  ): Promise<ReadonlyMap<string, number>> {
    const driverIds = drafts.flatMap((route) => route.driverId ?? []);
    const addressIds = legs.flatMap((leg) => leg.toAddressId ?? []);
    const rows = await this.database.withTenant((tx) =>
      tx.execute<{ driver_id: string; deliveries: number }>(sql`
        select s.last_driver_id as driver_id, count(*)::int as deliveries
          from shipments s join addresses a on a.id = s.destination_address_id
         where s.status = 'DELIVERED' and s.updated_at > now() - interval '90 days'
           and s.last_driver_id = any (${uuidArray(driverIds)})
           and lower(a.city) in (select lower(t.city) from addresses t
                                  where t.id = any (${uuidArray(addressIds)}))
         group by s.last_driver_id`),
    );
    return new Map(rows.map((row) => [row.driver_id, row.deliveries]));
  }
}

interface QueueRow extends Record<string, unknown> {
  readonly leg_id: string;
  readonly leg_type: string;
  readonly shipment_id: string;
  readonly tracking_number: string;
  readonly status: string;
  readonly merchant_name: string;
  readonly contact_name: string;
  readonly contact_phone: string;
  readonly address_id: string | null;
  readonly located: boolean;
  readonly needs_review: boolean;
  readonly parcel_count: number;
  readonly weight_grams: number;
  readonly attempt_count: number;
  readonly due_at: string;
  readonly custody_type: string | null;
  readonly custody_id: string | null;
  readonly custody_name: string | null;
  readonly cod_amount_minor: string;
  readonly currency: string;
}

/** Parcels at one stage, or at any of them. */
function statusIn(stage?: LegStage): SQL {
  const statuses =
    stage === undefined ? Object.values(STAGE_STATUSES).flat() : STAGE_STATUSES[stage];
  return sql`status in (${sql.join(
    statuses.map((status) => sql`${status}`),
    sql`, `,
  )})`;
}

function filtersOf(dto: WorkQueueInput): SQL {
  const filters: SQL[] = [
    sql`s.${statusIn(dto.stage)}`,
    ...(dto.hubId === undefined
      ? []
      : [sql`s.current_custody_type = 'HUB' and s.current_custody_id = ${dto.hubId}`]),
    ...(dto.city === undefined ? [] : [sql`lower(a.city) = lower(${dto.city})`]),
    ...(dto.needsReview === "true" ? [NEEDS_REVIEW] : []),
  ];
  if (dto.q !== undefined) {
    const like = containsPattern(dto.q);
    filters.push(sql`(s.tracking_number ilike ${like} or s.recipient_name ilike ${like}
      or s.recipient_phone like ${like} or m.name ilike ${like})`);
  }
  if (dto.cursor !== undefined) {
    const [due, legId] = decodeCursor(dto.cursor);
    filters.push(sql`(${DUE}, l.id) > (${due}::timestamptz, ${legId}::uuid)`);
  }
  return sql.join(filters, sql` and `);
}

/** `<due>|<leg id>`: due dates repeat, so the id breaks the tie. */
function decodeCursor(cursor: string): readonly [string, string] {
  const match = /^(\d{4}-\d{2}-\d{2}T[\d:.]+Z)\|([0-9a-f-]{36})$/u.exec(cursor);
  const due = match?.[1];
  const legId = match?.[2];
  if (due === undefined || legId === undefined) {
    throw new ValidationError([
      { field: "cursor", code: "INVALID", detail: "Not a cursor this list returned" },
    ]);
  }
  return [due, legId];
}

/** The least extra distance for visiting `target` somewhere along `path`. */
function cheapestInsertion(path: readonly LatLng[], target: LatLng): number {
  const first = path[0];
  const last = path.at(-1);
  if (first === undefined || last === undefined) {
    return 0;
  }
  let best = Math.min(haversineMetres(target, first), haversineMetres(last, target));
  for (let i = 1; i < path.length; i++) {
    const from = path[i - 1];
    const to = path[i];
    if (from !== undefined && to !== undefined) {
      best = Math.min(
        best,
        haversineMetres(from, target) + haversineMetres(target, to) - haversineMetres(from, to),
      );
    }
  }
  return Math.max(0, Math.round(best));
}

interface Load {
  readonly parcels: number;
  readonly weightGrams: number;
  readonly volumeCm3: number;
}

function loadOf(legs: readonly PlanningLeg[]): Load {
  return {
    parcels: legs.reduce((sum, leg) => sum + leg.parcelCount, 0),
    weightGrams: legs.reduce((sum, leg) => sum + leg.weightGrams, 0),
    volumeCm3: legs.reduce((sum, leg) => sum + (leg.volumeCm3 ?? 0), 0),
  };
}

/** Zero means the limit was never entered; it refuses nothing. */
function fits(capacity: Capacity | null, load: Load): boolean {
  const within = (limit: number, value: number) => limit === 0 || value <= limit;
  return (
    capacity === null ||
    (within(capacity.parcels, load.parcels) &&
      within(capacity.weightGrams, load.weightGrams) &&
      within(capacity.volumeCm3, load.volumeCm3))
  );
}
