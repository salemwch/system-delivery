import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Query,
} from "@nestjs/common";
import { z } from "zod";

import { zodBody } from "../../../shared/http/index.js";
import { CurrencyService } from "../../../shared/money/index.js";
import { CurrentPrincipal, RequirePermissions } from "../../identity/index.js";
import type { Principal } from "../../identity/index.js";
import { PaymentNoteService } from "../application/payment-note.service.js";
import { SettlementService } from "../application/settlement.service.js";
import type { SettlementContext, SettlementView } from "../application/settlement.service.js";
import { createSettlementSchema, markSettlementPaidSchema } from "../domain/dtos.js";

interface SettlementResponse {
  readonly id: string;
  readonly merchantId: string;
  readonly merchantName: string | null;
  readonly code: string;
  readonly status: string;
  readonly periodFrom: string;
  readonly periodTo: string;
  readonly grossCodAmountMinor: string;
  readonly deliveryFeesMinor: string;
  readonly adjustmentsMinor: string;
  readonly netPayableMinor: string;
  readonly currency: string;
  readonly currencyExponent: number;
  readonly shipmentCount: number;
  readonly paymentMethod: string | null;
  readonly paymentReference: string | null;
  readonly createdByUserId: string;
  readonly createdByName: string | null;
  readonly approvedByUserId: string | null;
  readonly approvedByName: string | null;
  readonly approvedAt: string | null;
  readonly paidAt: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
}

interface EligibleMerchantResponse {
  readonly merchantId: string;
  readonly merchantName: string;
  readonly settleableMinor: string;
  readonly settleableCount: number;
  readonly awaitingMinor: string;
  readonly awaitingCount: number;
  readonly recoverableMinor: string;
  readonly oldestDay: string | null;
}

interface SettlementLineResponse {
  readonly shipmentId: string;
  readonly trackingNumber: string | null;
  readonly amountMinor: string;
  readonly collectedAt: string | null;
  readonly recovered: boolean;
}

interface PageInfo {
  readonly nextCursor: string | null;
  readonly hasMore: boolean;
}

function contextOf(principal: Principal): SettlementContext {
  return { actorUserId: principal.userId, roles: principal.roles };
}

function pageOf(nextCursor: string | null): PageInfo {
  return { nextCursor, hasMore: nextCursor !== null };
}

const noteQuerySchema = z.object({ locale: z.enum(["ar", "fr", "en"]).optional() });

/**
 * Paying merchants the COD collected for them (docs/05 §7).
 *
 * ⚠️ Drafting needs `settlement:draft`. It was guarded by `settlement:read`, which
 * merchants and commercials hold, so a merchant could draft its own payment.
 */
@Controller("v1/finance/settlements")
export class SettlementController {
  constructor(
    private readonly settlements: SettlementService,
    private readonly paymentNotes: PaymentNoteService,
    private readonly currency: CurrencyService,
  ) {}

  @Get()
  @RequirePermissions("settlement:read")
  async list(
    @Query() query: unknown,
  ): Promise<{ readonly data: readonly SettlementResponse[]; readonly page: PageInfo }> {
    const page = await this.settlements.list(query);
    return {
      data: await Promise.all(page.items.map((item) => this.toResponse(item))),
      page: pageOf(page.nextCursor),
    };
  }

  /** Declared BEFORE `:id`, or Nest matches "eligible" as an id. */
  @Get("eligible")
  @RequirePermissions("settlement:draft")
  async eligible(@Query() query: unknown): Promise<{
    readonly currency: string;
    readonly currencyExponent: number;
    readonly data: readonly EligibleMerchantResponse[];
    readonly page: PageInfo;
  }> {
    const page = await this.settlements.eligible(query);
    return {
      currency: page.currency,
      currencyExponent: await this.currency.exponentOf(page.currency),
      data: page.items.map((item) => ({
        merchantId: item.merchantId,
        merchantName: item.merchantName,
        settleableMinor: item.settleableMinor.toString(),
        settleableCount: item.settleableCount,
        awaitingMinor: item.awaitingMinor.toString(),
        awaitingCount: item.awaitingCount,
        recoverableMinor: item.recoverableMinor.toString(),
        oldestDay: item.oldestDay,
      })),
      page: pageOf(page.nextCursor),
    };
  }

