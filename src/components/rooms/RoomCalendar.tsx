import * as React from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { cn } from "@/lib/utils";
import { calendarDate, calendarDateISO, todayISO } from "@/lib/nepal-time";

const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const MONTH_LABEL = new Intl.DateTimeFormat("en-US", { month: "long", year: "numeric" });

export interface BookedRange {
  check_in: string;
  check_out: string;
}

/**
 * A month calendar for a single room, shading every day that falls inside
 * one of its booked date ranges (check_in inclusive, check_out exclusive —
 * matching how the booking system itself treats stays) so staff can see at
 * a glance which days are taken and which are free, not just a single
 * "available from" date.
 */
export function RoomCalendar({ bookedRanges }: { bookedRanges: BookedRange[] }) {
  const today = todayISO();
  const [cursor, setCursor] = React.useState(() => calendarDate(today));

  const isBooked = React.useCallback(
    (iso: string) => bookedRanges.some((r) => iso >= r.check_in && iso < r.check_out),
    [bookedRanges]
  );

  const weeks = React.useMemo(() => {
    const year = cursor.getFullYear();
    const month = cursor.getMonth();
    const firstOfMonth = new Date(year, month, 1);
    const startOffset = firstOfMonth.getDay();
    const gridStart = new Date(year, month, 1 - startOffset);

    const days: { date: Date; inMonth: boolean }[] = [];
    for (let i = 0; i < 42; i++) {
      const d = new Date(gridStart);
      d.setDate(gridStart.getDate() + i);
      days.push({ date: d, inMonth: d.getMonth() === month });
    }
    while (days.length > 35 && days.slice(-7).every((d) => !d.inMonth)) {
      days.splice(days.length - 7, 7);
    }

    const rows: { date: Date; inMonth: boolean }[][] = [];
    for (let i = 0; i < days.length; i += 7) rows.push(days.slice(i, i + 7));
    return rows;
  }, [cursor]);

  return (
    <div>
      <div className="mb-3 flex items-center justify-between">
        <button
          onClick={() => setCursor((c) => new Date(c.getFullYear(), c.getMonth() - 1, 1))}
          aria-label="Previous month"
          className="flex h-10 w-10 items-center justify-center rounded-full text-slate-500 dark:text-slate-400 hover:bg-slate-50 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-300"
        >
          <ChevronLeft className="h-5 w-5" />
        </button>
        <p className="text-[17px] tracking-[-0.01em] font-bold text-slate-800 dark:text-slate-200">{MONTH_LABEL.format(cursor)}</p>
        <button
          onClick={() => setCursor((c) => new Date(c.getFullYear(), c.getMonth() + 1, 1))}
          aria-label="Next month"
          className="flex h-10 w-10 items-center justify-center rounded-full text-slate-500 dark:text-slate-400 hover:bg-slate-50 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-300"
        >
          <ChevronRight className="h-5 w-5" />
        </button>
      </div>

      <div className="grid grid-cols-7 gap-y-1 text-center">
        {WEEKDAYS.map((w) => (
          <p key={w} aria-label={w} className="pb-1 text-[13px] text-slate-500 dark:text-slate-400">
            {w[0]}
          </p>
        ))}

        {weeks.flat().map(({ date, inMonth }, i) => {
          const iso = calendarDateISO(date);
          const isToday = iso === today;
          const booked = inMonth && isBooked(iso);
          return (
            <div key={i} className="flex items-center justify-center py-1">
              <span
                aria-label={booked ? `${date.getDate()}, booked` : undefined}
                aria-current={isToday ? "date" : undefined}
                className={cn(
                  "flex h-9 w-9 items-center justify-center rounded-full text-[15px]",
                  !inMonth && "text-slate-300 dark:text-slate-600",
                  inMonth && !booked && "text-slate-900 dark:text-slate-100",
                  booked && "bg-brand-500 font-bold text-white dark:bg-brand-400 dark:text-navy-900",
                  isToday && "font-bold ring-2 ring-slate-900 dark:ring-slate-100",
                  isToday && booked && "ring-offset-2 ring-offset-white dark:ring-offset-slate-900"
                )}
              >
                {date.getDate()}
              </span>
            </div>
          );
        })}
      </div>

      <div className="mt-3 flex flex-wrap items-center justify-center gap-x-5 gap-y-1 text-[13px] text-slate-500 dark:text-slate-400">
        <span className="flex items-center gap-2">
          <span className="h-3 w-3 rounded-full bg-brand-500 dark:bg-brand-400" /> Booked for that night
        </span>
        <span className="flex items-center gap-2">
          <span className="h-3 w-3 rounded-full ring-2 ring-inset ring-slate-900 dark:ring-slate-100" /> Today
        </span>
      </div>
    </div>
  );
}
