import { Injectable } from "@nestjs/common";
import { asc, eq } from "drizzle-orm";

import { DatabaseService, TenantContext } from "../../../shared/database/index.js";
import type { TenantTransaction } from "../../../shared/database/index.js";
import {
  addWorkingHours,
  nextWorkingInstant,
  parseTimeToMinutes,
} from "../domain/working-calendar.js";
import type { IsoWeekday, WorkingCalendar } from "../domain/working-calendar.js";
import {
  DEFAULT_FAILURE_REASONS,
  DEFAULT_SLA_TEMPLATES,
  DEFAULT_WORKING_WEEK,
} from "../domain/operating-defaults.js";
import { failureReasons, holidays, slaTemplates, tenants, workingHours } from "../domain/schema.js";
import type { FailureReasonRow, SlaTemplateRow } from "../domain/schema.js";

/** What a driver's app needs to render the failure picker. */
export interface FailureReasonView {
  readonly code: string;
  readonly labels: Record<string, string>;
  readonly allowsReattempt: boolean;
  readonly fault: string;
  readonly displayOrder: number;
  /** False once retired: past attempts keep it, drivers no longer see it. */
  readonly active: boolean;
}

export interface ReattemptDecision {
  /** False → the shipment goes straight to RETURN_PENDING. */
  readonly allowed: boolean;
  /** When the next attempt may be made. Null when no further attempt is due. */
  readonly nextAttemptAt: Date | null;
  readonly reason: "ALLOWED" | "REASON_FORBIDS" | "ATTEMPTS_EXHAUSTED";
}

/**
 * Per-tenant operating configuration and the scheduling it drives
 * (docs/01-mvp-scope.md §4.1 #1.8, §4.2 #2.7, §4.7 #7.7).
 *
 * Changed through `OperatingSettingsService`; read here. Three things live in
 * these tables that were previously TypeScript constants, and each was wrong as a
 * constant:
 *
 *  - the FAILURE TAXONOMY, which DM5 wants confirmed against a real courier;
 *  - WORKING HOURS, hardcoded to a Saturday–Sunday weekend that is wrong for
 *    much of the region this platform targets;
 *  - SLA TEMPLATES, which did not exist at all.
 *
 * ⚠️ `decideReattempt` is the reason this module matters. `allowsReattempt` was
 * defined in the old constants and NEVER CONSULTED — a parcel the customer had
 * explicitly refused was driven out twice more before returning. In a COD market
 * each of those is a wasted trip plus a return leg.
 */
@Injectable()
export class OperatingConfigService {
  constructor(private readonly database: DatabaseService) {}

  /**
   * Gives a brand-new tenant the configuration every code path assumes it has.
   *
   * ⚠️ Runs in the CALLER'S transaction, which must already be scoped to the new
   * tenant — a half-provisioned courier with features but no failure taxonomy is
   * worse than one that failed to provision at all, because nothing errors.
   *
   * Idempotent on every table, so re-running provisioning (or back-filling a
   * tenant created before this existed) is safe.
   */
  async seedDefaults(tx: TenantTransaction, tenantId: string): Promise<void> {
    await tx
      .insert(failureReasons)
      .values(
        DEFAULT_FAILURE_REASONS.map((reason) => ({
          tenantId,
          code: reason.code,
          labels: reason.labels,
          allowsReattempt: reason.allowsReattempt,
          fault: reason.fault,
          displayOrder: reason.displayOrder,
          active: true,
        })),
      )
      .onConflictDoNothing({ target: [failureReasons.tenantId, failureReasons.code] });

    await tx
      .insert(workingHours)
      .values(DEFAULT_WORKING_WEEK.map((day) => ({ tenantId, ...day })))
      .onConflictDoNothing({ target: [workingHours.tenantId, workingHours.dayOfWeek] });

    await tx
      .insert(slaTemplates)
      .values(DEFAULT_SLA_TEMPLATES.map((template) => ({ tenantId, ...template })))
      .onConflictDoNothing({ target: [slaTemplates.tenantId, slaTemplates.serviceLevel] });
  }

  /** The reasons a driver may give, in the order the picker shows them. */
  async activeFailureReasons(tx: TenantTransaction): Promise<readonly FailureReasonView[]> {
    const rows = await tx
      .select()
      .from(failureReasons)
      .where(eq(failureReasons.active, true))
      .orderBy(asc(failureReasons.displayOrder), asc(failureReasons.code));
    return rows.map(toFailureReasonView);
  }

  // ── The scheduling this configuration exists for ──────────────────────────

  /**
   * The promised delivery instant for a shipment accepted now.
   *
   * Measured in WORKING hours: a parcel accepted at 17:00 on Friday with a
   * 24-hour promise is due Monday, not Saturday evening.
   */
  async promisedBy(
    tx: TenantTransaction,
    serviceLevel: string,
    from: Date = new Date(),
  ): Promise<Date | null> {
    const template = await this.slaFor(tx, serviceLevel);
    if (template === null) {
      return null;
    }
    const calendar = await this.calendarFor(tx);
    return addWorkingHours(from, template.deliveryHours, calendar);
  }

