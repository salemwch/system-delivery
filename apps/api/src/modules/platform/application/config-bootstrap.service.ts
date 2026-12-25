import { Injectable } from "@nestjs/common";
import { eq } from "drizzle-orm";

import { DatabaseService, TenantContext } from "../../../shared/database/index.js";
import { NotFoundError } from "../../../shared/errors/index.js";
import { CurrencyService } from "../../../shared/money/index.js";
import { FEATURE_KEYS } from "../domain/feature-keys.js";
import { tenantFeatures, tenants } from "../domain/schema.js";
import { OperatingConfigService } from "./operating-config.service.js";
import type { FailureReasonView } from "./operating-config.service.js";

export interface BootstrapConfig {
  readonly features: Record<string, boolean>;
  readonly failureReasons: readonly Pick<
    FailureReasonView,
    "code" | "labels" | "allowsReattempt"
  >[];
  readonly podTypes: readonly string[];
  readonly currency: { readonly code: string; readonly exponent: number; readonly symbol: string };
  readonly timezone: string;
  readonly locales: readonly string[];
  /** ISO-8601 days nobody works: 1 = Monday … 7 = Sunday. */
  readonly weekendDays: readonly number[];
}

/** Display only. A currency without one here is shown by its ISO code. */
const CURRENCY_SYMBOLS: Record<string, string> = {
  TND: "د.ت",
  USD: "$",
  EUR: "€",
  SAR: "﷼",
  AED: "د.إ",
  EGP: "ج.م",
  MAD: "د.م.",
};

/**
 * Everything an app needs before it can draw its first screen.
 *
 * Every value is the tenant's own row. The failure reasons, the languages and the
 * weekend used to be constants here, so a courier that added a reason or worked on
 * Saturdays saw no change on any driver's phone.
 */
@Injectable()
export class ConfigBootstrapService {
  constructor(
    private readonly database: DatabaseService,
    private readonly operatingConfig: OperatingConfigService,
    private readonly currencies: CurrencyService,
  ) {}

  async getBootstrap(): Promise<BootstrapConfig> {
    const { currencyCode, ...config } = await this.database.withTenant(async (tx) => {
      const tenantId = TenantContext.requireTenantId();

      const [tenant] = await tx
        .select({
          currencyCode: tenants.defaultCurrency,
          timezone: tenants.defaultTimezone,
          locales: tenants.supportedLocales,
        })
        .from(tenants)
        .where(eq(tenants.id, tenantId))
        .limit(1);
      if (tenant === undefined) {
        throw new NotFoundError("Tenant");
      }

      const featureRows = await tx
        .select({ key: tenantFeatures.featureKey, enabled: tenantFeatures.enabled })
        .from(tenantFeatures)
        .where(eq(tenantFeatures.tenantId, tenantId));
      const features: Record<string, boolean> = {
        ...Object.fromEntries(FEATURE_KEYS.map((key) => [key, false])),
        ...Object.fromEntries(featureRows.map((row) => [row.key, row.enabled])),
      };

      const reasons = await this.operatingConfig.activeFailureReasons(tx);
      const calendar = await this.operatingConfig.calendarFor(tx);

      return {
        ...tenant,
        features,
        failureReasons: reasons.map(({ code, labels, allowsReattempt }) => ({
          code,
          labels,
          allowsReattempt,
        })),
        weekendDays: calendar.days.filter((day) => !day.isWorking).map((day) => day.dayOfWeek),
        // A courier that requires a photo cannot also accept "left at the door
        // with nothing to show for it".
        podTypes:
          features["POD_PHOTO_REQUIRED"] === true
            ? ["SIGNATURE", "PHOTO", "OTP"]
            : ["SIGNATURE", "PHOTO", "OTP", "CONTACTLESS"],
      };
    });

    return {
      ...config,
      currency: {
        code: currencyCode,
        exponent: await this.currencies.exponentOf(currencyCode),
        symbol: CURRENCY_SYMBOLS[currencyCode] ?? currencyCode,
      },
    };
  }
}
