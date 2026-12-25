// The money rules, in one place, so every page, export and invoice agrees.
//
//   Balance   = total − paid, but always 0 for a called-off booking
//   To collect = the balance of confirmed and checked-in bookings only
//   Income    = payments − refunds
//
// The database keeps remaining_balance = total_amount − advance_paid for every
// row. After "cancel, then refund" that number goes above 0, but the guest owes
// nothing. So never show or add up remaining_balance directly: use
// bookingBalance().
import type { PaymentStatus } from "@/lib/database.types";

/** Bookings that will not happen. They never owe anything. */
export const CALLED_OFF_STATUSES = ["cancelled", "rejected", "expired"] as const;

/** Bookings that hold a room now: the only ones with money still to collect. */
export const LIVE_STATUSES = ["confirmed", "checked_in"] as const;

/** A website request that staff have not confirmed yet. It is rejected, not cancelled. */
export const REQUEST_STATUSES = ["pending_approval", "payment_under_review"] as const;

type WithStatus = { booking_status: string };
type WithBalance = WithStatus & { remaining_balance: number };

export function isCalledOff(b: WithStatus) {
  return (CALLED_OFF_STATUSES as readonly string[]).includes(b.booking_status);
}

/** Confirmed or checked in. */
export function isLive(b: WithStatus) {
  return (LIVE_STATUSES as readonly string[]).includes(b.booking_status);
}

export function isRequest(b: WithStatus) {
  return (REQUEST_STATUSES as readonly string[]).includes(b.booking_status);
}

/** Live now, or a stay that has finished. Requests and called-off bookings are not stays. */
export function isStay(b: WithStatus) {
  return isLive(b) || b.booking_status === "checked_out";
}

/** What the guest still owes on this booking. */
export function bookingBalance(b: WithBalance) {
  if (isCalledOff(b)) return 0;
  return Math.max(Number(b.remaining_balance), 0);
}

/** Money to collect from guests who are staying or will stay. */
export function amountToCollect(b: WithBalance) {
  return isLive(b) ? bookingBalance(b) : 0;
}

/** Money a guest did not pay before leaving. */
export function unpaidAfterCheckout(b: WithBalance) {
  return b.booking_status === "checked_out" ? bookingBalance(b) : 0;
}

/**
 * What a booking is worth in the room reports. A stay counts its total. A
 * called-off booking counts only the money still kept (advance_paid is the
 * amount after refunds). An unconfirmed request is worth nothing yet.
 */
export function bookingRevenue(b: WithStatus & { total_amount: number; advance_paid: number }) {
  if (isStay(b)) return Number(b.total_amount);
  if (isCalledOff(b)) return Number(b.advance_paid);
  return 0;
}

/** Is this booking part of the room reports? Called-off bookings are, while some money is kept. */
export function countsForRevenue(b: WithStatus & { total_amount: number; advance_paid: number }) {
  return isStay(b) || (isCalledOff(b) && Number(b.advance_paid) > 0);
}

/** The payment badge. A called-off booking is never "unpaid" or "partial". */
export function paymentBadge(b: WithStatus & { payment_status: string; advance_paid: number }): {
  label: string;
  tone: "green" | "amber" | "red" | "slate";
} {
  if (isCalledOff(b)) return { label: Number(b.advance_paid) > 0 ? "Payment kept" : "Nothing owed", tone: "slate" };
  const status = b.payment_status as PaymentStatus;
  if (status === "paid") return { label: "Paid", tone: "green" };
  if (status === "partial") return { label: "Partial", tone: "amber" };
  return { label: "Unpaid", tone: "red" };
}

/** A payment counts as plus, a refund as minus. */
export function netTransactionAmount(t: { amount: number; transaction_type: string }) {
  return t.transaction_type === "refund" ? -Math.abs(Number(t.amount)) : Number(t.amount);
}

/** Rupees to whole paisa, so sums never drift by a fraction. */
export function toPaisa(amount: number) {
  return Math.round(Number(amount) * 100);
}

/** Payments minus refunds. */
export function netIncome(transactions: { amount: number; transaction_type: string }[]) {
  return transactions.reduce((sum, t) => sum + toPaisa(netTransactionAmount(t)), 0) / 100;
}

/** The 50% advance, worked out in whole paisa like the server does. */
export function advanceAmount(total: number) {
  return Math.round(toPaisa(total) / 2) / 100;
}

/** The money lines of an invoice. advance_paid is already the amount after refunds. */
export function invoiceMoney(
  b: WithBalance & { advance_paid: number },
  refundTotal: number
): { received: number; refunded: number; netPaid: number; balance: number; netLabel: string } {
  const netPaid = Number(b.advance_paid);
  return {
    received: (toPaisa(netPaid) + toPaisa(refundTotal)) / 100,
    refunded: Number(refundTotal),
    netPaid,
    balance: bookingBalance(b),
    netLabel: isCalledOff(b) ? "Amount kept" : "Net paid",
  };
}

/**
 * Reads an amount typed by staff. Returns the number, or a message that says
 * what is wrong. `max` is the balance (payment) or the amount paid (refund).
 */
export function readAmount(
  text: string,
  max: number,
  tooMuch: string,
  { allowZero = false } = {}
): { amount: number; error: null } | { amount: null; error: string } {
  const value = text.trim();
  if (!/^\d+(\.\d{1,2})?$/.test(value)) {
    return { amount: null, error: value ? "Enter a valid amount, with at most 2 decimals" : "Enter an amount" };
  }
  const amount = Number(value);
  if (amount <= 0 && !allowZero) return { amount: null, error: "Enter an amount greater than zero" };
  if (toPaisa(amount) > toPaisa(max)) return { amount: null, error: tooMuch };
  return { amount, error: null };
}
