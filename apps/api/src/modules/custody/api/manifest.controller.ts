import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Query,
} from "@nestjs/common";
import type { z } from "zod";

import { zodBody } from "../../../shared/http/index.js";
import { CurrentPrincipal, RequirePermissions } from "../../identity/index.js";
import type { Principal } from "../../identity/index.js";
import type { CustodyContext } from "../application/custody-context.js";
import { HubScanService } from "../application/hub-scan.service.js";
import type { InboundBatchResult, InboundScanResult } from "../application/hub-scan.service.js";
import { ManifestService } from "../application/manifest.service.js";
import type {
  BatchScanResult,
  DiscrepancyReport,
  ManifestItemView,
  ManifestSummary,
  ReceiptSummary,
} from "../application/manifest.service.js";
import {
  addManifestItemSchema,
  dispatchManifestSchema,
  finaliseReceiptSchema,
  hubInboundScanBatchSchema,
  hubInboundScanSchema,
  openManifestSchema,
  receiveScanBatchSchema,
  receiveScanSchema,
  resolveDiscrepancySchema,
  sealManifestSchema,
} from "../domain/dtos.js";

interface ManifestResponse {
  readonly id: string;
  readonly code: string;
  readonly type: string;
  readonly status: string;
  readonly fromHubId: string | null;
  readonly toHubId: string | null;
  readonly fromDriverId: string | null;
  readonly toDriverId: string | null;
  readonly vehicleId: string | null;
  readonly fromHubName: string | null;
  readonly toHubName: string | null;
  readonly fromDriverName: string | null;
  readonly toDriverName: string | null;
  readonly vehiclePlate: string | null;
  readonly itemCount: number;
  readonly discrepancyCount: number;
  readonly sealedAt: string | null;
  readonly sealedByUserId: string | null;
  readonly dispatchedAt: string | null;
  readonly receivedAt: string | null;
  readonly receivedByUserId: string | null;
  readonly reconciledAt: string | null;
  readonly createdAt: string;
  readonly createdByUserId: string;
  readonly updatedAt: string;
}

interface PageResponse<T> {
  readonly data: readonly T[];
  readonly page: { readonly nextCursor: string | null; readonly hasMore: boolean };
}

interface ManifestItemResponse {
  readonly shipmentId: string;
  readonly trackingNumber: string;
  readonly recipientName: string;
  readonly destinationCity: string | null;
  readonly scanStatus: string;
  /** Device clock — when the operator physically scanned the parcel. */
  readonly scannedAt: string | null;
  /** Server clock — when the scan reached us. Later than `scannedAt` offline. */
  readonly recordedAt: string | null;
  readonly scannedByUserId: string | null;
}

interface ScanResponse {
  readonly shipmentId: string;
  readonly trackingNumber: string;
  readonly scanStatus: string;
  readonly scannedAt: string;
  readonly summary: ReceiptSummary;
}

/**
 * Manifests and hub scanning (docs/04-context-map.md §3.8).
 *
 * Permission split follows the separation the role model already encodes:
 * `manifest:seal` builds and sends a handover, `manifest:receive` takes delivery
 * of one and resolves what went wrong. A hub operator who loads a truck is not
 * automatically the one who signs for it at the other end.
 */
@Controller("v1/manifests")
export class ManifestController {
  constructor(private readonly manifests: ManifestService) {}

  @Post()
  @RequirePermissions("manifest:seal")
  async open(
    @Body(zodBody(openManifestSchema)) body: z.infer<typeof openManifestSchema>,
    @CurrentPrincipal() principal: Principal,
  ): Promise<ManifestResponse> {
    const { id } = await this.manifests.open(body, contextOf(principal));
    return this.show(id, principal);
  }

  @Get("by-code/:code")
  @RequirePermissions("manifest:read")
  async getByCode(
    @Param("code") code: string,
    @CurrentPrincipal() principal: Principal,
  ): Promise<ManifestResponse> {
    return toResponse(await this.manifests.getByCode(code, contextOf(principal)));
  }

  @Get()
  @RequirePermissions("manifest:read")
  async list(
    @Query() query: unknown,
    @CurrentPrincipal() principal: Principal,
  ): Promise<PageResponse<ManifestResponse>> {
    const page = await this.manifests.list(query, contextOf(principal));
    return {
      data: page.items.map(toResponse),
      page: { nextCursor: page.nextCursor, hasMore: page.nextCursor !== null },
    };
  }

