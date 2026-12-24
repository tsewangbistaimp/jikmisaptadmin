// Aggregation + date-range helpers for the Reports module. Kept separate
// from dashboard-helpers.ts because these operate over an explicit
// [from, to] window chosen by the user (report filters), whereas
// dashboard-helpers.ts always buckets a fixed trailing window ending today.
//
// Every day here is a Nepal day (see nepal-time.ts).
import { nightsBetween } from "@/lib/utils";
import { addDaysISO, addMonthsISO, monthStartISO, nepalDay, todayISO, weekStartISO } from "@/lib/nepal-time";
import { bookingRevenue, countsForRevenue, netTransactionAmount } from "@/lib/money";

// Kept here too, because the reports import it from this file.
export { netTransactionAmount };

export type DateRangePreset = "today" | "yesterday" | "week" | "lastWeek" | "month" | "lastMonth" | "year" | "all" | "custom";

export const DATE_RANGE_PRESET_LABELS: Record<DateRangePreset, string> = {
  today: "Today",
  yesterday: "Yesterday",
  week: "This Week",
  lastWeek: "Last Week",
  month: "This Month",
  lastMonth: "Last Month",
  year: "This Year",
  all: "All Time",
  custom: "Custom Range",
};

/** A date far enough in the past to safely stand in for "the start of all our data" (the app launched in mid-2026). */
const EPOCH = "2020-01-01";

export function getPresetRange(preset: DateRangePreset, custom?: { from: string; to: string }): { from: string; to: string } {
  const today = todayISO();

  switch (preset) {
    case "today":
      return { from: today, to: today };
    case "yesterday": {
      const yesterday = addDaysISO(today, -1);
      return { from: yesterday, to: yesterday };
    }
    case "week":
      return { from: weekStartISO(today), to: today };
    case "lastWeek": {
      const thisWeek = weekStartISO(today);
      return { from: addDaysISO(thisWeek, -7), to: addDaysISO(thisWeek, -1) };
    }
    case "month":
      return { from: monthStartISO(today), to: today };
    case "lastMonth": {
      const thisMonth = monthStartISO(today);
      return { from: addMonthsISO(thisMonth, -1), to: addDaysISO(thisMonth, -1) };
    }
    case "year":
      return { from: `${today.slice(0, 4)}-01-01`, to: today };
    case "all":
      return { from: EPOCH, to: today };
    case "custom":
      return { from: custom?.from || EPOCH, to: custom?.to || today };
  }
}

/** Sum a numeric field for items whose date falls within [from, to] inclusive. */
export function sumInRange<T>(items: T[], dateField: (item: T) => string, valueField: (item: T) => number, from: string, to: string) {
  let total = 0;
  for (const item of items) {
    const raw = dateField(item);
    if (!raw) continue;
    const key = nepalDay(raw);
    if (key >= from && key <= to) total += valueField(item);
  }
  return total;
}

/** Filter items whose date falls within [from, to] inclusive. */
export function filterInRange<T>(items: T[], dateField: (item: T) => string, from: string, to: string) {
  return items.filter((item) => {
    const raw = dateField(item);
    if (!raw) return false;
    const key = nepalDay(raw);
    return key >= from && key <= to;
  });
}

export interface DailyNet {
  date: string;
  income: number;
  expense: number;
  profit: number;
}

/**
 * Build a per-day income/expense/profit map covering every day in
 * [from, to] inclusive (gaps filled with zero), for the financial calendar
 * and the daily P&L chart.
 */
export function buildDailyNet<TI, TE>(
  income: TI[],
  incomeDate: (item: TI) => string,
  incomeAmount: (item: TI) => number,
  expenses: TE[],
  expenseDate: (item: TE) => string,
  expenseAmount: (item: TE) => number,
  from: string,
  to: string
): Map<string, DailyNet> {
  const map = new Map<string, DailyNet>();
  for (let iso = from; iso <= to; iso = addDaysISO(iso, 1)) {
    map.set(iso, { date: iso, income: 0, expense: 0, profit: 0 });
  }
  for (const item of income) {
    const entry = map.get(nepalDay(incomeDate(item)));
    if (entry) entry.income += incomeAmount(item);
  }
  for (const item of expenses) {
    const entry = map.get(nepalDay(expenseDate(item)));
    if (entry) entry.expense += expenseAmount(item);
  }
  for (const entry of map.values()) entry.profit = entry.income - entry.expense;
  return map;
}

export type LedgerEntryType = "income" | "expense";

