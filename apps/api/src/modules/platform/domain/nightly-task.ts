import type { TenantId } from "../../../shared/database/index.js";

/** Something the nightly run found wrong. Ids and amounts only: it is logged. */
export interface NightlyAlert {
  /** Which rule does not hold, e.g. `ledger.balance_drift`. */
  readonly rule: string;
  /** A few examples to start from; `count` is how many there are. */
  readonly examples: readonly Readonly<Record<string, string | null>>[];
  readonly count: number;
}

export interface NightlyResult {
  readonly alerts?: readonly NightlyAlert[];
  /** Rows removed or looked at, by name, for the log. */
  readonly counts?: Readonly<Record<string, number>>;
}

/**
 * Work the worker does once a night for each tenant. Must be safe to run twice:
 * a run that fails half way starts again from the first tenant.
 */
export interface NightlyTask {
  readonly name: string;
  run(tenantId: TenantId): Promise<NightlyResult>;
}

/** Every task of this process, bound in the core-worker composition root. */
export const NIGHTLY_TASKS = Symbol("NIGHTLY_TASKS");
export const NIGHTLY_LOGGER = Symbol("NIGHTLY_LOGGER");
/** The Valkey connection BullMQ uses: blocking, so nobody else's. */
export const NIGHTLY_CONNECTION = Symbol("NIGHTLY_CONNECTION");

const EXAMPLES = 20;

/** One alert for the rows that break a rule, or none when no row does. */
export function alertFor(
  rule: string,
  rows: readonly Readonly<Record<string, string | null>>[],
): readonly NightlyAlert[] {
  return rows.length === 0 ? [] : [{ rule, count: rows.length, examples: rows.slice(0, EXAMPLES) }];
}
