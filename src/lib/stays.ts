// Which rooms are taken on a day, and which guests can be checked in. One
// place, so the Dashboard, the Rooms page and the Reports always agree.
//
// Days are Nepal days ("YYYY-MM-DD"). The night of check-out is not part of
// the stay, so a room is free again on the check-out day.
import type { RoomStatus } from "@/lib/database.types";
import { isLive } from "@/lib/money";

interface StayDates {
  check_in: string;
  check_out: string;
}
type Stay = StayDates & { booking_status: string };

function coversDay(b: StayDates, day: string) {
  return b.check_in <= day && b.check_out > day;
}

/** Rooms with a confirmed or checked-in booking on this day. */
export function occupiedRoomIds(bookings: (Stay & { room_id: string })[], day: string): Set<string> {
  return new Set(bookings.filter((b) => isLive(b) && coversDay(b, day)).map((b) => b.room_id));
}

/** The status to show for a room. A booking for today wins over the saved status. */
export function roomStatusToday(savedStatus: RoomStatus, occupied: boolean): RoomStatus {
  if (occupied) return "occupied";
  // "occupied" is never saved any more. An old row that still has it is free.
  return savedStatus === "occupied" ? "available" : savedStatus;
}

/** Days when a room is free. A guest can arrive on `from` and must leave by `to`. No `to` means no booking after it. */
export interface FreePeriod {
  from: string;
  to: string | null;
}

/**
 * Every period from `today` on when the room is free, in order. Stays that
 * follow each other without a free night count as one. The last period has no
 * end. `stays` must hold confirmed and checked-in bookings only.
 */
export function freePeriods(stays: StayDates[], today: string): FreePeriod[] {
  const periods: FreePeriod[] = [];
  let day = today;
  for (const stay of [...stays].sort((a, b) => a.check_in.localeCompare(b.check_in))) {
    if (stay.check_out <= day) continue;
    if (stay.check_in > day) periods.push({ from: day, to: stay.check_in });
    day = stay.check_out;
  }
  return [...periods, { from: day, to: null }];
}

/** A confirmed guest can be checked in from the arrival day until the day before check-out. */
export function canCheckIn(b: Stay, today: string) {
  return b.booking_status === "confirmed" && coversDay(b, today);
}

/** Guests who leave today and are not checked out yet, also when nobody pressed Check in. */
export function leavesToday(b: Stay, today: string) {
  return isLive(b) && b.check_out === today;
}
