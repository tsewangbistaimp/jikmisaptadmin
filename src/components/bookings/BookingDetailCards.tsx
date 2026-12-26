import * as React from "react";
import { Link } from "react-router-dom";
import { MessageCircle, Moon, Phone, Sun } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { DetailCard, DetailLine, DetailTile, RoundButton } from "@/components/ui/detail";
import { useTheme } from "@/hooks/useTheme";
import { bookingStatusTone } from "@/lib/badge-tones";
import { BOOKING_SOURCE_LABELS, BOOKING_STATUS_LABELS } from "@/lib/constants";
import { formatExact, nightsText, cn } from "@/lib/utils";
import { bookingBalance, isCalledOff, paymentBadge } from "@/lib/money";
import { formatCalendarDay } from "@/lib/nepal-time";
import { toWhatsAppNumber } from "@/components/bookings/PaymentReminderDialog";
import type { BookingWithRelations } from "@/lib/database.types";

// The cards at the top of a booking, shared by Bookings and Online Bookings.

export function ThemeButton() {
  const { theme, toggleTheme } = useTheme();
  return <RoundButton label={theme === "dark" ? "Switch to light mode" : "Switch to dark mode"} icon={theme === "dark" ? Sun : Moon} onClick={toggleTheme} />;
}

export function StayCard({ booking: b, children }: { booking: BookingWithRelations; children?: React.ReactNode }) {
  return (
    <DetailCard
      title={`Room ${b.room?.room_number ?? "—"}`}
      trailing={<Badge tone={bookingStatusTone(b.booking_status)}>{BOOKING_STATUS_LABELS[b.booking_status] ?? b.booking_status}</Badge>}
    >
      {b.room?.room_type && <p className="-mt-3 text-sm text-slate-500 dark:text-slate-400">{b.room.room_type}</p>}
      <div className="flex items-center gap-2.5 max-[359px]:gap-1">
        <BigDay label="Check-in" day={b.check_in} />
        <DashedLine />
        <span className="whitespace-nowrap rounded-full bg-slate-100 px-3 py-1.5 text-sm font-semibold text-brand-600 max-[359px]:px-2 max-[359px]:text-[13px] dark:bg-slate-800 dark:text-brand-400">{nightsText(b.nights)}</span>
        <DashedLine />
        <BigDay label="Check-out" day={b.check_out} end />
      </div>
      <div className="grid grid-cols-2 gap-2.5">
        <DetailTile label="Guests" value={b.guest_count} />
        <DetailTile label="Booked by" value={BOOKING_SOURCE_LABELS[b.booking_source] ?? b.booking_source} />
      </div>
      {children}
    </DetailCard>
  );
}

function BigDay({ label, day, end }: { label: string; day: string; end?: boolean }) {
  return (
    <div className={cn("shrink-0 whitespace-nowrap", end && "text-right")}>
      <p className="text-[13px] text-slate-500 dark:text-slate-400">{label}</p>
      <p className="text-2xl font-extrabold leading-tight tracking-[-0.03em] text-slate-900 max-[359px]:text-xl dark:text-slate-100">
        {formatCalendarDay(day, { day: "2-digit", month: "short" })}
      </p>
      <p className="text-[13px] text-slate-500 dark:text-slate-400">
        {formatCalendarDay(day, { weekday: "short" })}, {day.slice(0, 4)}
      </p>
    </div>
  );
}

function DashedLine() {
  return <span aria-hidden className="min-w-1 flex-1 border-t-2 border-dashed border-slate-200 dark:border-slate-800" />;
}

export function BookingGuestCard({ booking: b, children }: { booking: BookingWithRelations; children?: React.ReactNode }) {
  const name = b.guest?.full_name?.trim() || "Guest";
  const phone = b.guest?.phone?.trim();
  const whatsApp = phone ? toWhatsAppNumber(phone) : "";
  const soft = cn(buttonVariants({ variant: "ghost" }), "bg-slate-100 px-3 max-[359px]:px-2 max-[359px]:text-sm [&>svg]:shrink-0 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700");
  return (
    <DetailCard>
      <div className="flex items-center gap-3.5">
        <span className="flex h-14 w-14 shrink-0 items-center justify-center rounded-full bg-brand-500 text-xl font-bold text-white dark:bg-brand-400 dark:text-navy-900">
          {Array.from(name)[0].toUpperCase()}
        </span>
        <div className="min-w-0">
          <p className="break-words text-lg font-bold leading-tight tracking-[-0.02em] text-slate-900 dark:text-slate-100">{name}</p>
          <p className="text-sm text-slate-500 dark:text-slate-400">Guest</p>
        </div>
      </div>
      {phone && (
        <div className={cn("grid gap-2.5", whatsApp && "grid-cols-2")}>
          <a href={`tel:${phone.replace(/[^\d+]/g, "")}`} className={soft}>
            <Phone className="h-5 w-5" /> Call
          </a>
          {whatsApp && (
            <a href={`https://wa.me/${whatsApp}`} target="_blank" rel="noreferrer" className={soft}>
              <MessageCircle className="h-5 w-5" /> WhatsApp
            </a>
          )}
        </div>
      )}
      <div className="space-y-3">
        <DetailLine label="Phone" value={phone} />
        <DetailLine label="Nationality" value={b.guest?.nationality} />
        <DetailLine label="Passport or ID" value={b.guest?.passport_number} />
      </div>
      {children}
      {b.guest_id && (
        <Link to={`/guests?highlight=${b.guest_id}`} className={cn(buttonVariants({ variant: "outline" }), "w-full")}>
          Open guest profile
        </Link>
      )}
    </DetailCard>
  );
}

export function MoneyCard({ booking: b, children }: { booking: BookingWithRelations; children?: React.ReactNode }) {
  const payment = paymentBadge(b);
  return (
    <DetailCard>
      <div className="flex flex-wrap items-center justify-between gap-x-3">
        <div>
          <h3 className="text-[19px] font-bold leading-tight tracking-[-0.02em] text-slate-900 dark:text-slate-100">Money</h3>
          <p className="text-sm text-slate-500 dark:text-slate-400">Total</p>
        </div>
        <p className="text-[26px] font-extrabold tracking-[-0.03em] text-slate-900 dark:text-slate-100">{formatExact(b.total_amount)}</p>
      </div>
      <Badge tone={payment.tone}>{payment.label}</Badge>
      <div className="space-y-3">
        <DetailLine label={isCalledOff(b) ? "Amount kept" : "Paid"} value={formatExact(b.advance_paid)} />
        <DetailLine label="Balance" value={formatExact(bookingBalance(b))} strong />
      </div>
      {children}
    </DetailCard>
  );
}
