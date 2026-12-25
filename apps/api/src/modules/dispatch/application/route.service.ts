import { Inject, Injectable } from "@nestjs/common";
import { and, asc, desc, eq, inArray, lt, ne, notInArray, sql } from "drizzle-orm";

import { AddressService, streetLine } from "../../directory/index.js";
import type { AddressView } from "../../directory/index.js";
import { DriverService, VehicleService } from "../../fleet/index.js";
import type { Capacity } from "../../fleet/index.js";
import { HubService } from "../../network/index.js";
import { AuditService, FeatureService, OutboxService } from "../../platform/index.js";
import { ShipmentService, checkTransition } from "../../shipment/index.js";
import type { EventActor, PlanningLeg } from "../../shipment/index.js";
import {
  DatabaseService,
  TenantContext,
  isUniqueViolation,
} from "../../../shared/database/index.js";
import type { TenantTransaction } from "../../../shared/database/index.js";
import { BusinessRuleError, ConflictError, NotFoundError } from "../../../shared/errors/index.js";
import { parseWithZod } from "../../../shared/http/index.js";
import { asTenantId } from "../../../shared/database/tenant-context.js";
import {
  addStopsSchema,
  cancelRouteSchema,
  createRouteSchema,
  listRoutesSchema,
  removeStopsSchema,
  reorderStopsSchema,
  updateRouteSchema,
} from "../domain/dtos.js";
import { haversineMetres } from "../domain/geo.js";
import type { LatLng } from "../domain/geo.js";
import { formatRouteCode } from "../domain/route-code.js";
import {
  TERMINAL_STOP_STATUSES,
  canRouteTransition,
  toRouteStatus,
} from "../domain/route-status.js";
import type { RouteStatus, RouteStopStatus, RouteStopType } from "../domain/route-status.js";
import { optimizationJobs, routeStops, routes } from "../domain/schema.js";
import type { Route } from "../domain/schema.js";
import { OPTIMIZATION_PROVIDER } from "./optimization.provider.js";
import type { OptimizationOutput, OptimizationProvider } from "./optimization.provider.js";
import { OPEN_STOP_STATUSES, RouteStopService, uuidArray } from "./route-stop.service.js";
import type { LeftBehindReason, RouteStopView } from "./route-stop.service.js";

/** The authenticated context a dispatch command runs under. Never from the body. */
export interface DispatchContext {
  readonly actor: EventActor;
}

/** Planned load vs the assigned vehicle's envelope (null when no vehicle yet). */
export interface CapacityUtilisation {
  readonly parcels: number;
  readonly weightGrams: number;
  readonly volumeCm3: number;
  readonly capacity: Capacity | null;
}

export interface RoutePlan {
  readonly route: Route;
  readonly stops: RouteStopView[];
  readonly capacity: CapacityUtilisation;
}

export interface OptimizeResult {
  readonly routeId: string;
  readonly jobId: string;
  readonly stopCount: number;
  readonly plannedDistanceM: number;
  readonly plannedDurationS: number;
  readonly solver: string;
  readonly solveDurationMs: number;
  readonly usedFallback: boolean;
  readonly sequence: { readonly routeStopId: string; readonly sequence: number }[];
}

/** A route as a dispatcher reads it: who, with what, how far along, how late. */
export interface RouteSummary extends Route {
  readonly driverName: string | null;
  readonly vehiclePlate: string | null;
  readonly startHubName: string | null;
  readonly progress: {
    readonly total: number;
    readonly completed: number;
    readonly failed: number;
    readonly skipped: number;
    /** Parcels on the stops, each stop counting every parcel it serves. */
    readonly parcels: number;
  };
  /**
   * Minutes behind the plan: past the arrival planned at the next stop, or past
   * the planned start of a route not started. Null when nothing was planned.
   */
  readonly delayMinutes: number | null;
}

export interface RoutePage {
  readonly items: RouteSummary[];
  readonly nextCursor: string | null;
}

export interface ManifestStopShipment {
  readonly shipmentId: string;
  readonly trackingNumber: string;
  readonly recipientName: string;
  readonly recipientPhone: string;
  readonly parcelCount: number;
  readonly codAmountMinor: bigint;
  readonly currency: string;
  /** Where the parcel is now, so the app shows the server truth, not its own guess. */
  readonly status: string;
}

export interface ManifestStop {
  readonly id: string;
  readonly sequence: number;
  readonly type: RouteStopType;
  readonly status: RouteStopStatus;
  readonly latitude: number | null;
  readonly longitude: number | null;
  readonly plannedArrivalAt: Date | null;
  readonly actualArrivalAt: Date | null;
  readonly actualDepartureAt: Date | null;
  readonly failureReason: string | null;
  /** The pinned address, so the app can correct its location offline (address:correct). */
  readonly addressId: string | null;
  readonly address: {
    line1: string | null;
    city: string | null;
    accessNotes: string | null;
  } | null;
  readonly shipments: ManifestStopShipment[];
}

export interface ManifestView {
  readonly routeId: string;
  readonly code: string;
  readonly status: RouteStatus;
  readonly plannedDate: string;
  readonly driverId: string | null;
  readonly vehicleId: string | null;
  /** Where the day starts and the cash goes back: the driver's remittance hub. */
  readonly startHubId: string | null;
  readonly summary: {
    readonly stopsTotal: number;
    readonly stopsCompleted: number;
    readonly codExpectedMinor: bigint;
  };
  readonly stops: ManifestStop[];
}

/** What a leg resolves to on the ground — the actionable stop for the driver. */
interface StopTarget {
  readonly type: RouteStopType;
  readonly addressId: string | null;
  readonly hubId: string | null;
  readonly location: LatLng;
  /** Who is met there: two parcels for one person at one door are one stop. */
  readonly phone: string;
}

const DEFAULT_PAGE_SIZE = 50;
const CODE_ALLOCATION_RETRIES = 5;
/** ~30 km/h — the same urban default the fallback sequencer uses, for planned ETAs. */
const PLANNING_SPEED_MPS = 8.333;

/** A geography point literal for INSERT — lng first, per PostGIS. */
function pointOf(coordinates: LatLng) {
  return sql`ST_SetSRID(ST_MakePoint(${coordinates.lng}, ${coordinates.lat}), 4326)::geography`;
}

/**
 * Dispatch — planning work: which driver, which vehicle, which order
 * (docs/02-domain-model.md §3.9–3.10, docs/04-context-map.md §3.7, Layer 2).
 *
 * The single sanctioned same-layer caller of `shipment` (context-map §2.1):
 * assignment and out-for-delivery transitions are recorded through
 * {@link ShipmentService.recordEvent}, GUARDED by the shipment state machine
 * ({@link checkTransition}) — dispatch never writes shipment state itself, and a
 * transition the machine forbids is simply not attempted. Route stops reference
 * shipment legs by ID, so sequencing a route locks no shipment rows.
 *
 * Optimisation goes through the {@link OptimizationProvider} port; at MVP the
 * deterministic haversine fallback is the only binding (ADR-003).
 */
@Injectable()
export class RouteService {
  constructor(
    private readonly database: DatabaseService,
    private readonly outbox: OutboxService,
    private readonly audit: AuditService,
    private readonly features: FeatureService,
    @Inject(OPTIMIZATION_PROVIDER) private readonly optimizer: OptimizationProvider,
    private readonly shipments: ShipmentService,
    private readonly vehicles: VehicleService,
    private readonly drivers: DriverService,
    private readonly hubs: HubService,
    private readonly addresses: AddressService,
    private readonly stops: RouteStopService,
  ) {}

