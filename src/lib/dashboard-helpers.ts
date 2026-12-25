// Small client-side aggregation helpers for the dashboard charts.
// Everything here buckets real rows (bookings/transactions) into time series —
// no synthetic/fake data. Every bucket is a Nepal day, week, month or year.
import {
  addDaysISO,
  addMonthsISO,
  daysAgoISO,
  formatCalendarDay,
  monthStartISO,
  nepalDay,
  todayISO,
  weekStartISO,
} from "@/lib/nepal-time";

export { daysAgoISO };

type Unit = "day" | "week" | "month" | "year";

/** The first day of the bucket that this day falls in. */
function bucketStart(dateISO: string, unit: Unit) {
  if (unit === "day") return dateISO;
  if (unit === "week") return weekStartISO(dateISO);
  if (unit === "month") return monthStartISO(dateISO);
  return `${dateISO.slice(0, 4)}-01-01`;
}

function stepBack(startISO: string, unit: Unit, n: number) {
  if (unit === "day") return addDaysISO(startISO, -n);
  if (unit === "week") return addDaysISO(startISO, -7 * n);
  return addMonthsISO(startISO, unit === "month" ? -n : -12 * n);
}

/** Add up `valueField` per bucket for the last `n` buckets, ending with the current one. */
function sumBy<T>(items: T[], dateField: (item: T) => string, valueField: (item: T) => number, unit: Unit, n: number) {
  const current = bucketStart(todayISO(), unit);
  const buckets = new Map<string, number>();
  for (let i = n - 1; i >= 0; i--) buckets.set(stepBack(current, unit, i), 0);
  for (const item of items) {
    const raw = dateField(item);
    if (!raw) continue;
    const key = bucketStart(nepalDay(raw), unit);
    if (buckets.has(key)) buckets.set(key, (buckets.get(key) ?? 0) + valueField(item));
  }
  return Array.from(buckets.entries()).map(([date, total]) => ({ date, total }));
}

const one = () => 1;

/** Count how many items fall on each of the last `days` days. */
export function countByDay<T>(items: T[], dateField: (item: T) => string, days: number) {
  return sumBy(items, dateField, one, "day", days).map(({ date, total }) => ({
    date,
    label: formatCalendarDay(date, { weekday: "short" }),
    count: total,
  }));
}

/** Sum a numeric field per day for the last `days` days. */
export function sumByDay<T>(items: T[], dateField: (item: T) => string, valueField: (item: T) => number, days: number) {
  return sumBy(items, dateField, valueField, "day", days).map(({ date, total }) => ({
    date,
    label: String(Number(date.slice(8, 10))),
    total,
  }));
}

/** Count items per week (Sun–Sat) for the last `weeks` weeks. */
export function countByWeek<T>(items: T[], dateField: (item: T) => string, weeks: number) {
  return sumByWeek(items, dateField, one, weeks).map(({ label, total }) => ({ label, count: total }));
}

/** Count items per calendar month for the last `months` months. */
export function countByMonth<T>(items: T[], dateField: (item: T) => string, months: number) {
  return sumByMonth(items, dateField, one, months).map(({ label, total }) => ({ label, count: total }));
}

/** Sum a numeric field per calendar month for the last `months` months. */
export function sumByMonth<T>(items: T[], dateField: (item: T) => string, valueField: (item: T) => number, months: number) {
  return sumBy(items, dateField, valueField, "month", months).map(({ date, total }) => ({
    label: formatCalendarDay(date, { month: "short" }),
    total,
  }));
}

export function monthOverMonthChange(current: number, previous: number) {
  if (previous === 0) return current > 0 ? 100 : 0;
  return Math.round(((current - previous) / Math.abs(previous)) * 100);
}

/** Sum a numeric field per week (Sun–Sat) for the last `weeks` weeks. */
export function sumByWeek<T>(items: T[], dateField: (item: T) => string, valueField: (item: T) => number, weeks: number) {
  return sumBy(items, dateField, valueField, "week", weeks).map(({ date, total }) => ({
    label: formatCalendarDay(date, { day: "2-digit", month: "short" }),
    total,
  }));
}

/** Sum a numeric field per calendar year for the last `years` years (inclusive of the current year). */
export function sumByYear<T>(items: T[], dateField: (item: T) => string, valueField: (item: T) => number, years: number) {
  return sumBy(items, dateField, valueField, "year", years).map(({ date, total }) => ({ label: date.slice(0, 4), total }));
}
