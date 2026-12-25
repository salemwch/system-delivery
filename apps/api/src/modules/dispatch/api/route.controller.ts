import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Query,
} from "@nestjs/common";
import { z } from "zod";

import { zodBody } from "../../../shared/http/index.js";
import { CurrentPrincipal, RequirePermissions } from "../../identity/index.js";
import type { Principal } from "../../identity/index.js";
import { RouteService } from "../application/route.service.js";
import { RouteStopService } from "../application/route-stop.service.js";
import type { RouteStopView } from "../application/route-stop.service.js";
import type {
  CapacityUtilisation,
  DispatchContext,
  OptimizeResult,
  RoutePlan,
  RouteSummary,
} from "../application/route.service.js";
import { AssignmentService } from "../application/assignment.service.js";
import { DistributionNoteService } from "../application/distribution-note.service.js";
import { mayReadCod, toManifestResponse } from "../application/manifest-response.js";
import type { ManifestResponse } from "../application/manifest-response.js";
import { CurrencyService } from "../../../shared/money/index.js";
import type { ScoredDriver } from "../application/assignment.service.js";
import type { Route } from "../domain/schema.js";
import {
  addStopsSchema,
  cancelRouteSchema,
  createRouteSchema,
  removeStopsSchema,
  reorderStopsSchema,
  skipStopSchema,
  suggestDriversSchema,
  updateRouteSchema,
} from "../domain/dtos.js";

const listQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(200).optional(),
  cursor: z.string().min(1).optional(),
  status: z
    .enum(["DRAFT", "OPTIMIZING", "PUBLISHED", "IN_PROGRESS", "COMPLETED", "CANCELLED"])
    .optional(),
  driverId: z.string().min(1).optional(),
  plannedDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/u)
    .optional(),
});

interface RouteResponse {
  readonly id: string;
  readonly code: string;
  readonly driverId: string | null;
  readonly vehicleId: string | null;
  readonly startHubId: string | null;
  readonly endHubId: string | null;
  readonly plannedDate: string;
  readonly status: string;
  readonly plannedStartAt: string | null;
  readonly plannedEndAt: string | null;
  readonly actualStartAt: string | null;
  readonly actualEndAt: string | null;
  readonly plannedDistanceM: number | null;
  readonly plannedDurationS: number | null;
  readonly actualDistanceM: number | null;
  readonly actualDurationS: number | null;
  readonly stopCount: number;
  readonly optimizationJobId: string | null;
  readonly publishedAt: string | null;
  readonly cancelReason: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
}

type RouteSummaryResponse = RouteResponse &
  Pick<RouteSummary, "driverName" | "vehiclePlate" | "startHubName" | "progress" | "delayMinutes">;

interface PageResponse<T> {
  readonly data: readonly T[];
  readonly page: { readonly nextCursor: string | null; readonly hasMore: boolean };
}

function dispatchCtx(principal: Principal): DispatchContext {
  return {
    actor: { actorType: "DISPATCHER", actorId: principal.userId },
  };
}

const documentQuerySchema = z.object({ locale: z.enum(["ar", "fr", "en"]).optional() });

@Controller("v1/routes")
export class RouteController {
  constructor(
    private readonly routes: RouteService,
    private readonly stops: RouteStopService,
    private readonly assignments: AssignmentService,
    private readonly distributionNotes: DistributionNoteService,
    private readonly currencies: CurrencyService,
  ) {}

  /**
   * Bon de distribution — the manifest the driver signs for.
   *
   * `route:read` rather than a new permission: whoever may look at a route may
   * print the paper version of it, and a permission nobody can articulate the
   * difference for is a permission that gets granted by accident.
   */
  @Get(":id/distribution-note")
  @RequirePermissions("route:read")
  @Header("content-type", "text/html; charset=utf-8")
  // A manifest is a snapshot of a live route. Caching it means a driver leaves
  // with yesterday's stop list after a parcel was added.
  @Header("cache-control", "no-store")
  async distributionNote(
    @Param("id") id: string,
    @Query() query: unknown,
    @CurrentPrincipal() principal: Principal,
  ): Promise<string> {
    const { locale } = documentQuerySchema.parse(query);
    const showCod = mayReadCod(principal.permissions);
    return (await this.distributionNotes.render(id, { locale, showCod })).html;
  }

