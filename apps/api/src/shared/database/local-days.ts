import { sql } from "drizzle-orm";
import type { AnyColumn, SQL } from "drizzle-orm";

/**
 * "On these calendar days", in the courier's own timezone. Both days included;
 * an absent bound leaves that side open, and with neither there is no condition.
 *
 * ⚠️ `occurred_at::date = '2026-07-23'` cuts the day at midnight UTC, which is
 * 01:00 in Tunis: a parcel delivered at 00:30 fell on the day before, so a day
 * that balanced on the ground did not balance on screen.
 *
 * The bounds are computed and the column is left bare, so an index on it still
 * applies. `from` and `to` are ISO dates (YYYY-MM-DD), validated by the caller.
 */
export function onLocalDays(
  column: AnyColumn | SQL,
  days: { readonly from?: string | undefined; readonly to?: string | undefined },
  timezone: string,
): SQL | undefined {
  const midnight = (date: SQL): SQL => sql`(${date})::timestamp at time zone ${timezone}::text`;
  const conditions = [
    ...(days.from === undefined ? [] : [sql`${column} >= ${midnight(sql`${days.from}::date`)}`]),
    ...(days.to === undefined ? [] : [sql`${column} < ${midnight(sql`${days.to}::date + 1`)}`]),
  ];
  return conditions.length === 0 ? undefined : sql`(${sql.join(conditions, sql` and `)})`;
}

/** Today's date (YYYY-MM-DD) on the courier's own calendar. */
export function localToday(timezone: string, now: Date = new Date()): string {
  // `en-CA` is the locale whose short date IS ISO 8601.
  return new Intl.DateTimeFormat("en-CA", { timeZone: timezone }).format(now);
}