  @Get(":id/items")
  @RequirePermissions("manifest:read")
  async items(
    @Param("id") id: string,
    @CurrentPrincipal() principal: Principal,
  ): Promise<{ data: readonly ManifestItemResponse[] }> {
    const items = await this.manifests.getItems(id, contextOf(principal));
    return { data: items.map(toItemResponse) };
  }

  @Get(":id/discrepancies")
  @RequirePermissions("manifest:read")
  async discrepancies(
    @Param("id") id: string,
    @CurrentPrincipal() principal: Principal,
  ): Promise<DiscrepancyReport> {
    return this.manifests.getDiscrepancies(id, contextOf(principal));
  }

  @Get(":id")
  @RequirePermissions("manifest:read")
  async getById(
    @Param("id") id: string,
    @CurrentPrincipal() principal: Principal,
  ): Promise<ManifestResponse> {
    return this.show(id, principal);
  }

  @Post(":id/items")
  @HttpCode(HttpStatus.OK)
  @RequirePermissions("manifest:seal")
  async addItem(
    @Param("id") id: string,
    @Body(zodBody(addManifestItemSchema)) body: z.infer<typeof addManifestItemSchema>,
    @CurrentPrincipal() principal: Principal,
  ): Promise<ManifestItemResponse> {
    return toItemResponse(await this.manifests.addItem(id, body, contextOf(principal)));
  }

  /** Repeating it answers 404: the parcel is off the manifest either way. */
  @Delete(":id/items/:shipmentId")
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequirePermissions("manifest:seal")
  async removeItem(
    @Param("id") id: string,
    @Param("shipmentId") shipmentId: string,
    @CurrentPrincipal() principal: Principal,
  ): Promise<void> {
    await this.manifests.removeItem(id, shipmentId, contextOf(principal));
  }

  @Post(":id/seal")
  @HttpCode(HttpStatus.OK)
  @RequirePermissions("manifest:seal")
  async seal(
    @Param("id") id: string,
    @Body(zodBody(sealManifestSchema)) body: z.infer<typeof sealManifestSchema>,
    @CurrentPrincipal() principal: Principal,
  ): Promise<ManifestResponse> {
    await this.manifests.seal(id, body, contextOf(principal));
    return this.show(id, principal);
  }

  @Post(":id/dispatch")
  @HttpCode(HttpStatus.OK)
  @RequirePermissions("manifest:seal")
  async dispatch(
    @Param("id") id: string,
    @Body(zodBody(dispatchManifestSchema)) body: z.infer<typeof dispatchManifestSchema>,
    @CurrentPrincipal() principal: Principal,
  ): Promise<ManifestResponse> {
    await this.manifests.dispatch(id, body, contextOf(principal));
    return this.show(id, principal);
  }

  /**
   * Offline batch receipt. Declared before `:id/receive` so the more specific
   * route wins, and never all-or-nothing: every queued scan gets its own verdict
   * and client action (docs/05-api-contracts.md driver sync contract).
   */
  @Post(":id/receive/batch")
  @HttpCode(HttpStatus.OK)
  @RequirePermissions("manifest:receive")
  async receiveBatch(
    @Param("id") id: string,
    @Body(zodBody(receiveScanBatchSchema)) body: z.infer<typeof receiveScanBatchSchema>,
    @CurrentPrincipal() principal: Principal,
  ): Promise<BatchScanResult> {
    return this.manifests.receiveScanBatch(id, body, contextOf(principal));
  }

  @Post(":id/receive")
  @HttpCode(HttpStatus.OK)
  @RequirePermissions("manifest:receive")
  async receive(
    @Param("id") id: string,
    @Body(zodBody(receiveScanSchema)) body: z.infer<typeof receiveScanSchema>,
    @CurrentPrincipal() principal: Principal,
  ): Promise<ScanResponse> {
    const result = await this.manifests.receiveScan(id, body, contextOf(principal));
    return {
      shipmentId: result.shipmentId,
      trackingNumber: result.trackingNumber,
      scanStatus: result.scanStatus,
      scannedAt: result.scannedAt.toISOString(),
      summary: result.summary,
    };
  }

  @Post(":id/finalise-receipt")
  @HttpCode(HttpStatus.OK)
  @RequirePermissions("manifest:receive")
  async finaliseReceipt(
    @Param("id") id: string,
    @Body(zodBody(finaliseReceiptSchema)) body: z.infer<typeof finaliseReceiptSchema>,
    @CurrentPrincipal() principal: Principal,
  ): Promise<DiscrepancyReport> {
    return this.manifests.finaliseReceipt(id, body, contextOf(principal));
  }

