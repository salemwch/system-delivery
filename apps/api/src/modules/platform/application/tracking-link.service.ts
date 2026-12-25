import { Injectable } from "@nestjs/common";
import { eq } from "drizzle-orm";

import { AppConfigService } from "../../../shared/config/index.js";
import { DatabaseService } from "../../../shared/database/index.js";
import type { TenantId } from "../../../shared/database/index.js";
import { tenants } from "../domain/schema.js";
import { isTrackingTokenValid, signTrackingToken } from "../domain/tracking-token.js";
import { FeatureService } from "./feature.service.js";

const DAY_MS = 86_400_000;

/**
 * The address of a parcel's public tracking page (docs/01-mvp-scope.md §4.6 #6.1).
 *
 * In `platform` because both the SMS to the recipient and the parcel screens hand
 * it out, and those modules may not depend on each other.
 */
@Injectable()
export class TrackingLinkService {
  private readonly baseUrl: string;
  private readonly secret: string;
  private readonly lifetimeMs: number;

  constructor(
    private readonly database: DatabaseService,
    private readonly features: FeatureService,
    config: AppConfigService,
  ) {
    this.baseUrl = config.get("TRACKING_BASE_URL").replace(/\/+$/u, "");
    this.secret = config.get("TRACKING_TOKEN_SECRET");
    this.lifetimeMs = config.get("TRACKING_TOKEN_TTL_DAYS") * DAY_MS;
  }

  /**
   * The link, in the reader's language or else the courier's. Null while the
   * courier has the tracking page switched off: a link that opens an error is
   * worse than none.
   */
  async linkFor(
    tenantId: TenantId,
    trackingNumber: string,
    locale?: string,
  ): Promise<string | null> {
    if (!(await this.features.isEnabled(tenantId, "TRACKING_PAGE_ENABLED"))) {
      return null;
    }
    const [tenant] = await this.database.withTenant(
      (tx) =>
        tx
          .select({ slug: tenants.slug, locale: tenants.defaultLocale })
          .from(tenants)
          .where(eq(tenants.id, tenantId))
          .limit(1),
      tenantId,
    );
    if (tenant === undefined) {
      return null;
    }
    const token = signTrackingToken(
      { tenantId, trackingNumber },
      new Date(Date.now() + this.lifetimeMs),
      this.secret,
    );
    const path = [locale ?? tenant.locale, tenant.slug, trackingNumber]
      .map(encodeURIComponent)
      .join("/");
    return `${this.baseUrl}/${path}?token=${token}`;
  }

  /** Whether the token opens this parcel, now. */
  opens(token: string, tenantId: TenantId, trackingNumber: string): boolean {
    return isTrackingTokenValid(token, { tenantId, trackingNumber }, new Date(), this.secret);
  }
}
