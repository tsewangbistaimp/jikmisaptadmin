import { CalendarCheck } from "lucide-react";
import { cn } from "@/lib/utils";
import { daysBetweenISO, formatCalendarDay } from "@/lib/nepal-time";
import type { FreePeriod } from "@/lib/stays";
import type { RoomStatus } from "@/lib/database.types";

/** "4 Jan". The year is added only when the day is so far away that it could be misread. */
function dayText(day: string, today: string) {
  if (day === today) return "Today";
  const farAway = daysBetweenISO(today, day) > 300;
  return formatCalendarDay(day, { day: "numeric", month: "short", year: farAway ? "numeric" : undefined });
}

function periodText({ from, to }: FreePeriod, today: string) {
  if (to) return `${dayText(from, today)} to ${dayText(to, today)}`;
  return `From ${from === today ? "today" : dayText(from, today)} onwards`;
}

/** When a room can be booked: each free period, and the last one with no end. */
export function FreeDates({
  periods,
  today,
  savedStatus,
  short = false,
  className,
}: {
  periods: FreePeriod[];
  today: string;
  savedStatus: RoomStatus;
  /** With many periods, show the first two and the last one only. */
  short?: boolean;
  className?: string;
}) {
  // A room in cleaning or maintenance has no booking on these days, but it is not ready yet.
  const ready = savedStatus !== "cleaning" && savedStatus !== "maintenance";
  const hidden = short && periods.length > 3 ? periods.length - 3 : 0;
  const shown = hidden ? periods.slice(0, 2) : periods.slice(0, -1);
  return (
    <div className={cn("rounded-2xl px-3 py-2.5", ready ? "bg-green-50" : "bg-slate-100 dark:bg-slate-800", className)}>
      <p
        className={cn(
          "flex items-center gap-1.5 text-xs font-semibold",
          ready ? "text-green-700" : "text-slate-500 dark:text-slate-400"
        )}
      >
        <CalendarCheck className="h-3.5 w-3.5" aria-hidden /> {ready ? "Available" : "No bookings"}
      </p>
      <ul className="mt-1 space-y-0.5 text-sm font-semibold text-slate-900 dark:text-slate-100">
        {shown.map((p) => (
          <li key={p.from}>{periodText(p, today)}</li>
        ))}
        {hidden > 0 && <li className="text-xs font-normal text-slate-500 dark:text-slate-400">+{hidden} more</li>}
        <li>{periodText(periods[periods.length - 1], today)}</li>
      </ul>
    </div>
  );
}