  // ── Create ─────────────────────────────────────────────────────────────────

  async create(input: unknown): Promise<Route> {
    const dto = parseWithZod(createRouteSchema, input);

    await this.assertAssignable(dto);

    // The route code is a per-tenant, per-day ordinal; a unique-violation retry
    // resolves two dispatchers allocating the day's Nth code at the same instant.
    for (let attempt = 0; attempt < CODE_ALLOCATION_RETRIES; attempt++) {
      try {
        return await this.database.withTenant(async (tx) => {
          const tenantId = TenantContext.requireTenantId();
          const ordinal = await this.nextOrdinal(tx, dto.plannedDate);
          const code = formatRouteCode(dto.plannedDate, ordinal);
          const rows = await tx
            .insert(routes)
            .values({
              tenantId,
              code,
              plannedDate: dto.plannedDate,
              status: "DRAFT",
              ...(dto.driverId === undefined ? {} : { driverId: dto.driverId }),
              ...(dto.vehicleId === undefined ? {} : { vehicleId: dto.vehicleId }),
              ...(dto.startHubId === undefined ? {} : { startHubId: dto.startHubId }),
              ...(dto.endHubId === undefined ? {} : { endHubId: dto.endHubId }),
              ...(dto.plannedStartAt === undefined ? {} : { plannedStartAt: dto.plannedStartAt }),
            })
            .returning();
          return requireRow(rows, "Route");
        });
      } catch (error) {
        if (isUniqueViolation(error, "routes_tenant_code_uq")) {
          continue; // another route took this ordinal; recompute and retry
        }
        throw error;
      }
    }
    throw new ConflictError(
      "ROUTE_CODE_ALLOCATION_FAILED",
      "Could not allocate a unique route code; please retry.",
    );
  }

  /** Changes who drives, with what, from where and when, while it is still a draft. */
  async update(routeId: string, input: unknown): Promise<Route> {
    const dto = parseWithZod(updateRouteSchema, input);
    assertDraft(await this.getById(routeId));
    await this.assertAssignable(dto);
    return this.database.withTenant(async (tx) => {
      const rows = await tx
        .update(routes)
        .set({
          ...(dto.driverId === undefined ? {} : { driverId: dto.driverId }),
          ...(dto.vehicleId === undefined ? {} : { vehicleId: dto.vehicleId }),
          ...(dto.startHubId === undefined ? {} : { startHubId: dto.startHubId }),
          ...(dto.endHubId === undefined ? {} : { endHubId: dto.endHubId }),
          ...(dto.plannedStartAt === undefined ? {} : { plannedStartAt: dto.plannedStartAt }),
          updatedAt: sql`now()`,
        })
        // Again in the write: it may have been published since the check above.
        .where(and(eq(routes.id, routeId), eq(routes.status, "DRAFT")))
        .returning();
      const row = rows[0];
      if (row === undefined) {
        throw notDraft(await this.requireRoute(tx, routeId));
      }
      return row;
    });
  }

  // ── Plan stops ───────────────────────────────────────────────────────────────

  async addStops(routeId: string, input: unknown): Promise<RoutePlan> {
    const dto = parseWithZod(addStopsSchema, input);
    const route = await this.getById(routeId);
    assertDraft(route);

    const legs = await this.shipments.getLegsForPlanning(dto.legIds);
    assertAllLegsFound(dto.legIds, legs);
    assertPlannable(legs);

    // Resolve each leg to a physical stop target (reads via other services, done
    // before the write transaction so it opens no nested transactions).
    const targets = await this.targetsFor(legs);
    const alreadyThere = await this.targetsFor(
      await this.shipments.getLegsForPlanning(
        unique((await this.stops.list(routeId)).flatMap((s) => s.legIds)),
      ),
    );

    await this.database.withTenant(async (tx) => {
      await this.assertLegsNotPlannedElsewhere(tx, routeId, dto.legIds);

      const existing = await tx
        .select()
        .from(routeStops)
        .where(eq(routeStops.routeId, routeId))
        .orderBy(asc(routeStops.sequence));

      // Group incoming legs by their target so several parcels to one building
      // become one stop (domain §3.10). Merge into an existing stop when present.
      const byGroup = new Map<string, string[]>();
      for (const leg of legs) {
        const target = requireTarget(targets, leg.legId);
        const key = stopKey(target);
        const bucket = byGroup.get(key) ?? [];
        bucket.push(leg.legId);
        byGroup.set(key, bucket);
      }

      const tenantId = TenantContext.requireTenantId();
      const serviceDurationOf = await this.stops.serviceDurations(tx, [...targets.values()]);
      let nextSequence = existing.length;
      for (const [key, newLegIds] of byGroup) {
        const target = requireTarget(targets, requireFirst(newLegIds));
        const match = existing.find((s) =>
          s.legIds.some((legId) => {
            const there = alreadyThere.get(legId);
            return there !== undefined && stopKey(there) === key;
          }),
        );
        if (match !== undefined) {
          const merged = unique([...match.legIds, ...newLegIds]);
          await tx
            .update(routeStops)
            .set({ legIds: merged, updatedAt: sql`now()` })
            .where(eq(routeStops.id, match.id));
        } else {
          await tx.insert(routeStops).values({
            tenantId,
            routeId,
            sequence: nextSequence,
            type: target.type,
            location: pointOf(target.location),
            serviceDurationS: serviceDurationOf(target),
            legIds: unique(newLegIds),
            ...(target.addressId === null ? {} : { addressId: target.addressId }),
            ...(target.hubId === null ? {} : { hubId: target.hubId }),
          });
          nextSequence++;
        }
      }

      await this.stops.renumber(tx, routeId);
    });

    return this.getPlan(routeId);
  }

  async removeStops(routeId: string, input: unknown): Promise<RoutePlan> {
    const dto = parseWithZod(removeStopsSchema, input);
    const route = await this.getById(routeId);
    assertDraft(route);

    await this.database.withTenant(async (tx) => {
      await tx
        .delete(routeStops)
        .where(and(eq(routeStops.routeId, routeId), inArray(routeStops.id, [...dto.stopIds])));
      await this.stops.renumber(tx, routeId);
    });

    return this.getPlan(routeId);
  }

  /** The dispatcher's own order, for what they know and the solver does not. */
  async reorder(routeId: string, input: unknown, ctx: DispatchContext): Promise<RoutePlan> {
    const dto = parseWithZod(reorderStopsSchema, input);
    const route = await this.getById(routeId);
    assertDraft(route);
    const located = (await this.stops.list(routeId)).filter(isLocated);
    if (
      dto.stopIds.length !== located.length ||
      new Set(dto.stopIds).size !== located.length ||
      !located.every((stop) => dto.stopIds.includes(stop.id))
    ) {
      throw new BusinessRuleError(
        "STOP_ORDER_INCOMPLETE",
        "The order must name every stop of the route exactly once; reload it and try again.",
      );
    }
    const start = await this.startLocation(route);
    const ordered = orderStops(located, dto.stopIds);
    await this.applyOrder(route, ordered, start, manualOrder(ordered, start), "MANUAL", ctx);
    return this.getPlan(routeId);
  }

