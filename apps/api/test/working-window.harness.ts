import { DEFAULT_WORKING_WEEK } from "../src/modules/platform/domain/operating-defaults.js";
import {
  nextWorkingInstant,
  parseTimeToMinutes,
} from "../src/modules/platform/domain/working-calendar.js";
import type { IsoWeekday } from "../src/modules/platform/domain/working-calendar.js";

/**
 * Two hours from the opening of the next working day, for a courier with the
 * default week.
 *
 * A pickup is refused outside working hours, so `now + 1 hour` would pass on a
 * weekday afternoon and fail every evening and every Sunday.
 */
export function workingWindow(): { readonly from: Date; readonly to: Date } {
  const from = nextWorkingInstant(new Date(Date.now() + 24 * 3_600_000), {
    timezone: "Africa/Tunis",
    holidays: new Set(),
    days: DEFAULT_WORKING_WEEK.map((day) => ({
      dayOfWeek: day.dayOfWeek as IsoWeekday,
      opensAtMinutes: parseTimeToMinutes(day.opensAt),
      // Two hours early, so a start found "now" still leaves room for the window.
      closesAtMinutes: parseTimeToMinutes(day.closesAt) - 120,
      isWorking: day.isWorking,
    })),
  });
  return { from, to: new Date(from.getTime() + 2 * 3_600_000) };
}
