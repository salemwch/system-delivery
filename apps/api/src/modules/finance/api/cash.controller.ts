import { Body, Controller, Get, HttpCode, HttpStatus, Param, Post, Query } from "@nestjs/common";
import type { z } from "zod";

import { zodBody } from "../../../shared/http/index.js";
import { CurrencyService } from "../../../shared/money/index.js";
import { CurrentPrincipal, RequirePermissions } from "../../identity/index.js";
import type { Principal } from "../../identity/index.js";
import { DriverCashService } from "../application/driver-cash.service.js";
import type { DriverCash, OwnCash } from "../application/driver-cash.service.js";
import { ReconciliationService } from "../application/reconciliation.service.js";
import { adjustDriverCashSchema } from "../domain/dtos.js";
import { toMoney } from "./money-response.js";
import type { MoneyResponse } from "./money-response.js";

interface CashInFieldResponse {
  readonly total: MoneyResponse;
  readonly owedToMerchants: MoneyResponse;
  readonly byDriver: readonly {
    readonly driverId: string;
    readonly fullName: string | null;
    readonly employeeCode: string | null;
    readonly amountMinor: string;
    readonly pendingMinor: string;
    readonly carriedMinor: string;
    readonly oldestCollectionAt: string | null;
    readonly overdue: boolean;
  }[];
  readonly asOf: string;
}

interface DriverCashResponse {
  readonly driverId: string;
  readonly fullName: string;
  readonly employeeCode: string;
  readonly balance: MoneyResponse;
  readonly pendingMinor: string;
  readonly carriedMinor: string;
  readonly unremittedCollections: readonly {
    readonly shipmentId: string;
    readonly trackingNumber: string | null;
    readonly amountMinor: string;
    readonly collectedAt: string;
  }[];
  readonly unremittedCount: number;
  readonly oldestCollectionAt: string | null;
  readonly remittanceOverdue: boolean;
}

/** The driver's own wallet: the amounts share `toHandOver`'s currency. */
interface OwnCashResponse extends DriverCashResponse {
  readonly toHandOver: MoneyResponse;
  readonly handovers: readonly {
    readonly id: string;
    readonly code: string;
    readonly status: string;
    readonly expectedAmountMinor: string;
    readonly declaredAmountMinor: string;
    readonly countedAmountMinor: string | null;
    readonly submittedAt: string;
  }[];
  readonly hubs: OwnCash["hubs"];
}

interface DailyReconciliationResponse {
  readonly date: string;
  readonly currency: string;
  readonly currencyExponent: number;
  readonly collectedMinor: string;
  readonly collectedCount: number;
  readonly remittedMinor: string;
  readonly varianceMinor: string;
  readonly shortageMinor: string;
  readonly surplusMinor: string;
  readonly reversedMinor: string;
  readonly outstandingMinor: string;
  readonly outstandingCount: number;
  readonly reconciled: boolean;
}

/** Where the cash is, and whether the day adds up (docs/05 §7). */
@Controller("v1/finance")
export class CashController {
  constructor(
    private readonly reconciliation: ReconciliationService,
    private readonly driverCash: DriverCashService,
    private readonly currency: CurrencyService,
  ) {}

  @Get("cash-in-field")
  @RequirePermissions("ledger:read")
  async cashInField(@Query() query: unknown): Promise<CashInFieldResponse> {
    const cash = await this.reconciliation.cashInField(query);
    const exponent = await this.currency.exponentOf(cash.currency);
    return {
      total: toMoney(cash.totalMinor, cash.currency, exponent),
      owedToMerchants: toMoney(cash.owedToMerchantsMinor, cash.currency, exponent),
      byDriver: cash.drivers.map((driver) => ({
        driverId: driver.driverId,
        fullName: driver.fullName,
        employeeCode: driver.employeeCode,
        amountMinor: driver.balanceMinor.toString(),
        pendingMinor: driver.pendingMinor.toString(),
        carriedMinor: driver.carriedMinor.toString(),
        oldestCollectionAt: driver.oldestCollectionAt?.toISOString() ?? null,
        overdue: driver.overdue,
      })),
      asOf: cash.asOf.toISOString(),
    };
  }

