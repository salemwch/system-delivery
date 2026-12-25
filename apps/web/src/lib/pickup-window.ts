import { dayIn } from "./dates";

/**
 * A sensible default pickup window: the next working morning, in the tenant's timezone.
 *
 * Returned in the `YYYY-MM-DDTHH:mm` shape `<input type="datetime-local">`
 * requires — that input has no timezone, so the values must already be wall
 * clock IN THE TENANT'S ZONE or the box shows the server's idea of the time.
 *
 * Tomorrow rather than today because a request made at 17:00 for a window
 * starting at 09:00 would be in the past, and the API would take it. And never a
 * day off: the API refuses a window nobody works in, so a request made on a
 * Saturday would open on a Sunday and fail. A default nobody notices is a default
 * that has to be right.
 */

/** 09:00–12:00. The morning round, before the afternoon deliveries go out. */
const WINDOW_START_HOUR = 9;
const WINDOW_END_HOUR = 12;

export function nextWorkingWindow(
  timeZone: string,
  weekendDays: readonly number[],
  now: Date = new Date(),
): { from: string; to: string } {
  // Calendar dates AS THEY ARE in the tenant's zone: near midnight that is a
  // different day from the server's, and booking a pickup for the wrong day is
  // exactly the kind of error nobody checks for.
  const days = [1, 2, 3, 4, 5, 6, 7].map((ahead) =>
    dayIn(timeZone, new Date(now.getTime() + ahead * 24 * 60 * 60 * 1000)),
  );
  const day = days.find((date) => !weekendDays.includes(isoWeekday(date))) ?? days[0] ?? "";

  const pad = (hour: number): string => String(hour).padStart(2, "0");
  return {
    from: `${day}T${pad(WINDOW_START_HOUR)}:00`,
    to: `${day}T${pad(WINDOW_END_HOUR)}:00`,
  };
}

/** 1 = Monday … 7 = Sunday, for a `YYYY-MM-DD`. */
function isoWeekday(date: string): number {
  return new Date(`${date}T00:00:00Z`).getUTCDay() || 7;
}