  @Post()
  @RequirePermissions("route:create")
  async create(
    @Body(zodBody(createRouteSchema)) body: z.infer<typeof createRouteSchema>,
  ): Promise<RouteResponse> {
    const route = await this.routes.create(body);
    return toResponse(route);
  }

  @Get()
  @RequirePermissions("route:read")
  async list(@Query() query: unknown): Promise<PageResponse<RouteSummaryResponse>> {
    const parsed = listQuerySchema.parse(query);
    const page = await this.routes.list({
      ...(parsed.limit === undefined ? {} : { limit: parsed.limit }),
      ...(parsed.cursor === undefined ? {} : { cursor: parsed.cursor }),
      ...(parsed.status === undefined ? {} : { status: parsed.status }),
      ...(parsed.driverId === undefined ? {} : { driverId: parsed.driverId }),
      ...(parsed.plannedDate === undefined ? {} : { plannedDate: parsed.plannedDate }),
    });
    return {
      data: page.items.map(toSummaryResponse),
      page: { nextCursor: page.nextCursor, hasMore: page.nextCursor !== null },
    };
  }

  @Get(":id")
  @RequirePermissions("route:read")
  async getById(
    @Param("id") id: string,
  ): Promise<RouteSummaryResponse & { readonly load: CapacityUtilisation }> {
    const [route, plan] = await Promise.all([this.routes.getSummary(id), this.routes.getPlan(id)]);
    return { ...toSummaryResponse(route), load: plan.capacity };
  }

  /** Who drives, with what, from where and when. Drafts only. */
  @Patch(":id")
  @RequirePermissions("route:create")
  async update(
    @Param("id") id: string,
    @Body(zodBody(updateRouteSchema)) body: z.infer<typeof updateRouteSchema>,
  ): Promise<RouteResponse> {
    return toResponse(await this.routes.update(id, body));
  }

  /** The driver's day. Money as decimal strings with their exponent (manifest-response.ts). */
  @Get(":id/manifest")
  @RequirePermissions("route:read")
  async getManifest(
    @Param("id") id: string,
    @CurrentPrincipal() principal: Principal,
  ): Promise<ManifestResponse> {
    return toManifestResponse(await this.routes.getManifest(id), this.currencies, {
      showCod: mayReadCod(principal.permissions),
    });
  }

  @Post(":id/stops")
  @HttpCode(HttpStatus.OK)
  @RequirePermissions("route:create")
  async addStops(
    @Param("id") id: string,
    @Body(zodBody(addStopsSchema)) body: z.infer<typeof addStopsSchema>,
  ): Promise<RoutePlan> {
    return this.routes.addStops(id, body);
  }

  @Post(":id/stops/remove")
  @HttpCode(HttpStatus.OK)
  @RequirePermissions("route:create")
  async removeStops(
    @Param("id") id: string,
    @Body(zodBody(removeStopsSchema)) body: z.infer<typeof removeStopsSchema>,
  ): Promise<RoutePlan> {
    return this.routes.removeStops(id, body);
  }

  /** The dispatcher's own order, naming every stop. */
  @Post(":id/stops/order")
  @HttpCode(HttpStatus.OK)
  @RequirePermissions("route:create")
  async reorder(
    @Param("id") id: string,
    @Body(zodBody(reorderStopsSchema)) body: z.infer<typeof reorderStopsSchema>,
    @CurrentPrincipal() principal: Principal,
  ): Promise<RoutePlan> {
    return this.routes.reorder(id, body, dispatchCtx(principal));
  }

