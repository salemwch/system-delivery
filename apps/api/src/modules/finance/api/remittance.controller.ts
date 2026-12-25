import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Query,
  Res,
} from "@nestjs/common";
import type { FastifyReply } from "fastify";
import type { z } from "zod";

import { zodBody } from "../../../shared/http/index.js";
import { CurrencyService } from "../../../shared/money/index.js";
import { CurrentPrincipal, RequirePermissions } from "../../identity/index.js";
import type { Principal } from "../../identity/index.js";
import { RemittanceService, varianceDirection } from "../application/remittance.service.js";
import type {
  PostedRemittance,
  RemittanceContext,
  RemittanceDetail,
  RemittanceSummary,
} from "../application/remittance.service.js";
import {
  confirmRemittanceSchema,
  disputeRemittanceSchema,
  resolveRemittanceSchema,
  submitRemittanceSchema,
} from "../domain/dtos.js";
import { toMoney } from "./money-response.js";
import type { MoneyResponse } from "./money-response.js";

interface RemittanceSummaryResponse {
  readonly id: string;
  readonly code: string;
  readonly driverId: string;
  readonly driverName: string | null;
  readonly driverCode: string | null;
  readonly hubId: string;
  readonly hubName: string | null;
  readonly receivedByUserId: string | null;
  readonly receivedByName: string | null;
  readonly status: string;
  readonly expectedAmountMinor: string;
  readonly declaredAmountMinor: string;
  readonly countedAmountMinor: string | null;
  readonly varianceMinor: string;
  readonly varianceDirection: "SHORTAGE" | "SURPLUS" | null;
  readonly currency: string;
  readonly currencyExponent: number;
  readonly shipmentCount: number;
  readonly varianceReason: string | null;
  readonly notes: string | null;
  readonly resolution: string | null;
  /** This driver's counted differences over the last 30 days, netted. */
  readonly recentVariances: { readonly count: number; readonly netMinor: string };
  readonly submittedAt: string | null;
  readonly confirmedAt: string | null;
  readonly resolvedAt: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
}

interface RemittanceResponse extends RemittanceSummaryResponse {
  readonly shipmentIds: readonly string[];
  readonly shipments: readonly {
    readonly shipmentId: string;
    readonly trackingNumber: string | null;
    readonly amountMinor: string;
    readonly collectedAt: string;
    readonly reversed: boolean;
  }[];
}

interface PostedRemittanceResponse extends RemittanceResponse {
  readonly ledgerTransactionId: string | null;
  readonly driverBalanceAfter: MoneyResponse;
}

interface RemittancePageResponse {
  readonly data: readonly RemittanceSummaryResponse[];
  readonly page: { readonly nextCursor: string | null; readonly hasMore: boolean };
}

/** The remittance caller, with the DRIVER role taken from the signed role claim. */
function contextOf(principal: Principal): RemittanceContext {
  return {
    actorUserId: principal.userId,
    actorIsDriver: principal.roles.includes("DRIVER"),
    hubScope: principal.hubScope,
  };
}

/**
 * The driver → hub cash handover (docs/05 §7).
 *
 * ⚠️ Reads need `cod:remit_receive`, not `cod:read_amount`: merchants and
 * commercials hold the latter for their own parcels, and a handover names a
 * driver, a hub and how much was missing.
 */
@Controller("v1/finance/remittances")
export class RemittanceController {
  constructor(
    private readonly remittances: RemittanceService,
    private readonly currency: CurrencyService,
  ) {}

