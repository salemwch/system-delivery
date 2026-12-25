import { Injectable } from "@nestjs/common";
import { asc, eq, sql } from "drizzle-orm";

import { DatabaseService, TenantContext } from "../../../shared/database/index.js";
import type { TenantTransaction } from "../../../shared/database/index.js";
import { NotFoundError } from "../../../shared/errors/index.js";
import { parseWithZod } from "../../../shared/http/index.js";
import {
  failureCodeSchema,
  failureReasonSchema,
  holidayDaySchema,
  holidaySchema,
  serviceLevelSchema,
  slaTemplateSchema,
  workingHoursSchema,
} from "../domain/operating-dtos.js";
import { failureReasons, holidays, slaTemplates, workingHours } from "../domain/schema.js";
import type { SlaTemplateRow } from "../domain/schema.js";
import { AuditService } from "./audit.service.js";
import { toFailureReasonView } from "./operating-config.service.js";
import type { FailureReasonView } from "./operating-config.service.js";

export interface OperatingSettings {
  readonly workingHours: readonly {
    readonly dayOfWeek: number;
    readonly opensAt: string;
    readonly closesAt: string;
    readonly isWorking: boolean;
  }[];
  readonly holidays: readonly { readonly day: string; readonly label: string }[];
  readonly failureReasons: readonly FailureReasonView[];
  readonly slaTemplates: readonly Pick<
    SlaTemplateRow,
    "serviceLevel" | "deliveryHours" | "reattemptDelayHours" | "maxAttempts"
  >[];
}

/**
 * Where a courier changes how it operates: its week, its holidays, what a driver
 * may give as a reason, and what each service promises (docs/01 §4.1 #1.8).
 *
 * `OperatingConfigService` READS this configuration to schedule parcels; this one
 * is the only writer. Every change is audited: moving a closing time moves the
 * date promised to every customer from then on, and "who changed it, and when" is
 * the first question when promises start being missed.
 */
@Injectable()
export class OperatingSettingsService {
  constructor(
    private readonly database: DatabaseService,
    private readonly audit: AuditService,
  ) {}

  async read(): Promise<OperatingSettings> {
    return this.database.withTenant(async (tx) => {
      const days = await tx.select().from(workingHours).orderBy(asc(workingHours.dayOfWeek));
      const closed = await tx
        .select({ day: holidays.day, label: holidays.label })
        .from(holidays)
        .orderBy(asc(holidays.day));
      const reasons = await tx
        .select()
        .from(failureReasons)
        .orderBy(asc(failureReasons.displayOrder), asc(failureReasons.code));
      const templates = await tx
        .select()
        .from(slaTemplates)
        .orderBy(asc(slaTemplates.serviceLevel));

      return {
        workingHours: days.map((day) => ({
          dayOfWeek: day.dayOfWeek,
          // TIME comes back as HH:MM:SS; seconds are not something anyone sets.
          opensAt: day.opensAt.slice(0, 5),
          closesAt: day.closesAt.slice(0, 5),
          isWorking: day.isWorking,
        })),
        holidays: closed,
        failureReasons: reasons.map(toFailureReasonView),
        slaTemplates: templates.map((template) => ({
          serviceLevel: template.serviceLevel,
          deliveryHours: template.deliveryHours,
          reattemptDelayHours: template.reattemptDelayHours,
          maxAttempts: template.maxAttempts,
        })),
      };
    });
  }

  /** Replaces the whole week: seven days or none, so no day is ever undefined. */
  async setWorkingHours(input: unknown): Promise<void> {
    const { days } = parseWithZod(workingHoursSchema, input);

    await this.change("working_hours", { days }, async (tx, tenantId) => {
      await tx
        .insert(workingHours)
        .values(days.map((day) => ({ tenantId, ...day })))
        .onConflictDoUpdate({
          target: [workingHours.tenantId, workingHours.dayOfWeek],
          set: {
            opensAt: sql`excluded.opens_at`,
            closesAt: sql`excluded.closes_at`,
            isWorking: sql`excluded.is_working`,
            updatedAt: sql`now()`,
          },
        });
    });
  }

  /** Marks a day closed. Naming the same day again changes its label. */
  async addHoliday(input: unknown): Promise<void> {
    const dto = parseWithZod(holidaySchema, input);

    await this.change("holiday", { added: dto.day }, async (tx, tenantId) => {
      const label = dto.label ?? "";
      await tx
        .insert(holidays)
        .values({ tenantId, day: dto.day, label })
        .onConflictDoUpdate({ target: [holidays.tenantId, holidays.day], set: { label } });
    });
  }

  async removeHoliday(input: unknown): Promise<void> {
    const day = parseWithZod(holidayDaySchema, input);

    await this.change("holiday", { removed: day }, async (tx) => {
      const removed = await tx
        .delete(holidays)
        .where(eq(holidays.day, day))
        .returning({ day: holidays.day });
      if (removed[0] === undefined) {
        throw new NotFoundError("Holiday");
      }
    });
  }

  /**
   * Adds a failure reason, or changes one.
   *
   * ⚠️ Retired with `active: false`, never deleted. The code is written on every
   * failed attempt, so a deleted reason would leave past attempts pointing at
   * nothing, and last quarter's failure report would silently lose rows.
   */
  async saveFailureReason(codeInput: unknown, input: unknown): Promise<FailureReasonView> {
    const code = parseWithZod(failureCodeSchema, codeInput);
    const dto = parseWithZod(failureReasonSchema, input);

    return this.change("failure_reason", { code, ...dto }, async (tx, tenantId) => {
      const [row] = await tx
        .insert(failureReasons)
        .values({ tenantId, code, ...dto })
        .onConflictDoUpdate({
          target: [failureReasons.tenantId, failureReasons.code],
          set: { ...dto, updatedAt: sql`now()` },
        })
        .returning();
      if (row === undefined) {
        throw new Error("Failure reason upsert returned no row");
      }
      return toFailureReasonView(row);
    });
  }

  /** What a service promises from now on. Parcels already created keep their date. */
  async setSlaTemplate(serviceLevelInput: unknown, input: unknown): Promise<void> {
    const serviceLevel = parseWithZod(serviceLevelSchema, serviceLevelInput);
    const dto = parseWithZod(slaTemplateSchema, input);

    await this.change("sla_template", { serviceLevel, ...dto }, async (tx, tenantId) => {
      await tx
        .insert(slaTemplates)
        .values({ tenantId, serviceLevel, ...dto })
        .onConflictDoUpdate({
          target: [slaTemplates.tenantId, slaTemplates.serviceLevel],
          set: { ...dto, updatedAt: sql`now()` },
        });
    });
  }

  /** One write and its audit entry, in one transaction. */
  private async change<T>(
    setting: string,
    context: Record<string, unknown>,
    write: (tx: TenantTransaction, tenantId: string) => Promise<T>,
  ): Promise<T> {
    return this.database.withTenant(async (tx) => {
      const tenantId = TenantContext.requireTenantId();
      const result = await write(tx, tenantId);
      await this.audit.record(tx, {
        action: "tenant.updated",
        resourceType: setting,
        resourceId: tenantId,
        context,
      });
      return result;
    });
  }
}
