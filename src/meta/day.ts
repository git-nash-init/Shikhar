/**
 * Calendar days. The meta layer never asks for the time: the caller passes the
 * device's local date as 'YYYY-MM-DD' (see `localDay`). Everything else counts
 * whole days, so daylight saving and time zones cannot split or double a day.
 */
export type LocalDay = string;

/** The device's own calendar date. The caller supplies the Date, e.g. `localDay(new Date())`. */
export function localDay(date: Date): LocalDay {
  const y = String(date.getFullYear()).padStart(4, '0');
  const m = String(date.getMonth() + 1).padStart(2, '0');
  return `${y}-${m}-${String(date.getDate()).padStart(2, '0')}`;
}

/** Days since 1970-01-01, or null when the text is not a real date. */
export function dayNumber(day: unknown): number | null {
  const m = typeof day === 'string' ? /^(\d{4})-(\d{2})-(\d{2})$/.exec(day) : null;
  if (!m) return null;
  const ms = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  const n = Math.round(ms / 86_400_000);
  // Date.UTC rolls 31 February over into March; that is not a date we accept.
  return Number.isFinite(n) && n >= 0 && dayText(n) === day ? n : null;
}

export function dayText(n: number): LocalDay {
  return new Date(n * 86_400_000).toISOString().slice(0, 10);
}

/** Weeks start on Monday. */
export function weekNumber(day: number): number {
  return Math.floor((day + 3) / 7);
}

/** Days left in the week, today included. */
export function daysLeftInWeek(day: number): number {
  return 7 - ((day + 3) % 7);
}