  @Post()
  @RequirePermissions("cod:collect")
  async submit(
    @Body(zodBody(submitRemittanceSchema)) body: z.infer<typeof submitRemittanceSchema>,
    @CurrentPrincipal() principal: Principal,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<RemittanceResponse> {
    const { remittance, replayed } = await this.remittances.submit(body, contextOf(principal));
    if (replayed) {
      void reply.header("Idempotency-Replayed", "true");
    }
    return this.toDetail(remittance);
  }

  @Get()
  @RequirePermissions("cod:remit_receive")
  async list(
    @Query() query: unknown,
    @CurrentPrincipal() principal: Principal,
  ): Promise<RemittancePageResponse> {
    const page = await this.remittances.list(query, contextOf(principal));
    return {
      data: await Promise.all(page.items.map((item) => this.toSummary(item))),
      page: { nextCursor: page.nextCursor, hasMore: page.nextCursor !== null },
    };
  }

  @Get(":id")
  @RequirePermissions("cod:remit_receive")
  async get(
    @Param("id") id: string,
    @CurrentPrincipal() principal: Principal,
  ): Promise<RemittanceResponse> {
    return this.toDetail(await this.remittances.getById(id, contextOf(principal)));
  }

  @Post(":id/confirm")
  @HttpCode(HttpStatus.OK)
  @RequirePermissions("cod:remit_receive")
  async confirm(
    @Param("id") id: string,
    @Body(zodBody(confirmRemittanceSchema)) body: z.infer<typeof confirmRemittanceSchema>,
    @CurrentPrincipal() principal: Principal,
  ): Promise<PostedRemittanceResponse> {
    return this.toPosted(await this.remittances.confirm(id, body, contextOf(principal)));
  }

  @Post(":id/dispute")
  @HttpCode(HttpStatus.OK)
  @RequirePermissions("cod:remit_receive")
  async dispute(
    @Param("id") id: string,
    @Body(zodBody(disputeRemittanceSchema)) body: z.infer<typeof disputeRemittanceSchema>,
    @CurrentPrincipal() principal: Principal,
  ): Promise<RemittanceResponse> {
    return this.toDetail(await this.remittances.dispute(id, body, contextOf(principal)));
  }

  /** Finance's decision, not the counter's: hence `ledger:adjust`. */
  @Post(":id/resolve")
  @HttpCode(HttpStatus.OK)
  @RequirePermissions("ledger:adjust")
  async resolve(
    @Param("id") id: string,
    @Body(zodBody(resolveRemittanceSchema)) body: z.infer<typeof resolveRemittanceSchema>,
    @CurrentPrincipal() principal: Principal,
  ): Promise<PostedRemittanceResponse> {
    return this.toPosted(await this.remittances.resolve(id, body, contextOf(principal)));
  }

  private async toSummary(r: RemittanceSummary): Promise<RemittanceSummaryResponse> {
    return {
      id: r.id,
      code: r.code,
      driverId: r.driverId,
      driverName: r.driverName,
      driverCode: r.driverCode,
      hubId: r.hubId,
      hubName: r.hubName,
      receivedByUserId: r.receivedByUserId,
      receivedByName: r.receivedByName,
      status: r.status,
      expectedAmountMinor: r.expectedAmountMinor.toString(),
      declaredAmountMinor: r.declaredAmountMinor.toString(),
      countedAmountMinor: r.countedAmountMinor?.toString() ?? null,
      varianceMinor: r.varianceMinor.toString(),
      varianceDirection: varianceDirection(r.varianceMinor),
      currency: r.currency,
      currencyExponent: await this.currency.exponentOf(r.currency),
      shipmentCount: r.shipmentCount,
      varianceReason: r.varianceReason,
      notes: r.notes,
      resolution: r.resolution,
      recentVariances: {
        count: r.driverVarianceCount,
        netMinor: r.driverVarianceMinor.toString(),
      },
      submittedAt: r.submittedAt?.toISOString() ?? null,
      confirmedAt: r.confirmedAt?.toISOString() ?? null,
      resolvedAt: r.resolvedAt?.toISOString() ?? null,
      createdAt: r.createdAt.toISOString(),
      updatedAt: r.updatedAt.toISOString(),
    };
  }

  private async toDetail(r: RemittanceDetail): Promise<RemittanceResponse> {
    return {
      ...(await this.toSummary(r)),
      shipmentIds: r.shipments.map((shipment) => shipment.shipmentId),
      shipments: r.shipments.map((shipment) => ({
        shipmentId: shipment.shipmentId,
        trackingNumber: shipment.trackingNumber,
        amountMinor: shipment.amountMinor.toString(),
        collectedAt: shipment.collectedAt.toISOString(),
        reversed: shipment.reversed,
      })),
    };
  }

  private async toPosted(r: PostedRemittance): Promise<PostedRemittanceResponse> {
    const detail = await this.toDetail(r);
    return {
      ...detail,
      ledgerTransactionId: r.ledgerTransactionId,
      driverBalanceAfter: toMoney(r.driverBalanceAfterMinor, r.currency, detail.currencyExponent),
    };
  }
}
