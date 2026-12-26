import * as React from "react";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { cn, formatDate, formatExact } from "@/lib/utils";
import { bookingBalance, isCalledOff, paymentBadge } from "@/lib/money";
import { bookingStatusTone } from "@/lib/badge-tones";
import { BOOKING_STATUS_LABELS } from "@/lib/constants";
import type { BookingWithRelations } from "@/lib/database.types";

/** One booking, in the same layout as the mobile app. Tap it to see the details; the buttons go below. */
export function BookingCard({
  booking: b,
  onOpen,
  select,
  children,
}: {
  booking: BookingWithRelations;
  onOpen: () => void;
  /** Shown while staff choose several bookings. */
  select?: { checked: boolean; onChange: () => void };
  children: React.ReactNode;
}) {
  const name = b.guest?.full_name?.trim() || "Guest";
  const payment = paymentBadge(b);
  const kept = isCalledOff(b) ? Number(b.advance_paid) : 0;
  const sameYear = b.check_in.slice(0, 4) === b.check_out.slice(0, 4);

  return (
    <Card className={cn("flex min-w-0 flex-col gap-4 p-4", select?.checked && "border-brand-500 dark:border-brand-400")}>
      <div className="flex min-w-0 flex-1 gap-3">
        {select && (
          <input
            type="checkbox"
            checked={select.checked}
            onChange={select.onChange}
            aria-label={`Select booking ${b.booking_number}`}
            className="mt-4 h-5 w-5 shrink-0 rounded"
          />
        )}
        <button
          type="button"
          onClick={onOpen}
          aria-label={`Open booking ${b.booking_number}, ${name}`}
          className="flex min-w-0 flex-1 flex-col gap-4 rounded-2xl text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-600 dark:focus-visible:ring-brand-400"
        >
          <span className="flex w-full items-center gap-3">
            <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-slate-100 text-lg max-[359px]:hidden font-bold text-slate-900 dark:bg-slate-800 dark:text-slate-100">
              {Array.from(name)[0].toUpperCase()}
            </span>
            <span className="min-w-0 flex-1">
              <span className="line-clamp-2 break-words text-base font-bold leading-snug tracking-[-0.01em] text-slate-900 dark:text-slate-100">{name}</span>
              <span className="block text-[13px] text-slate-500 dark:text-slate-400">
                <span className="whitespace-nowrap">{b.booking_number}</span> · <span className="whitespace-nowrap">Room {b.room?.room_number ?? "—"}</span>
              </span>
              {b.guest?.phone && <span className="block truncate text-[13px] text-slate-500 dark:text-slate-400">{b.guest.phone}</span>}
            </span>
            <span className="flex shrink-0 flex-col items-end gap-1">
              <Badge tone={bookingStatusTone(b.booking_status)}>{BOOKING_STATUS_LABELS[b.booking_status] ?? b.booking_status}</Badge>
              <Badge tone={payment.tone}>{payment.label}</Badge>
            </span>
          </span>

          <span className="flex w-full items-center gap-2.5 whitespace-nowrap text-sm max-[359px]:gap-1.5 max-[359px]:text-xs font-semibold text-slate-900 dark:text-slate-100">
            {formatDate(b.check_in)}
            <DashedLine />
            <span className="rounded-full bg-slate-100 px-3 py-1.5 text-[13px] max-[359px]:px-2 text-slate-600 dark:bg-slate-800 dark:text-slate-400">
              {b.nights} {b.nights === 1 ? "night" : "nights"}
            </span>
            <DashedLine />
            {sameYear ? formatDate(b.check_out).slice(0, 6) : formatDate(b.check_out)}
          </span>

          <span className="flex w-full flex-wrap items-center justify-between gap-x-3 gap-y-0.5 rounded-[1.25rem] bg-slate-50 px-4 py-2.5 text-sm text-slate-500 dark:bg-slate-800 dark:text-slate-400">
            <Money label="Total" amount={b.total_amount} />
            {kept > 0 ? <Money label="Kept" amount={kept} /> : <Money label="Balance" amount={bookingBalance(b)} />}
          </span>
        </button>
      </div>

      <div className="flex items-center gap-2">{children}</div>
    </Card>
  );
}

function DashedLine() {
  return <span aria-hidden className="min-w-1 flex-1 border-t-2 border-dashed border-slate-200 dark:border-slate-800" />;
}

function Money({ label, amount }: { label: string; amount: number }) {
  return (
    <span>
      {label} <span className="font-bold text-slate-900 dark:text-slate-100">{formatExact(amount)}</span>
    </span>
  );
}

/** The cards of a list: one column on a phone, two or three on a computer. */
export function BookingCardGrid({ children }: { children: React.ReactNode }) {
  return <div className="grid grid-cols-1 gap-3 lg:grid-cols-2 lg:gap-4 2xl:grid-cols-3">{children}</div>;
}
