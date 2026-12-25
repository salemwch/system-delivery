import { Controller, Get, Param, Query } from "@nestjs/common";
import { z } from "zod";

import { ForbiddenError } from "../../../shared/errors/index.js";
import { Public } from "../../identity/index.js";
import { FeatureService, TenantService, TrackingLinkService } from "../../platform/index.js";
import { TrackingService } from "../application/tracking.service.js";
import type { PublicTrackingView } from "../application/tracking.service.js";

const tokenQuery = z.object({ token: z.string().min(1) });

@Controller("v1/track")
export class TrackingController {
  constructor(
    private readonly tracking: TrackingService,
    private readonly links: TrackingLinkService,
    private readonly tenants: TenantService,
    private readonly features: FeatureService,
  ) {}

  @Get(":tenantSlug/:trackingNumber")
  @Public()
  async track(
    @Param("tenantSlug") slug: string,
    @Param("trackingNumber") trackingNumber: string,
    @Query() query: unknown,
  ): Promise<PublicTrackingView> {
    const { token } = tokenQuery.parse(query);

    const tenantId = await this.tenants.resolveBySlug(slug);
    if (!this.links.opens(token, tenantId, trackingNumber)) {
      throw new ForbiddenError("Invalid or expired tracking token");
    }

    await this.features.requireEnabled(tenantId, "TRACKING_PAGE_ENABLED");

    return this.tracking.getPublicTracking(tenantId, trackingNumber);
  }
}