  @Get("reconciliation")
  @RequirePermissions("ledger:read")
  async dailyReconciliation(@Query() query: unknown): Promise<DailyReconciliationResponse> {
    const day = await this.reconciliation.dailyReconciliation(query);
    return {
      date: day.date,
      currency: day.currency,
      currencyExponent: await this.currency.exponentOf(day.currency),
      collectedMinor: day.collectedMinor.toString(),
      collectedCount: day.collectedCount,
      remittedMinor: day.remittedMinor.toString(),
      varianceMinor: day.varianceMinor.toString(),
      shortageMinor: day.shortageMinor.toString(),
      surplusMinor: day.surplusMinor.toString(),
      reversedMinor: day.reversedMinor.toString(),
      outstandingMinor: day.outstandingMinor.toString(),
      outstandingCount: day.outstandingCount,
      reconciled: day.reconciled,
    };
  }

  /** What a driver at the counter should be holding, parcel by parcel. */
  @Get("drivers/:driverId/cash")
  @RequirePermissions("cod:remit_receive")
  async forDriver(
    @Param("driverId") driverId: string,
    @Query() query: unknown,
  ): Promise<DriverCashResponse> {
    return this.toDriverCash(await this.driverCash.forDriver(driverId, query));
  }

  /**
   * The caller's own cash. The driver is the login (I26); nothing in the request
   * can name another one.
   */
  @Get("me/cash")
  @RequirePermissions("cod:collect")
  async mine(@CurrentPrincipal() principal: Principal): Promise<OwnCashResponse> {
    const cash = await this.driverCash.forLogin(principal.userId);
    const exponent = await this.currency.exponentOf(cash.currency);
    return {
      ...(await this.toDriverCash(cash)),
      toHandOver: toMoney(cash.toHandOverMinor, cash.currency, exponent),
      handovers: cash.handovers.map((handover) => ({
        id: handover.id,
        code: handover.code,
        status: handover.status,
        expectedAmountMinor: handover.expectedMinor.toString(),
        declaredAmountMinor: handover.declaredMinor.toString(),
        countedAmountMinor: handover.countedMinor?.toString() ?? null,
        submittedAt: handover.submittedAt.toISOString(),
      })),
      hubs: cash.hubs,
    };
  }

  @Post("drivers/:driverId/cash-adjustments")
  @HttpCode(HttpStatus.OK)
  @RequirePermissions("ledger:adjust")
  async adjust(
    @Param("driverId") driverId: string,
    @Body(zodBody(adjustDriverCashSchema)) body: z.infer<typeof adjustDriverCashSchema>,
    @CurrentPrincipal() principal: Principal,
  ): Promise<DriverCashResponse> {
    return this.toDriverCash(await this.driverCash.adjust(driverId, body, principal.userId));
  }

  private async toDriverCash(cash: DriverCash): Promise<DriverCashResponse> {
    return {
      driverId: cash.driverId,
      fullName: cash.fullName,
      employeeCode: cash.employeeCode,
      balance: toMoney(
        cash.balanceMinor,
        cash.currency,
        await this.currency.exponentOf(cash.currency),
      ),
      pendingMinor: cash.pendingMinor.toString(),
      carriedMinor: cash.carriedMinor.toString(),
      unremittedCollections: cash.unremittedCollections.map((parcel) => ({
        shipmentId: parcel.shipmentId,
        trackingNumber: parcel.trackingNumber,
        amountMinor: parcel.amountMinor.toString(),
        collectedAt: parcel.collectedAt.toISOString(),
      })),
      unremittedCount: cash.unremittedCount,
      oldestCollectionAt: cash.oldestCollectionAt?.toISOString() ?? null,
      remittanceOverdue: cash.remittanceOverdue,
    };
  }
}