  // ── Optimise ───────────────────────────────────────────────────────────────

  async optimize(routeId: string, ctx: DispatchContext): Promise<OptimizeResult> {
    const route = await this.getById(routeId);
    assertDraft(route);

    const tenantId = asTenantId(route.tenantId);
    const enabled = await this.features.isEnabled(tenantId, "ROUTE_OPTIMIZATION_ENABLED");

    const sequenceable = (await this.stops.list(routeId)).filter(isLocated);

    const start = await this.startLocation(route);

    // Feature-gated: when off, keep the dispatcher's manual order (solver MANUAL)
    // and still record the plan distance over that order, so the metrics and the
    // route.optimized contract hold either way (docs/05 §4).
    const output = enabled
      ? await this.optimizer.optimize({
          points: sequenceable.map((s) => ({
            id: s.id,
            location: { lat: s.latitude, lng: s.longitude },
          })),
          ...(start === null ? {} : { start }),
        })
      : manualOrder(sequenceable, start);

    return this.applyOrder(
      route,
      orderStops(sequenceable, output.order),
      start,
      output,
      enabled ? output.solver : "MANUAL",
      ctx,
    );
  }

  /** Writes an order, the arrivals it implies, and the run that produced it. */
  private async applyOrder(
    route: Route,
    ordered: readonly LocatedStop[],
    start: LatLng | null,
    output: OptimizationOutput,
    solver: string,
    ctx: DispatchContext,
  ): Promise<OptimizeResult> {
    const routeId = route.id;
    const usedFallback = solver !== "MANUAL" && output.usedFallback;
    const arrivals = computeArrivals(ordered, start, route.plannedStartAt);
    const serviceTotal = ordered.reduce((sum, s) => sum + s.serviceDurationS, 0);
    const plannedDurationS = output.durationS + serviceTotal;

    const jobId = await this.database.withTenant(async (tx) => {
      // Rewrite the sequence + planned arrival for every stop (DEFERRABLE unique).
      for (let i = 0; i < ordered.length; i++) {
        const s = ordered[i];
        if (s === undefined) {
          continue;
        }
        const arrival = arrivals[i] ?? null;
        await tx
          .update(routeStops)
          .set({
            sequence: i,
            updatedAt: sql`now()`,
            ...(arrival === null ? {} : { plannedArrivalAt: arrival }),
          })
          .where(eq(routeStops.id, s.id));
      }

      const jobRows = await tx
        .insert(optimizationJobs)
        .values({
          tenantId: route.tenantId,
          routeId,
          status: "SUCCEEDED",
          solver,
          usedFallback,
          solveDurationMs: output.solveDurationMs,
          plannedDistanceM: output.distanceM,
          plannedDurationS,
          stopCount: ordered.length,
          completedAt: sql`now()`,
          ...(ctx.actor.actorId === undefined ? {} : { requestedByUserId: ctx.actor.actorId }),
        })
        .returning({ id: optimizationJobs.id });
      const job = jobRows[0];
      if (job === undefined) {
        throw new Error("Optimization job insert returned no row");
      }

      await tx
        .update(routes)
        .set({
          plannedDistanceM: output.distanceM,
          plannedDurationS,
          optimizationJobId: job.id,
          updatedAt: sql`now()`,
        })
        .where(eq(routes.id, routeId));

      await this.outbox.publish(tx, {
        eventType: "route.optimized",
        aggregateType: "route",
        aggregateId: routeId,
        payload: {
          routeId,
          jobId: job.id,
          stopCount: ordered.length,
          plannedDistanceM: output.distanceM,
          plannedDurationS,
          solver,
          solveDurationMs: output.solveDurationMs,
          usedFallback,
          constraintsViolated: [],
        },
      });

      return job.id;
    });

    return {
      routeId,
      jobId,
      stopCount: ordered.length,
      plannedDistanceM: output.distanceM,
      plannedDurationS,
      solver,
      solveDurationMs: output.solveDurationMs,
      usedFallback,
      sequence: ordered.map((s, i) => ({ routeStopId: s.id, sequence: i })),
    };
  }

  // ── Publish ────────────────────────────────────────────────────────────────

  async publish(routeId: string, ctx: DispatchContext): Promise<Route> {
    const route = await this.getById(routeId);
    if (!canRouteTransition(toRouteStatus(route.status), "PUBLISHED")) {
      throw notDraft(route);
    }
    if (route.driverId === null || route.vehicleId === null) {
      throw new BusinessRuleError(
        "ROUTE_NOT_ASSIGNABLE",
        "A route needs a driver and a vehicle before it can be published.",
      );
    }
    const driverId = route.driverId;
    const vehicleId = route.vehicleId;
    // Again, not only when they were chosen: a van goes to the garage and a
    // driver is suspended between the evening's planning and the morning.
    await this.assertAssignable({ driverId, vehicleId });

    await this.database.withTenant((tx) => this.stops.dropEndedFromDraft(tx, routeId));
    const stops = await this.stops.list(routeId);
    if (stops.length === 0) {
      throw new BusinessRuleError("ROUTE_EMPTY", "There is no stop left on this route to publish.");
    }
    const legs = await this.shipments.getLegsForPlanning(unique(stops.flatMap((s) => s.legIds)));

    await this.assertCapacity(vehicleId, legs);
    await this.assertSkills(driverId, legs);
    await this.assertDriverFree(driverId);
    await this.assertMayCarryCash(driverId, legs);

    const legToStop = new Map<string, string>();
    for (const stop of stops) {
      for (const legId of stop.legIds) {
        legToStop.set(legId, stop.id);
      }
    }

    const push = await this.database.withTenant((tx) => driverPushTarget(tx, driverId));

    // Record shipment.assigned FIRST (each its own idempotent transaction), so a
    // partial failure leaves the route DRAFT and the whole publish is retryable —
    // already-assigned legs replay as clean no-ops. A parcel the courier already
    // holds keeps its status and gets its driver: that is what lets the driver
    // see it (I28).
    for (const leg of legs) {
      if (checkTransition(leg.shipmentStatus, "assigned").kind !== "allowed") {
        continue;
      }
      const stopId = legToStop.get(leg.legId);
      if (stopId === undefined) {
        continue;
      }
      await this.shipments.recordEvent(
        leg.shipmentId,
        {
          eventType: "assigned",
          legId: leg.legId,
          routeId,
          routeStopId: stopId,
          driverId,
          // The driver is part of the key: published again for somebody else after
          // a failure half-way, it must not replay the first driver's name.
          idempotencyKey: `assign:${stopId}:${leg.legId}:${driverId}`,
          payload: {
            vehicleId,
            assignmentMode: "MANUAL",
            assignedByUserId: ctx.actor.actorId ?? null,
            trackingNumber: leg.trackingNumber,
            // No push per parcel: route.published below says it once, and a full
            // van would otherwise ring the driver's phone sixty times.
          },
        },
        { actor: ctx.actor },
      );
    }

    const cod = summariseCod(legs);
    return this.database.withTenant(async (tx) => {
      const rows = await tx
        .update(routes)
        .set({
          status: "PUBLISHED",
          publishedAt: sql`now()`,
          updatedAt: sql`now()`,
        })
        .where(eq(routes.id, routeId))
        .returning();
      const updated = requireRow(rows, "Route");

      await tx
        .update(routeStops)
        .set({ locked: true, updatedAt: sql`now()` })
        .where(eq(routeStops.routeId, routeId));

      await this.outbox.publish(tx, {
        eventType: "route.published",
        aggregateType: "route",
        aggregateId: routeId,
        payload: {
          routeId,
          routeCode: updated.code,
          driverId,
          vehicleId,
          plannedDate: updated.plannedDate,
          startHubId: updated.startHubId,
          stopCount: stops.length,
          shipmentCount: cod.shipmentCount,
          codShipmentCount: cod.codShipmentCount,
          totalCodAmountMinor: cod.totalMinor.toString(),
          currency: cod.currency,
          plannedStartAt: updated.plannedStartAt?.toISOString() ?? null,
          publishedByUserId: ctx.actor.actorId ?? null,
          ...push,
        },
      });

      return updated;
    });
  }

