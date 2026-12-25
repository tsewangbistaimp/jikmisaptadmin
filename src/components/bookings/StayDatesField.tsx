import * as React from "react";
import { createPortal } from "react-dom";
import { CalendarDays, ChevronLeft, ChevronRight } from "lucide-react";
import { Dialog } from "@/components/ui/dialog";
import { FieldError } from "@/components/ui/input";
import { addDaysISO, addMonthsISO, daysBetweenISO, formatCalendarDay, monthStartISO, todayISO, weekStartISO } from "@/lib/nepal-time";
import { cn, nightsBetween } from "@/lib/utils";

const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

const nightsText = (nights: number) => `${nights} night${nights === 1 ? "" : "s"}`;

/** "15 Jan – 22 Jan 2027". The first year is only shown when it is a different one. */
function formatStay(checkIn: string, checkOut: string) {
  const sameYear = checkIn.slice(0, 4) === checkOut.slice(0, 4);
  const from = formatCalendarDay(checkIn, { day: "numeric", month: "short", ...(sameYear ? {} : { year: "numeric" }) });
  return `${from} – ${formatCalendarDay(checkOut, { day: "numeric", month: "short", year: "numeric" })}`;
}

interface StayDatesFieldProps {
  /** "YYYY-MM-DD", or "" when not chosen yet. */
  checkIn: string;
  checkOut: string;
  /** Called once, with both dates, after the check-out day is tapped. */
  onChange: (checkIn: string, checkOut: string) => void;
  error?: string;
  className?: string;
  ref?: React.Ref<HTMLButtonElement>;
}

/** One button for both dates of a stay. It opens a calendar where the first
 *  tap is the check-in and the second tap is the check-out. */
export function StayDatesField({ checkIn, checkOut, onChange, error, className, ref }: StayDatesFieldProps) {
  const id = React.useId();
  const [open, setOpen] = React.useState(false);
  const buttonRef = React.useRef<HTMLButtonElement>(null);
  React.useImperativeHandle(ref, () => buttonRef.current!);

  const close = React.useCallback(() => {
    setOpen(false);
    buttonRef.current?.focus();
  }, []);

  const nights = nightsBetween(checkIn, checkOut);

  return (
    <div className={className}>
      <p id={`${id}-label`} className="mb-1.5 text-[13px] font-semibold text-slate-700 dark:text-slate-300">
        Check-in and check-out
      </p>
      <button
        ref={buttonRef}
        id={id}
        type="button"
        aria-haspopup="dialog"
        aria-labelledby={`${id}-label ${id}`}
        aria-describedby={error ? `${id}-error` : undefined}
        onClick={() => setOpen(true)}
        className={cn(
          "flex h-14 w-full items-center gap-3 rounded-2xl border border-slate-200 bg-white px-3 text-left text-base transition-colors hover:bg-slate-50 focus-visible:border-brand-600 focus-visible:outline-none focus-visible:inset-ring-1 focus-visible:inset-ring-brand-600 md:h-12 md:text-[15px] dark:border-slate-700 dark:bg-slate-900 dark:hover:bg-slate-800 dark:focus-visible:border-brand-400 dark:focus-visible:inset-ring-brand-400",
          error && "border-red-500 dark:border-red-400"
        )}
      >
        <CalendarDays className="h-4 w-4 shrink-0 text-slate-400 dark:text-slate-500" />
        {nights > 0 ? (
          <>
            <span className="min-w-0 flex-1 font-medium text-slate-900 dark:text-slate-100">{formatStay(checkIn, checkOut)}</span>
            <span className="shrink-0 text-sm text-slate-500 dark:text-slate-400">{nightsText(nights)}</span>
          </>
        ) : (
          <span className="text-slate-400 dark:text-slate-500">Choose dates</span>
        )}
      </button>
      <div id={`${id}-error`}>
        <FieldError message={error} />
      </div>

      {/* In a portal, because a card that moves on hover would trap the dialog inside it. */}
      {createPortal(
        <Dialog open={open} onClose={close} className="sm:max-w-2xl">
          <StayCalendar
            checkIn={checkIn}
            checkOut={checkOut}
            onChoose={(from, to) => {
              onChange(from, to);
              close();
            }}
          />
        </Dialog>,
        document.body
      )}
    </div>
  );
}