  @Post(":id/discrepancies/resolve")
  @HttpCode(HttpStatus.OK)
  @RequirePermissions("manifest:receive")
  async resolveDiscrepancy(
    @Param("id") id: string,
    @Body(zodBody(resolveDiscrepancySchema)) body: z.infer<typeof resolveDiscrepancySchema>,
    @CurrentPrincipal() principal: Principal,
  ): Promise<{
    trackingNumber: string;
    resolutionReason: string | null;
    resolvedAt: string | null;
  }> {
    const row = await this.manifests.resolveDiscrepancy(id, body, contextOf(principal));
    return {
      trackingNumber: row.trackingNumber,
      resolutionReason: row.resolutionReason,
      resolvedAt: row.resolvedAt?.toISOString() ?? null,
    };
  }

  @Post(":id/reconcile")
  @HttpCode(HttpStatus.OK)
  @RequirePermissions("manifest:receive")
  async reconcile(
    @Param("id") id: string,
    @CurrentPrincipal() principal: Principal,
  ): Promise<ManifestResponse> {
    await this.manifests.reconcile(id, contextOf(principal));
    return this.show(id, principal);
  }

  private async show(id: string, principal: Principal): Promise<ManifestResponse> {
    return toResponse(await this.manifests.getById(id, contextOf(principal)));
  }
}

/**
 * Hub inbound scanning — parcels arriving without a manifest.
 *
 * Separate controller because the resource is the hub, not a manifest: this is
 * the "scan at hub inbound" trigger from docs/03 §4.2, the path a driver takes
 * when handing in a pickup round.
 */
@Controller("v1/hubs/:hubId/inbound")
export class HubInboundController {
  constructor(private readonly hubScans: HubScanService) {}

  @Post("batch")
  @HttpCode(HttpStatus.OK)
  @RequirePermissions("manifest:receive")
  async scanBatch(
    @Param("hubId") hubId: string,
    @Body(zodBody(hubInboundScanBatchSchema)) body: z.infer<typeof hubInboundScanBatchSchema>,
    @CurrentPrincipal() principal: Principal,
  ): Promise<InboundBatchResult> {
    return this.hubScans.scanBatch(hubId, body, contextOf(principal));
  }

  @Post()
  @HttpCode(HttpStatus.OK)
  @RequirePermissions("manifest:receive")
  async scan(
    @Param("hubId") hubId: string,
    @Body(zodBody(hubInboundScanSchema)) body: z.infer<typeof hubInboundScanSchema>,
    @CurrentPrincipal() principal: Principal,
  ): Promise<InboundScanResult> {
    return this.hubScans.scan(hubId, body, contextOf(principal));
  }
}

function contextOf(principal: Principal): CustodyContext {
  return { actorId: principal.userId, hubScope: principal.hubScope };
}

function toItemResponse(item: ManifestItemView): ManifestItemResponse {
  return {
    ...item,
    scannedAt: item.scannedAt?.toISOString() ?? null,
    recordedAt: item.recordedAt?.toISOString() ?? null,
  };
}

function toResponse(m: ManifestSummary): ManifestResponse {
  return {
    id: m.id,
    code: m.code,
    type: m.type,
    status: m.status,
    fromHubId: m.fromHubId,
    toHubId: m.toHubId,
    fromDriverId: m.fromDriverId,
    toDriverId: m.toDriverId,
    vehicleId: m.vehicleId,
    fromHubName: m.fromHubName,
    toHubName: m.toHubName,
    fromDriverName: m.fromDriverName,
    toDriverName: m.toDriverName,
    vehiclePlate: m.vehiclePlate,
    itemCount: m.itemCount,
    discrepancyCount: m.discrepancyCount,
    sealedAt: m.sealedAt?.toISOString() ?? null,
    sealedByUserId: m.sealedByUserId,
    dispatchedAt: m.dispatchedAt?.toISOString() ?? null,
    receivedAt: m.receivedAt?.toISOString() ?? null,
    receivedByUserId: m.receivedByUserId,
    reconciledAt: m.reconciledAt?.toISOString() ?? null,
    createdAt: m.createdAt.toISOString(),
    createdByUserId: m.createdByUserId,
    updatedAt: m.updatedAt.toISOString(),
  };
}