  // ── Start / complete / cancel ────────────────────────────────────────────────

  /**
   * The driver leaves: the route is on the road, and the parcels aboard are out
   * for delivery.
   *
   * Safe to repeat, and meant to be: the parcels are sent out one by one after
   * the route is marked started, so a failure half-way is finished by starting it
   * again rather than leaving a van full of parcels nobody marked.
   */
  async start(routeId: string, ctx: DispatchContext): Promise<Route> {
    const route = await this.getById(routeId);
    const status = toRouteStatus(route.status);
    if (status !== "IN_PROGRESS" && !canRouteTransition(status, "IN_PROGRESS")) {
      throw new BusinessRuleError(
        "ROUTE_NOT_STARTABLE",
        `A ${route.status} route cannot be started; only a PUBLISHED route can.`,
      );
    }
    const started = status === "IN_PROGRESS" ? route : await this.markStarted(route);
    await TenantContext.withoutDriverScope(async () => {
      await this.depart(started, await this.openLegsOf(routeId), ctx);
    });
    return started;
  }

  private async markStarted(route: Route): Promise<Route> {
    return this.database
      .withTenant(async (tx) => {
        const rows = await tx
          .update(routes)
          .set({ status: "IN_PROGRESS", actualStartAt: sql`now()`, updatedAt: sql`now()` })
          .where(eq(routes.id, route.id))
          .returning();
        const row = requireRow(rows, "Route");
        await this.outbox.publish(tx, {
          eventType: "route.started",
          aggregateType: "route",
          aggregateId: route.id,
          payload: {
            routeId: route.id,
            driverId: route.driverId,
            occurredAt: new Date().toISOString(),
          },
        });
        return row;
      })
      .catch((error: unknown) => {
        // The partial unique index enforces at most one IN_PROGRESS route per
        // driver (I8); surface it as a clear conflict, not a raw DB error.
        if (isUniqueViolation(error, "routes_one_in_progress_per_driver_uq")) {
          throw new ConflictError(
            "DRIVER_ROUTE_IN_PROGRESS",
            "This driver already has a route in progress.",
          );
        }
        throw error;
      });
  }

  /** The legs still to be served, each with the stop it is on. */
  private async openLegsOf(routeId: string): Promise<PlannedLeg[]> {
    const stopOf = new Map<string, string>();
    for (const stop of await this.stops.list(routeId)) {
      if (stop.status === "PENDING" || stop.status === "ARRIVED") {
        for (const legId of stop.legIds) {
          stopOf.set(legId, stop.id);
        }
      }
    }
    const legs = await this.shipments.getLegsForPlanning([...stopOf.keys()]);
    return legs.flatMap((leg) => {
      const stopId = stopOf.get(leg.legId);
      return stopId === undefined || !OPEN_LEG_STATUSES.has(leg.legStatus) ? [] : [{ leg, stopId }];
    });
  }

  /**
   * Sends out what the driver has, and leaves behind what they cannot have.
   *
   * ⚠️ ONLY WHAT IS ABOARD. Everything planned used to go out with the route, so a
   * parcel still at another hub became "out for delivery", its recipient got the
   * SMS, and custody named a driver who had never seen it. A parcel not collected
   * yet stays on the route: it goes out when the driver collects it.
   */
  private async depart(
    route: Route,
    planned: readonly PlannedLeg[],
    ctx: DispatchContext,
  ): Promise<void> {
    const driverId = route.driverId;
    if (driverId === null || planned.length === 0) {
      return;
    }
    // Without hub scanning nobody records a parcel changing vans at the depot, so
    // the driver leaving with it is the first anyone hears of it.
    const hubsScan = await this.features.isEnabled(asTenantId(route.tenantId), "MULTI_HUB_ENABLED");
    const behind: { legId: string; shipmentId: string; reason: LeftBehindReason }[] = [];
    for (const { leg, stopId } of planned) {
      if (NOT_COLLECTED.has(leg.shipmentStatus) || leg.shipmentStatus === "OUT_FOR_DELIVERY") {
        continue;
      }
      const reason = notAboard(leg, { driverId, startHubId: route.startHubId, hubsScan });
      if (reason !== null) {
        behind.push({ legId: leg.legId, shipmentId: leg.shipmentId, reason });
        continue;
      }
      await this.sendOut(route.id, driverId, leg, stopId, ctx);
    }
    await this.stops.leaveBehind(route, behind);
  }

  private async sendOut(
    routeId: string,
    driverId: string,
    leg: PlanningLeg,
    stopId: string,
    ctx: DispatchContext,
  ): Promise<void> {
    // A parcel going back to its merchant is loaded, not "out for delivery": the
    // recipient who refused it must not be told that it is on its way again.
    const eventType = leg.legType === "RETURN" ? "loaded" : "out_for_delivery";
    if (checkTransition(leg.shipmentStatus, eventType).kind !== "allowed") {
      return;
    }
    await this.shipments.recordEvent(
      leg.shipmentId,
      {
        eventType,
        legId: leg.legId,
        routeId,
        driverId,
        routeStopId: stopId,
        idempotencyKey: `${eventType === "loaded" ? "load" : "ofd"}:${routeId}:${leg.legId}`,
        // Self-contained per event-storming §2.2: the notification consumer
        // needs recipient contact + tracking number to SMS the customer (P3),
        // and it must not import shipment — so the event carries them.
        payload: {
          routeId,
          driverId,
          trackingNumber: leg.trackingNumber,
          recipientName: leg.recipientName,
          recipientPhone: leg.recipientPhone,
        },
      },
      { actor: ctx.actor },
    );
  }

  /** A driver on the road collected a planned parcel: it goes out with them now. */
  async sendOutCollected(shipmentId: string, ctx: DispatchContext): Promise<void> {
    for (const route of await this.liveRoutesOf(shipmentId)) {
      const mine = (await this.openLegsOf(route.id)).filter(
        ({ leg }) =>
          leg.shipmentId === shipmentId &&
          leg.shipmentStatus === "PICKED_UP" &&
          leg.custodyType === "DRIVER" &&
          leg.custodyId === route.driverId,
      );
      await this.depart(route, mine, ctx);
    }
  }

