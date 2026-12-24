// The staff notification list, worked out from the bookings as they are now.
//
// There is no saved history: the database has no staff_notifications table.
// "Read" marks are kept in this browser only, as notification ids (no guest
// details).
import { formatDate, formatExact } from "@/lib/utils";
import { amountToCollect, isLive } from "@/lib/money";
import { addDaysISO } from "@/lib/nepal-time";

/** How many days before check-out an unpaid balance is shown. */
export const PAYMENT_DUE_LOOKAHEAD_DAYS = 4;

export type StaffNotificationType =
  | "online_booking"
  | "payment_review"
  | "payment_due"
  | "checkout_overdue"
  | "checkin"
  | "checkout";

export interface StaffNotification {
  id: string;
  type: StaffNotificationType;
  /** "attention" = staff must do something. "today" = good to know. */
  section: "attention" | "today";
  title: string;
  subtitle: string;
  /** Opens this booking. */
  href: string;
}

export interface NotificationBooking {
  id: string;
  booking_number: string;
  check_in: string;
  check_out: string;
  booking_status: string;
  total_amount: number;
  remaining_balance: number;
  guest: { full_name: string } | null;
  room: { room_number: string; room_type: string } | null;
}

export function buildStaffNotifications(bookings: NotificationBooking[], today: string): StaffNotification[] {
  const horizon = addDaysISO(today, PAYMENT_DUE_LOOKAHEAD_DAYS);
  const guest = (b: NotificationBooking) => b.guest?.full_name ?? "Guest";
  const where = (b: NotificationBooking) => `${b.booking_number} · Room ${b.room?.room_number ?? "—"}`;
  const open = (b: NotificationBooking) => `/bookings?highlight=${b.id}`;
  const review = (b: NotificationBooking) => `/online-bookings?highlight=${b.id}`;

  const list = (
    type: StaffNotificationType,
    section: StaffNotification["section"],
    applies: (b: NotificationBooking) => boolean,
    text: (b: NotificationBooking) => Pick<StaffNotification, "title" | "subtitle" | "href">
  ) => bookings.filter(applies).map((b) => ({ id: `${type}-${b.id}`, type, section, ...text(b) }));

  return [
    ...list("online_booking", "attention", (b) => b.booking_status === "pending_approval", (b) => ({
      title: `${guest(b)} requested ${b.room?.room_type ?? "a room"}`,
      subtitle: `${b.booking_number} · ${formatDate(b.check_in)} → ${formatDate(b.check_out)} · ${formatExact(b.total_amount)}`,
      href: review(b),
    })),
    ...list("payment_review", "attention", (b) => b.booking_status === "payment_under_review", (b) => ({
      title: `Check the advance payment of ${guest(b)}`,
      subtitle: `${b.booking_number} · ${formatDate(b.check_in)} → ${formatDate(b.check_out)}`,
      href: review(b),
    })),
    ...list("payment_due", "attention", (b) => amountToCollect(b) > 0 && b.check_out >= today && b.check_out <= horizon, (b) => ({
      title: `${formatExact(amountToCollect(b))} due · ${guest(b)}`,
      subtitle: `${b.booking_number} · Check-out ${formatDate(b.check_out)}`,
      href: open(b),
    })),
    ...list("checkout_overdue", "attention", (b) => isLive(b) && b.check_out < today, (b) => ({
      title: `${guest(b)} is not checked out yet`,
      subtitle: `${where(b)} · Check-out was ${formatDate(b.check_out)}`,
      href: open(b),
    })),
    ...list("checkin", "today", (b) => isLive(b) && b.check_in === today, (b) => ({
      title: `${guest(b)} checks in today`,
      subtitle: where(b),
      href: open(b),
    })),
    ...list("checkout", "today", (b) => (isLive(b) || b.booking_status === "checked_out") && b.check_out === today, (b) => ({
      title: b.booking_status === "checked_out" ? `${guest(b)} has checked out` : `${guest(b)} checks out today`,
      subtitle: where(b),
      href: open(b),
    })),
  ];
}

const storageKey = (staffId: string) => `staff-notifications-read:${staffId}`;

/** Ids this staff member has read in this browser. Storage may be blocked or damaged: then nothing is read. */
export function loadReadIds(staffId: string): Set<string> {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(storageKey(staffId)) ?? "[]");
    return new Set(Array.isArray(saved) ? saved.filter((id): id is string => typeof id === "string") : []);
  } catch {
    return new Set();
  }
}

export function saveReadIds(staffId: string, ids: Set<string>) {
  try {
    localStorage.setItem(storageKey(staffId), JSON.stringify([...ids]));
  } catch {
    // The marks then last until the page is closed.
  }
}