function StayCalendar({ checkIn, checkOut, onChoose }: { checkIn: string; checkOut: string; onChoose: (checkIn: string, checkOut: string) => void }) {
  const today = todayISO();
  // The new check-in, while the check-out is still to be tapped. Closing the
  // calendar before that keeps the old dates.
  const [newCheckIn, setNewCheckIn] = React.useState("");
  const [month, setMonth] = React.useState(() => monthStartISO(checkIn || today));
  // The one day the Tab key stops on. Arrow keys move it.
  const [cursor, setCursor] = React.useState(checkIn || today);
  const moveFocus = React.useRef(true);
  const gridRef = React.useRef<HTMLDivElement>(null);

  const from = newCheckIn || checkIn;
  const to = newCheckIn ? "" : checkOut;
  const nextMonth = addMonthsISO(month, 1);

  React.useEffect(() => {
    if (!moveFocus.current) return;
    moveFocus.current = false;
    gridRef.current?.querySelector<HTMLButtonElement>(`[data-day="${cursor}"]`)?.focus({ preventScroll: true });
  }, [cursor, month]);

  const choose = (day: string) => {
    setCursor(day);
    if (newCheckIn && day > newCheckIn) onChoose(newCheckIn, day);
    else setNewCheckIn(day);
  };

  const showMonth = (next: string) => {
    setMonth(next);
    setCursor(next === monthStartISO(today) ? today : next);
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    const targets: Record<string, () => string> = {
      ArrowLeft: () => addDaysISO(cursor, -1),
      ArrowRight: () => addDaysISO(cursor, 1),
      ArrowUp: () => addDaysISO(cursor, -7),
      ArrowDown: () => addDaysISO(cursor, 7),
      PageUp: () => addMonthsISO(cursor, -1),
      PageDown: () => addMonthsISO(cursor, 1),
    };
    const day = targets[e.key]?.();
    if (!day) return;
    e.preventDefault();
    moveFocus.current = true;
    setCursor(day);
    setMonth(monthStartISO(day));
  };

  const navButton =
    "flex h-11 w-11 items-center justify-center rounded-full bg-slate-100 text-slate-900 transition-colors hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-100 dark:hover:bg-slate-700";

  return (
    <div>
      {/* Beside the dialog's close button */}
      <div className="-mt-16 mb-5 pr-14" aria-live="polite">
        <h2 className="text-[22px] font-bold leading-tight tracking-[-0.02em] text-slate-900 dark:text-slate-100">
          {newCheckIn ? "Tap the check-out day" : "Tap the check-in day"}
        </h2>
        <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
          {newCheckIn
            ? `Check-in: ${formatCalendarDay(newCheckIn, { weekday: "short", day: "numeric", month: "short", year: "numeric" })}`
            : from && to
              ? `Now: ${formatStay(from, to)}`
              : "Then tap the check-out day."}
        </p>
      </div>

      <div ref={gridRef} onKeyDown={onKeyDown} className="relative grid gap-8 sm:grid-cols-2">
        <button type="button" onClick={() => showMonth(addMonthsISO(month, -1))} aria-label="Previous month" className={cn(navButton, "absolute left-0 top-0")}>
          <ChevronLeft className="h-5 w-5" />
        </button>
        <button type="button" onClick={() => showMonth(nextMonth)} aria-label="Next month" className={cn(navButton, "absolute right-0 top-0")}>
          <ChevronRight className="h-5 w-5" />
        </button>
        {[month, nextMonth].map((start, i) => (
          // Phones show one month at a time.
          <div key={start} className={cn(i === 1 && "hidden sm:block")}>
            <p className="flex h-11 items-center justify-center text-base font-bold text-slate-900 dark:text-slate-100">
              {formatCalendarDay(start, { month: "long", year: "numeric" })}
            </p>
            <div className="mt-3 grid grid-cols-7 gap-y-1 text-center">
              {WEEKDAYS.map((name) => (
                <span key={name} aria-hidden className="pb-1 text-xs font-semibold text-slate-500 dark:text-slate-400">
                  {name.slice(0, 2)}
                </span>
              ))}
              {/* Empty places before the 1st */}
              {Array.from({ length: daysBetweenISO(weekStartISO(start), start) }, (_, n) => (
                <span key={`empty-${n}`} />
              ))}
              {Array.from({ length: daysBetweenISO(start, addMonthsISO(start, 1)) }, (_, n) => {
                const day = addDaysISO(start, n);
                const isFrom = day === from;
                const isTo = !!to && day === to;
                const inStay = !!to && day > from && day < to;
                return (
                  <div
                    key={day}
                    className={cn(
                      "flex justify-center",
                      // One band joins the two chosen days.
                      inStay && "bg-brand-50",
                      isFrom && to && "bg-linear-to-r from-transparent from-50% to-brand-50 to-50%",
                      isTo && "bg-linear-to-l from-transparent from-50% to-brand-50 to-50%"
                    )}
                  >
                    <button
                      type="button"
                      data-day={day}
                      tabIndex={day === cursor ? 0 : -1}
                      aria-label={[
                        formatCalendarDay(day, { weekday: "long", day: "numeric", month: "long", year: "numeric" }),
                        isFrom && "check-in",
                        isTo && "check-out",
                      ]
                        .filter(Boolean)
                        .join(", ")}
                      aria-pressed={isFrom || isTo}
                      aria-current={day === today ? "date" : undefined}
                      onClick={() => choose(day)}
                      className={cn(
                        "flex aspect-square w-full max-w-11 items-center justify-center rounded-full text-[15px] font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-600 dark:focus-visible:ring-brand-400",
                        isFrom || isTo
                          ? "bg-brand-500 font-bold text-white"
                          : "text-slate-900 hover:bg-slate-100 dark:text-slate-100 dark:hover:bg-slate-800",
                        // Past days can still be chosen, to add a booking afterwards.
                        day < today && !isFrom && !isTo && "text-slate-400 dark:text-slate-500",
                        day === today && !isFrom && !isTo && "inset-ring-1 inset-ring-slate-400"
                      )}
                    >
                      {Number(day.slice(8))}
                    </button>
                  </div>
                );
              })}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