  /**
   * A parcel of a route on the road was booked into a hub: it is not on the van.
   *
   * Read as it stands now, not as the event says. The scan that puts a parcel on
   * the dock in the morning is often handled after the van has left with it.
   */
  async dropReturnedToHub(shipmentId: string): Promise<void> {
    for (const route of await this.liveRoutesOf(shipmentId)) {
      const back = (await this.openLegsOf(route.id)).filter(
        ({ leg }) => leg.shipmentId === shipmentId && leg.custodyType === "HUB",
      );
      await this.stops.leaveBehind(
        route,
        back.map(({ leg }) => ({
          legId: leg.legId,
          shipmentId,
          reason: "BACK_AT_HUB" as const,
        })),
      );
    }
  }

  private async liveRoutesOf(shipmentId: string): Promise<Route[]> {
    return this.database.withTenant((tx) =>
      tx
        .select()
        .from(routes)
        .where(
          and(
            eq(routes.status, "IN_PROGRESS"),
            sql`exists (select 1 from route_stops rs
                         where rs.route_id = ${routes.id}
                           and rs.status in ('PENDING', 'ARRIVED')
                           and rs.leg_ids && array(select l.id from shipment_legs l
                                                    where l.shipment_id = ${shipmentId}))`,
          ),
        ),
    );
  }

  async complete(routeId: string): Promise<Route> {
    const route = await this.getById(routeId);
    if (!canRouteTransition(toRouteStatus(route.status), "COMPLETED")) {
      throw new BusinessRuleError(
        "ROUTE_NOT_COMPLETABLE",
        `A ${route.status} route cannot be completed; only an IN_PROGRESS route can.`,
      );
    }
    // The whole route, not the driver's view of it: a stop whose parcel was given
    // to a colleague is invisible to this driver, and still open.
    const stops = await TenantContext.withoutDriverScope(() => this.stops.list(routeId));
    const open = stops.filter((s) => !TERMINAL_STOP_STATUSES.has(s.status));
    if (open.length > 0) {
      throw new BusinessRuleError(
        "ROUTE_HAS_OPEN_STOPS",
        `Every stop must be completed, failed, or skipped first (${open.length} still open).`,
      );
    }
    const tally = tallyStops(stops);

    return this.database.withTenant(async (tx) => {
      const rows = await tx
        .update(routes)
        .set({
          status: "COMPLETED",
          actualEndAt: sql`now()`,
          // Plan against actual (01-mvp-scope 7.6).
          actualDurationS: sql`extract(epoch from now() - actual_start_at)::int`,
          updatedAt: sql`now()`,
        })
        .where(eq(routes.id, routeId))
        .returning();
      const updated = requireRow(rows, "Route");
      await this.outbox.publish(tx, {
        eventType: "route.completed",
        aggregateType: "route",
        aggregateId: routeId,
        payload: {
          routeId,
          driverId: updated.driverId,
          stopsCompleted: tally.completed,
          stopsFailed: tally.failed,
          stopsSkipped: tally.skipped,
          occurredAt: new Date().toISOString(),
        },
      });
      return updated;
    });
  }

  /**
   * Calls a route off. What was not done goes back to be planned again (§3.9
   * rule 5); what the driver already has with them stays in their custody until a
   * hub or another command takes it, because that is where it is.
   */
  async cancel(routeId: string, input: unknown): Promise<Route> {
    const dto = parseWithZod(cancelRouteSchema, input);
    const route = await this.getById(routeId);
    if (!canRouteTransition(toRouteStatus(route.status), "CANCELLED")) {
      throw new BusinessRuleError("ROUTE_TERMINAL", `A ${route.status} route cannot be cancelled.`);
    }
    const openLegs = (await this.stops.list(routeId))
      .filter((stop) => !TERMINAL_STOP_STATUSES.has(stop.status))
      .flatMap((stop) => stop.legIds);
    const cancelled = await this.database.withTenant(async (tx) => {
      const rows = await tx
        .update(routes)
        .set({ status: "CANCELLED", cancelReason: dto.reason, updatedAt: sql`now()` })
        .where(eq(routes.id, routeId))
        .returning();
      const row = requireRow(rows, "Route");
      await this.outbox.publish(tx, {
        eventType: "route.cancelled",
        aggregateType: "route",
        aggregateId: routeId,
        payload: {
          routeId,
          routeCode: row.code,
          driverId: row.driverId,
          previousStatus: route.status,
          releasedLegIds: openLegs,
          occurredAt: new Date().toISOString(),
        },
      });
      await this.audit.record(tx, {
        action: "route.cancelled",
        resourceType: "route",
        resourceId: routeId,
        context: { code: row.code, from: route.status, reason: dto.reason },
      });
      return row;
    });
    await this.shipments.releaseLegs(openLegs);
    return cancelled;
  }

  // ── Queries ──────────────────────────────────────────────────────────────────

  async getById(id: string): Promise<Route> {
    return this.database.withTenant(async (tx) => this.requireRoute(tx, id));
  }

  /** One route with the names, progress and delay the board shows. */
  async getSummary(id: string): Promise<RouteSummary> {
    return this.database.withTenant(async (tx) => {
      const summary = (await summarise(tx, [await this.requireRoute(tx, id)]))[0];
      if (summary === undefined) {
        throw new NotFoundError("Route");
      }
      return summary;
    });
  }

  async list(input: unknown = {}): Promise<RoutePage> {
    const dto = parseWithZod(listRoutesSchema, input);
    const limit = dto.limit ?? DEFAULT_PAGE_SIZE;
    return this.database.withTenant(async (tx) => {
      const conditions = [
        ...(dto.status === undefined ? [] : [eq(routes.status, dto.status)]),
        ...(dto.driverId === undefined ? [] : [eq(routes.driverId, dto.driverId)]),
        ...(dto.plannedDate === undefined ? [] : [eq(routes.plannedDate, dto.plannedDate)]),
        ...(dto.cursor === undefined ? [] : [lt(routes.id, dto.cursor)]),
      ];
      const rows = await tx
        .select()
        .from(routes)
        .where(conditions.length > 0 ? and(...conditions) : undefined)
        .orderBy(desc(routes.id))
        .limit(limit + 1);
      if (rows.length > limit) {
        const items = await summarise(tx, rows.slice(0, limit));
        return { items, nextCursor: items.at(-1)?.id ?? null };
      }
      return { items: await summarise(tx, rows), nextCursor: null };
    });
  }

  async getStops(routeId: string): Promise<RouteStopView[]> {
    await this.getById(routeId); // 404 if absent / other tenant
    return this.stops.list(routeId);
  }