  @Post()
  @RequirePermissions("settlement:draft")
  async create(
    @Body(zodBody(createSettlementSchema)) body: z.infer<typeof createSettlementSchema>,
    @CurrentPrincipal() principal: Principal,
  ): Promise<SettlementResponse> {
    return this.toResponse(await this.settlements.createDraft(body, contextOf(principal)));
  }

  @Get(":id")
  @RequirePermissions("settlement:read")
  async get(@Param("id") id: string): Promise<SettlementResponse> {
    return this.toResponse(await this.settlements.getById(id));
  }

  /** The parcels behind the figure. A merchant sees them for their own payments. */
  @Get(":id/shipments")
  @RequirePermissions("settlement:read")
  async shipments(
    @Param("id") id: string,
    @Query() query: unknown,
  ): Promise<{ readonly data: readonly SettlementLineResponse[]; readonly page: PageInfo }> {
    const page = await this.settlements.shipments(id, query);
    return {
      data: page.items.map((line) => ({
        shipmentId: line.shipmentId,
        trackingNumber: line.trackingNumber,
        amountMinor: line.amountMinor.toString(),
        collectedAt: line.collectedAt?.toISOString() ?? null,
        recovered: line.recovered,
      })),
      page: pageOf(page.nextCursor),
    };
  }

  /**
   * Bon de paiement — the receipt a merchant signs for their money.
   *
   * `settlement:read` rather than a new permission: the receipt shows exactly
   * what the settlement already shows, on paper.
   */
  @Get(":id/payment-note")
  @RequirePermissions("settlement:read")
  @Header("content-type", "text/html; charset=utf-8")
  // A receipt is a snapshot of a live settlement; caching one means printing a
  // figure that has since been adjusted.
  @Header("cache-control", "no-store")
  async paymentNote(@Param("id") id: string, @Query() query: unknown): Promise<string> {
    const { locale } = noteQuerySchema.parse(query);
    return (await this.paymentNotes.render(id, locale)).html;
  }

  @Post(":id/approve")
  @HttpCode(HttpStatus.OK)
  @RequirePermissions("settlement:approve")
  async approve(
    @Param("id") id: string,
    @CurrentPrincipal() principal: Principal,
  ): Promise<SettlementResponse> {
    return this.toResponse(await this.settlements.approve(id, contextOf(principal)));
  }

  @Post(":id/mark-paid")
  @HttpCode(HttpStatus.OK)
  @RequirePermissions("settlement:mark_paid")
  async markPaid(
    @Param("id") id: string,
    @Body(zodBody(markSettlementPaidSchema)) body: z.infer<typeof markSettlementPaidSchema>,
    @CurrentPrincipal() principal: Principal,
  ): Promise<SettlementResponse> {
    return this.toResponse(await this.settlements.markPaid(id, body, contextOf(principal)));
  }

  @Post(":id/cancel")
  @HttpCode(HttpStatus.OK)
  @RequirePermissions("settlement:draft")
  async cancel(@Param("id") id: string): Promise<SettlementResponse> {
    return this.toResponse(await this.settlements.cancel(id));
  }

  private async toResponse(s: SettlementView): Promise<SettlementResponse> {
    return {
      id: s.id,
      merchantId: s.merchantId,
      merchantName: s.merchantName,
      code: s.code,
      status: s.status,
      periodFrom: s.periodFrom,
      periodTo: s.periodTo,
      grossCodAmountMinor: s.grossCodAmountMinor.toString(),
      deliveryFeesMinor: s.deliveryFeesMinor.toString(),
      adjustmentsMinor: s.adjustmentsMinor.toString(),
      netPayableMinor: s.netPayableMinor.toString(),
      currency: s.currency,
      currencyExponent: await this.currency.exponentOf(s.currency),
      shipmentCount: s.shipmentCount,
      paymentMethod: s.paymentMethod,
      paymentReference: s.paymentReference,
      createdByUserId: s.createdByUserId,
      createdByName: s.createdByName,
      approvedByUserId: s.approvedByUserId,
      approvedByName: s.approvedByName,
      approvedAt: s.approvedAt?.toISOString() ?? null,
      paidAt: s.paidAt?.toISOString() ?? null,
      createdAt: s.createdAt.toISOString(),
      updatedAt: s.updatedAt.toISOString(),
    };
  }
}
