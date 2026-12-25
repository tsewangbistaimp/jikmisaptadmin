import { expect, it } from "vitest";
import { buildStaffNotifications, type NotificationBooking } from "@/lib/staff-notifications";

const today = "2027-01-10";
const row = (id: string, booking_status: string, check_in: string, check_out: string, balance = 0): NotificationBooking => ({
  id,
  booking_number: `TEST-${id}`,
  booking_status,
  check_in,
  check_out,
  total_amount: 10_000,
  remaining_balance: balance,
  guest: { full_name: "Test Guest" },
  room: { room_number: "T1", room_type: "Single" },
});

it("lists what staff must do first, and links to the booking", () => {
  const items = buildStaffNotifications(
    [
      row("a", "pending_approval", "2027-01-20", "2027-01-22", 10_000),
      row("b", "payment_under_review", "2027-01-20", "2027-01-22", 10_000),
      row("c", "checked_in", "2027-01-08", "2027-01-12", 4_000),
      row("d", "confirmed", "2027-01-05", "2027-01-08", 4_000),
      row("e", "confirmed", "2027-01-10", "2027-01-30", 5_000),
      row("f", "checked_out", "2027-01-08", "2027-01-10", 3_000),
      row("g", "cancelled", "2027-01-10", "2027-01-12", 4_000),
    ],
    today
  );
  expect(items.map((n) => [n.section, n.id])).toEqual([
    ["attention", "online_booking-a"],
    ["attention", "payment_review-b"],
    ["attention", "payment_due-c"],
    ["attention", "checkout_overdue-d"],
    ["today", "checkin-e"],
    ["today", "checkout-f"],
  ]);
  expect(items[0].href).toBe("/online-bookings?highlight=a");
  expect(items[2].href).toBe("/bookings?highlight=c");
});