  /** The driver's day — the single payload the app caches for offline operation. */
  async getManifest(routeId: string): Promise<ManifestView> {
    const route = await this.getById(routeId);
    const stops = await this.stops.list(routeId);
    const legs = await this.shipments.getLegsForPlanning(unique(stops.flatMap((s) => s.legIds)));
    const legById = new Map<string, PlanningLeg>(legs.map((l) => [l.legId, l]));
    const addressById = await this.addresses.getManyByIds(stops.flatMap((s) => s.addressId ?? []));

    let codExpected = 0n;
    const seenShipments = new Set<string>();
    const manifestStops: ManifestStop[] = stops.map((stop) => {
      const shipmentMap = new Map<string, ManifestStopShipment>();
      for (const legId of stop.legIds) {
        const leg = legById.get(legId);
        if (leg === undefined) {
          continue;
        }
        if (!shipmentMap.has(leg.shipmentId)) {
          shipmentMap.set(leg.shipmentId, {
            shipmentId: leg.shipmentId,
            trackingNumber: leg.trackingNumber,
            recipientName: leg.recipientName,
            recipientPhone: leg.recipientPhone,
            parcelCount: leg.parcelCount,
            codAmountMinor: leg.codAmountMinor,
            currency: leg.currency,
            status: leg.shipmentStatus,
          });
          if (!seenShipments.has(leg.shipmentId)) {
            seenShipments.add(leg.shipmentId);
            codExpected += leg.codAmountMinor;
          }
        }
      }
      return {
        id: stop.id,
        sequence: stop.sequence,
        type: stop.type,
        status: stop.status,
        latitude: stop.latitude,
        longitude: stop.longitude,
        plannedArrivalAt: stop.plannedArrivalAt,
        actualArrivalAt: stop.actualArrivalAt,
        actualDepartureAt: stop.actualDepartureAt,
        failureReason: stop.failureReason,
        addressId: stop.addressId,
        address: addressText(addressById.get(stop.addressId ?? "")),
        shipments: [...shipmentMap.values()],
      };
    });

    return {
      routeId,
      code: route.code,
      status: toRouteStatus(route.status),
      plannedDate: route.plannedDate,
      driverId: route.driverId,
      vehicleId: route.vehicleId,
      startHubId: route.startHubId,
      summary: {
        stopsTotal: stops.length,
        stopsCompleted: stops.filter((s) => s.status === "COMPLETED").length,
        codExpectedMinor: codExpected,
      },
      stops: manifestStops,
    };
  }

  // ── Internals ────────────────────────────────────────────────────────────────

  private async requireRoute(tx: TenantTransaction, id: string): Promise<Route> {
    const rows = await tx.select().from(routes).where(eq(routes.id, id)).limit(1);
    const row = rows[0];
    if (row === undefined) {
      throw new NotFoundError("Route");
    }
    return row;
  }

  /**
   * The route with its stops and load.
   *
   * Public so the bon de distribution can assemble a manifest without
   * re-deriving the stop order — the paper must follow the order the driver
   * actually drives, which only this method knows.
   */
  async getPlan(routeId: string): Promise<RoutePlan> {
    const route = await this.getById(routeId);
    const stops = await this.stops.list(routeId);
    const legs = await this.shipments.getLegsForPlanning(unique(stops.flatMap((s) => s.legIds)));
    const load = summariseLoad(legs);
    const capacity =
      route.vehicleId === null ? null : await this.vehicles.capacityOf(route.vehicleId);
    return {
      route,
      stops,
      capacity: {
        parcels: load.parcels,
        weightGrams: load.weightGrams,
        volumeCm3: load.volumeCm3,
        capacity,
      },
    };
  }

  private async nextOrdinal(tx: TenantTransaction, plannedDate: string): Promise<number> {
    const rows = await tx
      .select({ count: sql<number>`count(*)::int` })
      .from(routes)
      .where(eq(routes.plannedDate, plannedDate));
    return (rows[0]?.count ?? 0) + 1;
  }

  /** What each leg resolves to on the ground, with one read per kind of place. */
  async targetsFor(legs: readonly PlanningLeg[]): Promise<ReadonlyMap<string, StopTarget>> {
    const addressById = await this.addresses.getManyByIds(
      legs.flatMap((leg) => (leg.legType === "PICKUP" ? leg.fromAddressId : leg.toAddressId) ?? []),
    );
    const targets = new Map<string, StopTarget>();
    for (const leg of legs) {
      targets.set(leg.legId, await this.targetForLeg(leg, addressById));
    }
    return targets;
  }

  private async targetForLeg(
    leg: PlanningLeg,
    addressById: ReadonlyMap<string, AddressView>,
  ): Promise<StopTarget> {
    const type = leg.legType === "PICKUP" ? "PICKUP" : "DELIVERY";
    const addressId = type === "PICKUP" ? leg.fromAddressId : leg.toAddressId;
    if (addressId !== null) {
      const address = addressById.get(addressId);
      if (address === undefined) {
        throw new NotFoundError("Address");
      }
      if (address.latitude === null || address.longitude === null) {
        // Low/zero geocode confidence leaves an address unlocatable; it cannot be
        // sequenced. This is the MENA address-quality control surfacing in dispatch.
        throw new BusinessRuleError(
          "GEOCODE_CONFIDENCE_TOO_LOW",
          `The address of ${leg.trackingNumber} is not on the map yet; place it before planning it.`,
        );
      }
      return {
        type,
        addressId,
        hubId: null,
        location: { lat: address.latitude, lng: address.longitude },
        phone: leg.recipientPhone,
      };
    }
    if (type === "DELIVERY" && leg.toHubId !== null) {
      const hub = await this.hubs.getById(leg.toHubId);
      return {
        type: "HUB_UNLOAD",
        addressId: null,
        hubId: leg.toHubId,
        location: { lat: hub.latitude, lng: hub.longitude },
        phone: "",
      };
    }
    throw new BusinessRuleError(
      "STOP_TARGET_MISSING",
      `Leg ${leg.legId} has no address or hub to visit.`,
    );
  }

  private async startLocation(route: Route): Promise<LatLng | null> {
    if (route.startHubId === null) {
      return null;
    }
    const hub = await this.hubs.getById(route.startHubId);
    return { lat: hub.latitude, lng: hub.longitude };
  }

  /**
   * A leg waits on at most one route. Only a stop somebody still has to visit
   * counts: a parcel whose delivery failed on the morning's route, or whose stop
   * was skipped, is there to be planned again.
   */
  private async assertLegsNotPlannedElsewhere(
    tx: TenantTransaction,
    routeId: string,
    legIds: readonly string[],
  ): Promise<void> {
    const rows = await tx
      .select({ code: routes.code })
      .from(routeStops)
      .innerJoin(routes, eq(routeStops.routeId, routes.id))
      .where(
        and(
          sql`${routeStops.legIds} && ${uuidArray(legIds)}`,
          ne(routes.id, routeId),
          inArray(routeStops.status, [...OPEN_STOP_STATUSES]),
          notInArray(routes.status, ["COMPLETED", "CANCELLED"]),
        ),
      )
      .limit(1);
    const other = rows[0];
    if (other !== undefined) {
      throw new ConflictError(
        "LEG_ALREADY_PLANNED",
        `One or more of these parcels are already planned on route ${other.code}.`,
      );
    }
  }

  /** Whoever and whatever is named exists and can work today. */
  private async assertAssignable(choice: {
    readonly driverId?: string | null | undefined;
    readonly vehicleId?: string | null | undefined;
    readonly startHubId?: string | null | undefined;
    readonly endHubId?: string | null | undefined;
  }): Promise<void> {
    if (typeof choice.driverId === "string") {
      const driver = await this.drivers.getById(choice.driverId);
      if (driver.status !== "ACTIVE") {
        throw new BusinessRuleError(
          "DRIVER_NOT_ACTIVE",
          `This driver is ${driver.status} and cannot be given a route.`,
        );
      }
    }
    if (typeof choice.vehicleId === "string") {
      const vehicle = await this.vehicles.getById(choice.vehicleId);
      if (vehicle.status !== "ACTIVE") {
        throw new BusinessRuleError(
          "VEHICLE_NOT_ACTIVE",
          `This vehicle is ${vehicle.status} and cannot be given a route.`,
        );
      }
    }
    for (const hubId of [choice.startHubId, choice.endHubId]) {
      if (typeof hubId === "string") {
        await this.hubs.getById(hubId);
      }
    }
  }

