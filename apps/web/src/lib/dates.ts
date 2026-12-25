/**
 * Calendar days in the courier's own timezone, as `YYYY-MM-DD`.
 *
 * ⚠️ `new Date()` on the server is UTC. For a courier in Africa/Tunis (UTC+1)
 * the first hour of every day falls on the previous one, so a receipt entered
 * at 00:30 on the 1st would land in the wrong month. `en-CA` formats as
 * `YYYY-MM-DD`, the shape the API takes.
 */
export function dayIn(timeZone: string, instant: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(instant);
}

/** A reporting window: the days asked for, or else the current month. */
export function monthBounds(
  from: string | undefined,
  to: string | undefined,
  timeZone: string,
): { readonly from: string; readonly to: string; readonly today: string } {
  const today = dayIn(timeZone);
  const month = today.slice(0, 7);
  const lastDay = new Date(Date.UTC(Number(today.slice(0, 4)), Number(today.slice(5, 7)), 0));
  return { from: from ?? `${month}-01`, to: to ?? lastDay.toISOString().slice(0, 10), today };
}

/** `YYYY-MM-DD`, or undefined for anything else: a day typed into the address bar. */
export function toDay(value: string | undefined): string | undefined {
  return value !== undefined && /^\d{4}-\d{2}-\d{2}$/u.test(value) ? value : undefined;
}

/** Long enough to renew an insurance or a licence before it lapses. */
const RENEW_WITHIN_DAYS = 30;

/** Whether a paper dated this day has lapsed, is about to, or is fine. */
export function validityOn(expiresOn: string, today: string): "expired" | "soon" | "valid" {
  if (expiresOn < today) {
    return "expired";
  }
  const left = (Date.parse(expiresOn) - Date.parse(today)) / 86_400_000;
  return left <= RENEW_WITHIN_DAYS ? "soon" : "valid";
}

/** Under this, the difference is a slow network and two clocks, not a lost signal. */
const OFFLINE_AFTER_MS = 2 * 60_000;

/**
 * How long something waited on a phone before it reached us, in seconds, or null
 * when it arrived straight away. A dispatcher reading "delivered 08:31" needs to
 * know we only heard at 09:04.
 */
export function offlineSeconds(occurredAt: string, recordedAt: string): number | null {
  const delay = Date.parse(recordedAt) - Date.parse(occurredAt);
  return delay < OFFLINE_AFTER_MS ? null : Math.round(delay / 1000);
}
