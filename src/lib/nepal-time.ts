// One place for every "which day is it?" question.
//
// The business runs on Nepal days (Asia/Kathmandu, UTC+5:45, no daylight
// saving). Two kinds of values are used in the app:
//
//   - a calendar day, "YYYY-MM-DD" (check_in, check_out, expense date). It has
//     no time and no time zone, so it is only ever handled as text or in UTC.
//   - a moment, e.g. created_at (stored in UTC). nepalDay() says which Nepal
//     day it belongs to.
//
// Never use toISOString().slice(0, 10) or created_at.slice(0, 10) for a day:
// between midnight and 5:45 AM in Nepal, UTC is still on the day before.

export const NEPAL_TIME_ZONE = "Asia/Kathmandu";
const NEPAL_OFFSET_MS = (5 * 60 + 45) * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

/** True for a plain calendar day with no time, "YYYY-MM-DD". */
export function isCalendarDay(value: string) {
  return DATE_ONLY.test(value);
}

function utcDate(dateISO: string) {
  return new Date(`${dateISO}T00:00:00Z`);
}

function toDayText(utc: Date) {
  return utc.toISOString().slice(0, 10);
}

/** The Nepal day ("YYYY-MM-DD") of a moment. A plain calendar day is returned as it is. */
export function nepalDay(value: string | Date): string {
  if (typeof value === "string" && isCalendarDay(value)) return value;
  const moment = typeof value === "string" ? new Date(value) : value;
  return toDayText(new Date(moment.getTime() + NEPAL_OFFSET_MS));
}

/** The Nepal month ("YYYY-MM") of a moment or calendar day. */
export function nepalMonth(value: string | Date): string {
  return nepalDay(value).slice(0, 7);
}

/** Today in Nepal, "YYYY-MM-DD". */
export function todayISO(): string {
  return nepalDay(new Date());
}

/** The hour (0-23) in Nepal right now. */
export function nepalHour(now = new Date()): number {
  return new Date(now.getTime() + NEPAL_OFFSET_MS).getUTCHours();
}

/** Midnight in Nepal at the start of a day, as a UTC timestamp for database filters. */
export function nepalDayStart(dateISO: string): string {
  return new Date(utcDate(dateISO).getTime() - NEPAL_OFFSET_MS).toISOString();
}

/** Add (or subtract) whole days. */
export function addDaysISO(dateISO: string, days: number): string {
  return toDayText(new Date(utcDate(dateISO).getTime() + days * DAY_MS));
}

/** Add (or subtract) whole months. 31 January + 1 month is the last day of February. */
export function addMonthsISO(dateISO: string, months: number): string {
  const d = utcDate(dateISO);
  const lastDay = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + months + 1, 0)).getUTCDate();
  return toDayText(new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + months, Math.min(d.getUTCDate(), lastDay))));
}

export function daysAgoISO(days: number): string {
  return addDaysISO(todayISO(), -days);
}

export function monthStartISO(dateISO: string): string {
  return `${dateISO.slice(0, 7)}-01`;
}

/** The Sunday that starts the week of this day. */
export function weekStartISO(dateISO: string): string {
  return addDaysISO(dateISO, -utcDate(dateISO).getUTCDay());
}

/** Whole days from one calendar day to another (negative when `to` is earlier). */
export function daysBetweenISO(from: string, to: string): number {
  return Math.round((utcDate(to).getTime() - utcDate(from).getTime()) / DAY_MS);
}

/** Text for a calendar day, without any time zone shift. */
export function formatCalendarDay(dateISO: string, options: Intl.DateTimeFormatOptions): string {
  return new Intl.DateTimeFormat("en-GB", { ...options, timeZone: "UTC" }).format(utcDate(dateISO));
}

// Month grids (the calendars) are drawn with local Date objects that stand for
// calendar days. These two convert to and from text using local parts only.

/** A local Date that stands for this calendar day. */
export function calendarDate(dateISO: string): Date {
  const [y, m, d] = dateISO.split("-").map(Number);
  return new Date(y, m - 1, d);
}

/** The calendar day a grid Date stands for. */
export function calendarDateISO(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