  /**
   * A driver whose cash is disputed collects no more until it is settled
   * (§3.13 rule 8). Parcels with nothing to collect are not affected.
   */
  private async assertMayCarryCash(driverId: string, legs: readonly PlanningLeg[]): Promise<void> {
    if (legs.every((leg) => leg.codAmountMinor === 0n)) {
      return;
    }
    const disputed = await this.database.withTenant((tx) =>
      tx.execute(sql`select 1 from cod_remittances
                      where driver_id = ${driverId} and status = 'DISPUTED' limit 1`),
    );
    if (disputed.length > 0) {
      throw new BusinessRuleError(
        "DRIVER_COD_FROZEN",
        "This driver has a disputed cash handover. Settle it, or give them a route without cash on delivery.",
      );
    }
  }

  private async assertCapacity(vehicleId: string, legs: readonly PlanningLeg[]): Promise<void> {
    const capacity = await this.vehicles.capacityOf(vehicleId);
    const load = summariseLoad(legs);
    // A dimension of 0 means "unspecified" — do not fail a route on an unset limit.
    if (capacity.parcels > 0 && load.parcels > capacity.parcels) {
      throw capacityExceeded("parcels", load.parcels, capacity.parcels);
    }
    if (capacity.weightGrams > 0 && load.weightGrams > capacity.weightGrams) {
      throw capacityExceeded("weightGrams", load.weightGrams, capacity.weightGrams);
    }
    if (capacity.volumeCm3 > 0 && load.volumeCm3 > capacity.volumeCm3) {
      throw capacityExceeded("volumeCm3", load.volumeCm3, capacity.volumeCm3);
    }
  }

  private async assertSkills(driverId: string, legs: readonly PlanningLeg[]): Promise<void> {
    const required = unique(legs.flatMap((l) => l.requiredSkills));
    if (required.length === 0) {
      return;
    }
    const driver = await this.drivers.getById(driverId);
    const held = new Set(driver.skills);
    const missing = required.filter((s) => !held.has(s));
    if (missing.length > 0) {
      throw new BusinessRuleError(
        "DRIVER_MISSING_SKILL",
        `The assigned driver lacks required skill(s): ${missing.join(", ")}.`,
      );
    }
  }

  private async assertDriverFree(driverId: string): Promise<void> {
    const inProgress = await this.database.withTenant(async (tx) =>
      tx
        .select({ id: routes.id })
        .from(routes)
        .where(and(eq(routes.driverId, driverId), eq(routes.status, "IN_PROGRESS")))
        .limit(1),
    );
    if (inProgress.length > 0) {
      throw new ConflictError(
        "DRIVER_ROUTE_IN_PROGRESS",
        "This driver already has a route in progress.",
      );
    }
  }
}

// ── Pure helpers ────────────────────────────────────────────────────────────────

/**
 * Where the driver's phone receives push, carried in the event payload so the
 * notification module needs no domain lookup (self-contained payload, §2.2).
 * A driver whose app never registered has a null token: a clean no-op there.
 */
interface DriverPushTarget {
  readonly driverDeviceToken: string | null;
  readonly recipientLocale: string;
}

async function driverPushTarget(
  tx: TenantTransaction,
  driverId: string,
): Promise<DriverPushTarget> {
  const rows = await tx.execute<{ device_token: string | null; locale: string }>(
    sql`SELECT device_token, locale FROM drivers WHERE id = ${driverId} LIMIT 1`,
  );
  return {
    driverDeviceToken: rows[0]?.device_token ?? null,
    recipientLocale: rows[0]?.locale ?? "fr",
  };
}

function requireRow(rows: Route[], label: string): Route {
  const row = rows[0];
  if (row === undefined) {
    throw new Error(`${label} write returned no row`);
  }
  return row;
}

function assertDraft(route: Route): void {
  if (route.status !== "DRAFT") {
    throw notDraft(route);
  }
}

function notDraft(route: Route): BusinessRuleError {
  return new BusinessRuleError(
    "ROUTE_NOT_DRAFT",
    `This route is ${route.status}; only a DRAFT route can be edited.`,
  );
}

function assertAllLegsFound(requested: readonly string[], found: readonly PlanningLeg[]): void {
  const foundIds = new Set(found.map((l) => l.legId));
  const missing = requested.filter((id) => !foundIds.has(id));
  if (missing.length > 0) {
    throw new NotFoundError("ShipmentLeg");
  }
}

function addressText(address: AddressView | undefined): ManifestStop["address"] {
  return address === undefined
    ? null
    : { line1: streetLine(address), city: address.city, accessNotes: address.accessNotes };
}

/** A leg that is still to be done (docs/02 §3.7). */
const OPEN_LEG_STATUSES: ReadonlySet<string> = new Set(["PLANNED", "ASSIGNED", "IN_PROGRESS"]);
/** Nobody at the courier has the parcel yet. */
const NOT_COLLECTED: ReadonlySet<string> = new Set(["CREATED", "ASSIGNED"]);
/** With a driver on the road, or finished: not something to plan now. */
const NOT_PLANNABLE: ReadonlySet<string> = new Set([
  "OUT_FOR_DELIVERY",
  "DELIVERED",
  "RETURNED",
  "CANCELLED",
]);

interface PlannedLeg {
  readonly leg: PlanningLeg;
  readonly stopId: string;
}

function assertPlannable(legs: readonly PlanningLeg[]): void {
  const refused = legs.find(
    (leg) => !OPEN_LEG_STATUSES.has(leg.legStatus) || NOT_PLANNABLE.has(leg.shipmentStatus),
  );
  if (refused !== undefined) {
    throw new BusinessRuleError(
      "SHIPMENT_NOT_PLANNABLE",
      `${refused.trackingNumber} is ${refused.shipmentStatus} and cannot be put on a route now.`,
    );
  }
}

/** Why the departing driver cannot have this parcel, or null when they do. */
function notAboard(
  leg: PlanningLeg,
  van: { driverId: string; startHubId: string | null; hubsScan: boolean },
): LeftBehindReason | null {
  if (leg.shipmentStatus === "IN_TRANSIT") {
    return "IN_TRANSIT";
  }
  if (leg.custodyId === null) {
    return null; // collected by office staff: nobody else is on record as having it
  }
  if (leg.custodyType === "HUB") {
    return van.startHubId === null || leg.custodyId === van.startHubId ? null : "AT_ANOTHER_HUB";
  }
  return leg.custodyType === "DRIVER" && leg.custodyId !== van.driverId && van.hubsScan
    ? "HELD_BY_ANOTHER_DRIVER"
    : null;
}

function tallyStops(stops: readonly RouteStopView[]): {
  completed: number;
  failed: number;
  skipped: number;
} {
  return {
    completed: stops.filter((s) => s.status === "COMPLETED").length,
    failed: stops.filter((s) => s.status === "FAILED").length,
    skipped: stops.filter((s) => s.status === "SKIPPED").length,
  };
}

