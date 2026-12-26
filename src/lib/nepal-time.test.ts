import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { addDaysISO, addMonthsISO, calendarDate, calendarDateISO, daysBetweenISO, nepalDay, nepalDayStart, nepalMonth, todayISO, weekStartISO } from "@/lib/nepal-time";
import { sumByDay, sumByMonth } from "@/lib/dashboard-helpers";
import { netTransactionAmount } from "@/lib/money";
import { formatDate, formatDateTime, nightsBetween, nightsText } from "@/lib/utils";

// 2:00 AM on 1 January 2027 in Nepal is still 31 December in UTC.
const TWO_AM_1_JAN = "2026-12-31T20:15:00Z";

// The answer must be the same wherever the staff member's computer is.
describe.each([
  ["Asia/Kathmandu", -345],
  ["UTC", 0],
  ["America/New_York", 300],
  ["Australia/Sydney", -660],
])("Nepal days on a computer in %s", (zone, offset) => {
  beforeEach(() => {
    vi.stubEnv("TZ", zone);
    vi.useFakeTimers({ now: new Date(TWO_AM_1_JAN) });
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.useRealTimers();
  });

  it("really runs in that time zone", () => {
    expect(new Date().getTimezoneOffset()).toBe(offset);
  });

  it("puts a payment at 2:00 AM on 1 January in January", () => {
    expect(nepalDay(TWO_AM_1_JAN)).toBe("2027-01-01");
    expect(nepalMonth(TWO_AM_1_JAN)).toBe("2027-01");
    expect(todayISO()).toBe("2027-01-01");
    expect(formatDate(TWO_AM_1_JAN)).toBe("01 Jan 2027");
    expect(formatDateTime(TWO_AM_1_JAN)).toContain("02:00");
  });

  it("changes day at midnight in Nepal", () => {
    expect(nepalDay("2026-12-31T18:14:59Z")).toBe("2026-12-31");
    expect(nepalDay("2026-12-31T18:15:00Z")).toBe("2027-01-01");
    expect(new Date(nepalDayStart("2027-01-01")).toISOString()).toBe("2026-12-31T18:15:00.000Z");
  });

  it("adds it to the right bar of the charts, with refunds taken off", () => {
    const rows = [
      { created_at: TWO_AM_1_JAN, amount: 50_000, transaction_type: "payment" },
      { created_at: "2026-12-31T21:00:00Z", amount: 4_000, transaction_type: "refund" },
      { created_at: "2026-12-31T10:00:00Z", amount: 1_000, transaction_type: "payment" },
    ];
    expect(sumByMonth(rows, (r) => r.created_at, netTransactionAmount, 2)).toEqual([
      { label: "Dec", total: 1_000 },
      { label: "Jan", total: 46_000 },
    ]);
    expect(sumByDay(rows, (r) => r.created_at, netTransactionAmount, 2).map((d) => d.total)).toEqual([1_000, 46_000]);
  });

  it("keeps a calendar day as it is", () => {
    expect(formatDate("2027-01-10")).toBe("10 Jan 2027");
    expect(calendarDateISO(calendarDate("2027-01-10"))).toBe("2027-01-10");
    expect(addDaysISO("2027-02-28", 1)).toBe("2027-03-01");
    expect(addMonthsISO("2027-01-31", 1)).toBe("2027-02-28");
    expect(weekStartISO("2027-01-01")).toBe("2026-12-27");
    // Across the spring clock change in New York and the autumn one in Sydney.
    expect(nightsBetween("2027-03-10", "2027-04-10")).toBe(31);
    expect(nightsText(1)).toBe("1\u00a0night");
    expect(nightsText(31)).toBe("31\u00a0nights");
    expect(daysBetweenISO("2027-01-10", "2027-01-09")).toBe(-1);
  });
});