export interface LedgerEntry {
  id: string;
  /** Nepal day, YYYY-MM-DD. */
  date: string;
  type: LedgerEntryType;
  description: string;
  income: number;
  expense: number;
  runningBalance: number;
  paymentMethod: string;
  reference: string;
  guest: string;
  booking: string;
}

/**
 * Merge transactions (income) and expenses into one chronological ledger
 * with a running balance. Refund transactions (transaction_type "refund")
 * subtract from the running balance instead of adding, since they represent
 * money going back out.
 */
export function buildLedger(
  transactions: {
    id: string;
    amount: number;
    created_at: string;
    payment_method: string;
    transaction_type: string;
    booking: { booking_number: string } | null;
    guest: { full_name: string } | null;
  }[],
  expenses: {
    id: string;
    amount: number;
    date: string;
    title: string;
    payment_method: string;
    category: { name: string } | null;
  }[]
): LedgerEntry[] {
  // Sorted by Nepal day first (an expense has no time), then by the exact time.
  const rows: (Omit<LedgerEntry, "runningBalance"> & { at: string })[] = [];

  for (const t of transactions) {
    const isRefund = t.transaction_type === "refund";
    rows.push({
      id: `t-${t.id}`,
      date: nepalDay(t.created_at),
      at: t.created_at,
      type: "income",
      description: isRefund ? "Refund" : `Payment (${t.transaction_type})`,
      income: netTransactionAmount(t),
      expense: 0,
      paymentMethod: t.payment_method,
      reference: t.booking?.booking_number ?? t.id.slice(0, 8),
      guest: t.guest?.full_name ?? "",
      booking: t.booking?.booking_number ?? "",
    });
  }

  for (const e of expenses) {
    rows.push({
      id: `e-${e.id}`,
      date: e.date,
      at: "",
      type: "expense",
      description: e.title,
      income: 0,
      expense: Number(e.amount),
      paymentMethod: e.payment_method,
      reference: e.category?.name ?? e.id.slice(0, 8),
      guest: "",
      booking: "",
    });
  }

  rows.sort((a, b) => a.date.localeCompare(b.date) || a.at.localeCompare(b.at));

  let balance = 0;
  return rows.map(({ at: _at, ...r }) => {
    balance += r.income - r.expense;
    return { ...r, runningBalance: balance };
  });
}

// ---------------------------------------------------------------------------
// Monthly/Yearly Analytics helpers
// ---------------------------------------------------------------------------

type RoomBooking = { booking_status: string; total_amount: number; advance_paid: number };
type StayDates = { check_in: string; check_out: string };

/**
 * Count "room-nights" — one per room per night actually sold — clipped to
 * [from, to] inclusive. Used for Average Daily Revenue (revenue in range ÷
 * room-nights in range). Which bookings count: see countsForRevenue().
 */
export function roomNightsInRange<T extends RoomBooking & StayDates>(bookings: T[], from: string, to: string): number {
  const rangeEnd = addDaysISO(to, 1);
  let nights = 0;
  for (const b of bookings) {
    if (!countsForRevenue(b)) continue;
    const start = b.check_in > from ? b.check_in : from;
    const end = b.check_out < rangeEnd ? b.check_out : rangeEnd;
    if (end > start) nights += nightsBetween(start, end);
  }
  return nights;
}

export interface RoomAggregate {
  roomId: string;
  bookingCount: number;
  revenue: number;
}

/** Group bookings by room, summing booking count and revenue (a cancelled
 *  booking adds only the money still kept). */
export function aggregateByRoom<T extends RoomBooking & { room_id: string }>(bookings: T[]): Map<string, RoomAggregate> {
  const map = new Map<string, RoomAggregate>();
  for (const b of bookings) {
    if (!countsForRevenue(b)) continue;
    const existing = map.get(b.room_id) ?? { roomId: b.room_id, bookingCount: 0, revenue: 0 };
    existing.bookingCount += 1;
    existing.revenue += bookingRevenue(b);
    map.set(b.room_id, existing);
  }
  return map;
}

/** Average nights per stay. Returns 0 if there are none. */
export function averageStay<T extends RoomBooking & StayDates>(bookings: T[]): number {
  const counted = bookings.filter((b) => countsForRevenue(b));
  if (counted.length === 0) return 0;
  return counted.reduce((s, b) => s + nightsBetween(b.check_in, b.check_out), 0) / counted.length;
}

/** Percentage growth from `previous` to `current`, rounded to 1 decimal place. */
export function growthPct(current: number, previous: number): number {
  if (previous === 0) return current > 0 ? 100 : 0;
  return Math.round(((current - previous) / Math.abs(previous)) * 1000) / 10;
}
