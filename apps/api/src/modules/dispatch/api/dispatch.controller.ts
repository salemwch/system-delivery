import { Body, Controller, Get, HttpCode, HttpStatus, Param, Post, Query } from "@nestjs/common";
import type { z } from "zod";

import { zodBody } from "../../../shared/http/index.js";
import { CurrencyService, toMoney } from "../../../shared/money/index.js";
import type { MoneyResponse } from "../../../shared/money/index.js";
import { CurrentPrincipal, RequirePermissions } from "../../identity/index.js";
import type { Principal } from "../../identity/index.js";
import { DispatchExceptionService } from "../application/exception.service.js";
import type { ExceptionView } from "../application/exception.service.js";
import { mayReadCod } from "../application/manifest-response.js";
import { WorkQueueService } from "../application/work-queue.service.js";
import type {
  DispatchMap,
  DispatchOverview,
  RouteSuggestion,
  WorkQueueItem,
} from "../application/work-queue.service.js";
import {
  dispatchMapSchema,
  listExceptionsSchema,
  resolveExceptionSchema,
  suggestRoutesSchema,
  workQueueSchema,
} from "../domain/dtos.js";

interface PageResponse<T> {
  readonly data: readonly T[];
  readonly page: { readonly nextCursor: string | null; readonly hasMore: boolean };
}

type WorkQueueResponse = Omit<WorkQueueItem, "codAmountMinor" | "currency"> & {
  /** Absent for a role that may not read cash amounts (01-mvp-scope §3). */
  readonly cod?: MoneyResponse;
};

/**
 * The dispatcher's board (docs/08 §4.2): what is waiting, what went wrong, and
 * where the waiting parcels could go.
 *
 * `route:create`, not `route:read`: every driver holds the latter, and this is
 * the whole tenant's work with its recipients' phone numbers.
 */
@Controller("v1/dispatch")
export class DispatchController {
  constructor(
    private readonly queue: WorkQueueService,
    private readonly exceptions: DispatchExceptionService,
    private readonly currencies: CurrencyService,
  ) {}

  @Get("overview")
  @RequirePermissions("route:create")
  async overview(): Promise<DispatchOverview> {
    return this.queue.overview();
  }

  @Get("map")
  @RequirePermissions("route:create")
  async map(
    @Query(zodBody(dispatchMapSchema)) query: z.infer<typeof dispatchMapSchema>,
  ): Promise<DispatchMap> {
    return this.queue.map(query);
  }

  @Get("work-queue")
  @RequirePermissions("route:create")
  async workQueue(
    @Query(zodBody(workQueueSchema)) query: z.infer<typeof workQueueSchema>,
    @CurrentPrincipal() principal: Principal,
  ): Promise<PageResponse<WorkQueueResponse>> {
    const page = await this.queue.list(query);
    const showCod = mayReadCod(principal.permissions);
    const data = await Promise.all(
      page.items.map(async ({ codAmountMinor, currency, ...item }) => ({
        ...item,
        ...(showCod
          ? { cod: toMoney(codAmountMinor, currency, await this.currencies.exponentOf(currency)) }
          : {}),
      })),
    );
    return { data, page: { nextCursor: page.nextCursor, hasMore: page.nextCursor !== null } };
  }

  @Post("suggest-routes")
  @HttpCode(HttpStatus.OK)
  @RequirePermissions("route:create")
  async suggestRoutes(
    @Body(zodBody(suggestRoutesSchema)) body: z.infer<typeof suggestRoutesSchema>,
  ): Promise<{ readonly data: readonly RouteSuggestion[] }> {
    return { data: await this.queue.suggestRoutes(body) };
  }

  @Get("exceptions")
  @RequirePermissions("route:create")
  async listExceptions(
    @Query(zodBody(listExceptionsSchema)) query: z.infer<typeof listExceptionsSchema>,
  ): Promise<PageResponse<ExceptionView> & { readonly openCount: number }> {
    const page = await this.exceptions.list(query);
    return {
      data: page.items,
      page: { nextCursor: page.nextCursor, hasMore: page.nextCursor !== null },
      openCount: page.openCount,
    };
  }

  @Post("exceptions/:id/resolve")
  @HttpCode(HttpStatus.OK)
  @RequirePermissions("route:create")
  async resolve(
    @Param("id") id: string,
    @Body(zodBody(resolveExceptionSchema)) body: z.infer<typeof resolveExceptionSchema>,
    @CurrentPrincipal() principal: Principal,
  ): Promise<ExceptionView> {
    return this.exceptions.resolve(id, body, principal.userId);
  }
}