function summariseLoad(legs: readonly PlanningLeg[]): {
  parcels: number;
  weightGrams: number;
  volumeCm3: number;
} {
  return legs.reduce(
    (acc, l) => ({
      parcels: acc.parcels + l.parcelCount,
      weightGrams: acc.weightGrams + l.weightGrams,
      volumeCm3: acc.volumeCm3 + (l.volumeCm3 ?? 0),
    }),
    { parcels: 0, weightGrams: 0, volumeCm3: 0 },
  );
}

function summariseCod(legs: readonly PlanningLeg[]): {
  shipmentCount: number;
  codShipmentCount: number;
  totalMinor: bigint;
  currency: string | null;
} {
  const perShipment = new Map<string, { cod: bigint; currency: string }>();
  for (const leg of legs) {
    if (!perShipment.has(leg.shipmentId)) {
      perShipment.set(leg.shipmentId, { cod: leg.codAmountMinor, currency: leg.currency });
    }
  }
  let total = 0n;
  let codCount = 0;
  let currency: string | null = null;
  for (const { cod, currency: c } of perShipment.values()) {
    total += cod;
    if (cod > 0n) {
      codCount++;
    }
    currency ??= c;
  }
  return {
    shipmentCount: perShipment.size,
    codShipmentCount: codCount,
    totalMinor: total,
    currency,
  };
}

function capacityExceeded(dimension: string, load: number, limit: number): BusinessRuleError {
  return new BusinessRuleError(
    "CAPACITY_EXCEEDED",
    `Planned load exceeds vehicle ${dimension} capacity (${load} > ${limit}).`,
  );
}

/**
 * What makes two parcels one stop: the same hub, the same address, or the same
 * person at the same point.
 *
 * The address id alone never matched in practice. Every imported parcel gets its
 * own address row, so ten parcels for one shop were ten stops at one door.
 */
function stopKey(target: StopTarget): string {
  if (target.hubId !== null) {
    return `${target.type}:hub:${target.hubId}`;
  }
  const { lat, lng } = target.location;
  return `${target.type}:${target.phone}:${lat.toFixed(5)}:${lng.toFixed(5)}`;
}

function requireTarget(targets: ReadonlyMap<string, StopTarget>, legId: string): StopTarget {
  const t = targets.get(legId);
  if (t === undefined) {
    throw new Error(`no resolved target for leg ${legId}`);
  }
  return t;
}

function requireFirst(ids: readonly string[]): string {
  const first = ids[0];
  if (first === undefined) {
    throw new Error("empty leg group");
  }
  return first;
}

function unique(values: readonly string[]): string[] {
  return [...new Set(values)];
}

type LocatedStop = RouteStopView & { latitude: number; longitude: number };

function isLocated(stop: RouteStopView): stop is LocatedStop {
  return stop.latitude !== null && stop.longitude !== null;
}

/** Names, progress and delay for a page of routes, in one read. */
async function summarise(tx: TenantTransaction, page: readonly Route[]): Promise<RouteSummary[]> {
  if (page.length === 0) {
    return [];
  }
  const rows = await tx.execute<{
    id: string;
    driver_name: string | null;
    vehicle_plate: string | null;
    start_hub_name: string | null;
    total: number;
    completed: number;
    failed: number;
    skipped: number;
    parcels: number;
    delay_minutes: number | null;
  }>(sql`
    select r.id,
           (select d.full_name from drivers d where d.id = r.driver_id) as driver_name,
           (select v.plate_number from vehicles v where v.id = r.vehicle_id) as vehicle_plate,
           (select h.name from hubs h where h.id = r.start_hub_id) as start_hub_name,
           s.total, s.completed, s.failed, s.skipped, s.parcels,
           case r.status
             when 'IN_PROGRESS'
               then greatest(0, floor(extract(epoch from now() - s.next_arrival) / 60))::int
             when 'PUBLISHED'
               then greatest(0, floor(extract(epoch from now() - r.planned_start_at) / 60))::int
           end as delay_minutes
      from routes r
      cross join lateral (
        select count(*)::int as total,
               count(*) filter (where rs.status = 'COMPLETED')::int as completed,
               count(*) filter (where rs.status = 'FAILED')::int as failed,
               count(*) filter (where rs.status = 'SKIPPED')::int as skipped,
               coalesce(sum(cardinality(rs.leg_ids)), 0)::int as parcels,
               min(rs.planned_arrival_at)
                 filter (where rs.status in ('PENDING', 'ARRIVED')) as next_arrival
          from route_stops rs where rs.route_id = r.id) s
     where r.id = any (${uuidArray(page.map((route) => route.id))})`);
  const byId = new Map(rows.map((row) => [row.id, row]));
  return page.map((route) => {
    const row = byId.get(route.id);
    return {
      ...route,
      driverName: row?.driver_name ?? null,
      vehiclePlate: row?.vehicle_plate ?? null,
      startHubName: row?.start_hub_name ?? null,
      progress: {
        total: row?.total ?? 0,
        completed: row?.completed ?? 0,
        failed: row?.failed ?? 0,
        skipped: row?.skipped ?? 0,
        parcels: row?.parcels ?? 0,
      },
      delayMinutes: row?.delay_minutes ?? null,
    };
  });
}

/** Keeps the stops' current order (feature flag off — no re-sequencing). */
function manualOrder(
  stops: readonly LocatedStop[],
  start: LatLng | null,
): {
  order: string[];
  distanceM: number;
  durationS: number;
  solver: "HAVERSINE_NN_2OPT";
  usedFallback: false;
  solveDurationMs: number;
} {
  let distance = 0;
  let prev = start;
  for (const stop of stops) {
    const here = { lat: stop.latitude, lng: stop.longitude };
    if (prev !== null) {
      distance += haversineMetres(prev, here);
    }
    prev = here;
  }
  const rounded = Math.round(distance);
  return {
    order: stops.map((s) => s.id),
    distanceM: rounded,
    durationS: Math.round(rounded / PLANNING_SPEED_MPS),
    solver: "HAVERSINE_NN_2OPT",
    usedFallback: false,
    solveDurationMs: 0,
  };
}

/** Reorders `stops` to match the optimiser's id order, appending any it omitted. */
function orderStops(stops: readonly LocatedStop[], order: readonly string[]): LocatedStop[] {
  const byId = new Map(stops.map((s) => [s.id, s]));
  const ordered: LocatedStop[] = [];
  for (const id of order) {
    const s = byId.get(id);
    if (s !== undefined) {
      ordered.push(s);
      byId.delete(id);
    }
  }
  for (const s of byId.values()) {
    ordered.push(s);
  }
  return ordered;
}

/** Cumulative planned arrival per stop from the route start, or nulls if unstarted. */
function computeArrivals(
  ordered: readonly LocatedStop[],
  start: LatLng | null,
  plannedStartAt: Date | null,
): (Date | null)[] {
  if (plannedStartAt === null) {
    return ordered.map(() => null);
  }
  const arrivals: (Date | null)[] = [];
  let cursorMs = plannedStartAt.getTime();
  let prev = start;
  for (const stop of ordered) {
    const here = { lat: stop.latitude, lng: stop.longitude };
    const travelS = prev === null ? 0 : haversineMetres(prev, here) / PLANNING_SPEED_MPS;
    cursorMs += travelS * 1000;
    arrivals.push(new Date(cursorMs));
    cursorMs += stop.serviceDurationS * 1000;
    prev = here;
  }
  return arrivals;
}