  /** The driver will not go there. Needs a reason, and raises an exception (§3.10 rule 6). */
  @Post(":id/stops/:stopId/skip")
  @HttpCode(HttpStatus.OK)
  @RequirePermissions("route:publish")
  async skipStop(
    @Param("id") id: string,
    @Param("stopId") stopId: string,
    @Body(zodBody(skipStopSchema)) body: z.infer<typeof skipStopSchema>,
  ): Promise<RouteStopView> {
    return this.stops.skip(id, stopId, body);
  }

  @Post(":id/optimize")
  @HttpCode(HttpStatus.OK)
  @RequirePermissions("route:optimize")
  async optimize(
    @Param("id") id: string,
    @CurrentPrincipal() principal: Principal,
  ): Promise<OptimizeResult> {
    return this.routes.optimize(id, dispatchCtx(principal));
  }

  @Post(":id/publish")
  @HttpCode(HttpStatus.OK)
  @RequirePermissions("route:publish")
  async publish(
    @Param("id") id: string,
    @CurrentPrincipal() principal: Principal,
  ): Promise<RouteResponse> {
    const route = await this.routes.publish(id, dispatchCtx(principal));
    return toResponse(route);
  }

  @Post(":id/start")
  @HttpCode(HttpStatus.OK)
  @RequirePermissions("route:publish")
  async start(
    @Param("id") id: string,
    @CurrentPrincipal() principal: Principal,
  ): Promise<RouteResponse> {
    const route = await this.routes.start(id, dispatchCtx(principal));
    return toResponse(route);
  }

  @Post(":id/complete")
  @HttpCode(HttpStatus.OK)
  @RequirePermissions("route:publish")
  async complete(@Param("id") id: string): Promise<RouteResponse> {
    const route = await this.routes.complete(id);
    return toResponse(route);
  }

  @Post(":id/cancel")
  @HttpCode(HttpStatus.OK)
  @RequirePermissions("route:publish")
  async cancel(
    @Param("id") id: string,
    @Body(zodBody(cancelRouteSchema)) body: z.infer<typeof cancelRouteSchema>,
  ): Promise<RouteResponse> {
    const route = await this.routes.cancel(id, body);
    return toResponse(route);
  }

  @Post("suggest-drivers")
  @HttpCode(HttpStatus.OK)
  @RequirePermissions("route:create")
  async suggestDrivers(
    @Body(zodBody(suggestDriversSchema)) body: z.infer<typeof suggestDriversSchema>,
  ): Promise<{ data: readonly ScoredDriver[] }> {
    const scored = await this.assignments.suggestDrivers(body);
    return { data: scored };
  }
}

function toResponse(r: Route): RouteResponse {
  return {
    id: r.id,
    code: r.code,
    driverId: r.driverId,
    vehicleId: r.vehicleId,
    startHubId: r.startHubId,
    endHubId: r.endHubId,
    plannedDate: r.plannedDate,
    status: r.status,
    plannedStartAt: r.plannedStartAt?.toISOString() ?? null,
    plannedEndAt: r.plannedEndAt?.toISOString() ?? null,
    actualStartAt: r.actualStartAt?.toISOString() ?? null,
    actualEndAt: r.actualEndAt?.toISOString() ?? null,
    plannedDistanceM: r.plannedDistanceM,
    plannedDurationS: r.plannedDurationS,
    actualDistanceM: r.actualDistanceM,
    actualDurationS: r.actualDurationS,
    stopCount: r.stopCount,
    optimizationJobId: r.optimizationJobId,
    publishedAt: r.publishedAt?.toISOString() ?? null,
    cancelReason: r.cancelReason,
    createdAt: r.createdAt.toISOString(),
    updatedAt: r.updatedAt.toISOString(),
  };
}

function toSummaryResponse(r: RouteSummary): RouteSummaryResponse {
  return {
    ...toResponse(r),
    driverName: r.driverName,
    vehiclePlate: r.vehiclePlate,
    startHubName: r.startHubName,
    progress: r.progress,
    delayMinutes: r.delayMinutes,
  };
}