  /**
   * Whether a failed delivery may be re-attempted, and when.
   *
   * ⚠️ Consults the REASON first, and that is the fix this module exists for.
   * `allowsReattempt` was defined in the old constants and never read, so a
   * `CUSTOMER_REFUSED` parcel consumed its remaining attempts — each one a
   * wasted trip to a customer who had already said no, plus the return leg
   * afterwards.
   */
  async decideReattempt(
    tx: TenantTransaction,
    input: {
      readonly reasonCode: string;
      readonly attemptNumber: number;
      readonly maxAttempts: number;
      readonly serviceLevel: string;
      readonly failedAt?: Date;
    },
  ): Promise<ReattemptDecision> {
    const reasonRows = await tx
      .select({ allowsReattempt: failureReasons.allowsReattempt })
      .from(failureReasons)
      .where(eq(failureReasons.code, input.reasonCode))
      .limit(1);

    const reason = reasonRows[0];
    // An unknown code is treated as re-attemptable. Fail OPEN here on purpose:
    // refusing to retry because a tenant mistyped a code would strand a
    // deliverable parcel, and the attempt cap still bounds the damage.
    if (reason !== undefined && !reason.allowsReattempt) {
      return { allowed: false, nextAttemptAt: null, reason: "REASON_FORBIDS" };
    }

    if (input.attemptNumber >= input.maxAttempts) {
      return { allowed: false, nextAttemptAt: null, reason: "ATTEMPTS_EXHAUSTED" };
    }

    const template = await this.slaFor(tx, input.serviceLevel);
    const delayHours = template?.reattemptDelayHours ?? DEFAULT_REATTEMPT_DELAY_HOURS;
    const calendar = await this.calendarFor(tx);
    const failedAt = input.failedAt ?? new Date();

    // Delay measured in working hours, then landed on a working instant: a parcel
    // that fails at 17:55 on Saturday is due Monday at opening, not Sunday.
    const earliest =
      delayHours === 0
        ? nextWorkingInstant(failedAt, calendar)
        : addWorkingHours(failedAt, delayHours, calendar);

    return { allowed: true, nextAttemptAt: earliest, reason: "ALLOWED" };
  }

  /** The tenant's working calendar, assembled from its own rows. */
  async calendarFor(tx: TenantTransaction): Promise<WorkingCalendar> {
    const tenantId = TenantContext.requireTenantId();

    const [tenantRow] = await tx
      .select({ timezone: tenants.defaultTimezone })
      .from(tenants)
      .where(eq(tenants.id, tenantId))
      .limit(1);

    const dayRows = await tx.select().from(workingHours).orderBy(asc(workingHours.dayOfWeek));
    const holidayRows = await tx.select({ day: holidays.day }).from(holidays);

    return {
      timezone: tenantRow?.timezone ?? "Africa/Tunis",
      // A tenant with no configured week falls back to Monday–Saturday. Not a
      // silent guess: 0026 seeds every tenant, so an empty set means someone
      // deleted the rows, and a courier that can never schedule anything is a
      // worse failure than a sensible default.
      days:
        dayRows.length > 0
          ? dayRows.map((row) => ({
              dayOfWeek: row.dayOfWeek as IsoWeekday,
              opensAtMinutes: parseTimeToMinutes(row.opensAt),
              closesAtMinutes: parseTimeToMinutes(row.closesAt),
              isWorking: row.isWorking,
            }))
          : FALLBACK_WEEK,
      holidays: new Set(holidayRows.map((row) => row.day)),
    };
  }

  private async slaFor(
    tx: TenantTransaction,
    serviceLevel: string,
  ): Promise<SlaTemplateRow | null> {
    const rows = await tx
      .select()
      .from(slaTemplates)
      .where(eq(slaTemplates.serviceLevel, serviceLevel))
      .limit(1);
    return rows[0] ?? null;
  }
}

/** Used only when a tenant's `working_hours` rows are missing entirely. */
const FALLBACK_WEEK: readonly {
  dayOfWeek: IsoWeekday;
  opensAtMinutes: number;
  closesAtMinutes: number;
  isWorking: boolean;
}[] = [
  { dayOfWeek: 1, opensAtMinutes: 480, closesAtMinutes: 1080, isWorking: true },
  { dayOfWeek: 2, opensAtMinutes: 480, closesAtMinutes: 1080, isWorking: true },
  { dayOfWeek: 3, opensAtMinutes: 480, closesAtMinutes: 1080, isWorking: true },
  { dayOfWeek: 4, opensAtMinutes: 480, closesAtMinutes: 1080, isWorking: true },
  { dayOfWeek: 5, opensAtMinutes: 480, closesAtMinutes: 1080, isWorking: true },
  { dayOfWeek: 6, opensAtMinutes: 480, closesAtMinutes: 780, isWorking: true },
  { dayOfWeek: 7, opensAtMinutes: 480, closesAtMinutes: 1080, isWorking: false },
];

const DEFAULT_REATTEMPT_DELAY_HOURS = 24;

export function toFailureReasonView(row: FailureReasonRow): FailureReasonView {
  return {
    code: row.code,
    // JSONB comes back as unknown; a malformed labels blob renders as no labels
    // rather than crashing a driver's picker.
    labels:
      typeof row.labels === "object" && row.labels !== null
        ? (row.labels as Record<string, string>)
        : {},
    allowsReattempt: row.allowsReattempt,
    fault: row.fault,
    displayOrder: row.displayOrder,
    active: row.active,
  };
}
