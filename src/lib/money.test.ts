import { describe, expect, it } from "vitest";
import {
  advanceAmount,
  amountToCollect,
  bookingBalance,
  bookingRevenue,
  countsForRevenue,
  netIncome,
  netTransactionAmount,
  paymentBadge,
  readAmount,
  unpaidAfterCheckout,
} from "@/lib/money";
import { invoiceContent } from "@/lib/invoice";
import { formatCurrency, formatExact } from "@/lib/utils";

/** A made-up booking row, with remaining_balance worked out like the database does. */
function booking(booking_status: string, total_amount: number, advance_paid: number) {
  const payment_status = advance_paid <= 0 ? "unpaid" : advance_paid >= total_amount ? "paid" : "partial";
  return { booking_status, total_amount, advance_paid, remaining_balance: total_amount - advance_paid, payment_status };
}

// cancel_booking() lowers the total to the amount paid. record_refund() then
// lowers only advance_paid, which leaves a false remaining_balance.
const cancelled = booking("cancelled", 10_000, 10_000);
const cancelledThenRefund4000 = { ...booking("cancelled", 10_000, 6_000) };
const cancelledThenRefundAll = { ...booking("cancelled", 10_000, 0) };

describe("the 50% advance", () => {
  it.each([
    [3 * 3_500, 5_250],
    [40_833.45, 20_416.73], // 35 nights × 1,166.67. Plain total * 0.5 gives 20,416.72.
    [45 * 1_500, 33_750],
  ])("of %d is %d", (total, advance) => {
    expect(advanceAmount(total)).toBe(advance);
  });

  it("shows the paisa only when there are any", () => {
    expect(formatExact(20_416.73)).toMatch(/20,416\.73$/);
    expect(formatExact(5_250)).toMatch(/5,250$/);
    expect(formatCurrency(20_416.73)).toMatch(/20,417$/);
  });
});

describe("the balance", () => {
  it("goes up again after a refund on an active booking", () => {
    const b = booking("confirmed", 20_000, 6_000);
    expect(bookingBalance(b)).toBe(14_000);
    expect(amountToCollect(b)).toBe(14_000);
  });

  it.each([
    ["cancelled with 10,000 kept", cancelled, 10_000],
    ["then 4,000 refunded", cancelledThenRefund4000, 6_000],
    ["then everything refunded", cancelledThenRefundAll, 0],
  ])("is 0 for a booking %s", (_, b, kept) => {
    expect(b.advance_paid).toBe(kept);
    expect(bookingBalance(b)).toBe(0);
    expect(amountToCollect(b)).toBe(0);
    expect(bookingRevenue(b)).toBe(kept);
    expect(paymentBadge(b).label).toBe(kept > 0 ? "Payment kept" : "Nothing owed");
  });

  it.each(["rejected", "expired"])("is 0 for a %s request", (status) => {
    const b = booking(status, 20_000, 0);
    expect(bookingBalance(b)).toBe(0);
    expect(countsForRevenue(b)).toBe(false);
  });

  it("is collected only from confirmed and checked-in bookings", () => {
    const collect = (status: string) => amountToCollect(booking(status, 20_000, 5_000));
    expect(["confirmed", "checked_in"].map(collect)).toEqual([15_000, 15_000]);
    expect(["pending_approval", "payment_under_review", "checked_out", "cancelled", "rejected", "expired"].map(collect)).toEqual([0, 0, 0, 0, 0, 0]);
  });

  it("of a guest who left is shown on its own", () => {
    expect(unpaidAfterCheckout(booking("checked_out", 20_000, 5_000))).toBe(15_000);
    expect(unpaidAfterCheckout(booking("confirmed", 20_000, 5_000))).toBe(0);
  });
});

describe("income", () => {
  it("is payments minus refunds", () => {
    const month = [
      { amount: 30_000, transaction_type: "payment" },
      { amount: 20_000, transaction_type: "payment" },
      { amount: 4_000, transaction_type: "refund" },
    ];
    expect(netIncome(month)).toBe(46_000);
    expect(netTransactionAmount(month[2])).toBe(-4_000);
  });
});

describe("the invoice", () => {
  const lines = (b: ReturnType<typeof booking>, refunded: number) => {
    const content = invoiceContent({ ...b, nights: 4, discount: 0, tax: 0 } as Parameters<typeof invoiceContent>[0], [], refunded);
    return { ...Object.fromEntries(content.lines.map((l) => [l.label, l.amount])), balance: content.balance, status: content.status.label, charged: content.charges[0].amount };
  };

  it("does not take a refund off twice", () => {
    expect(lines(booking("confirmed", 20_000, 6_000), 4_000)).toEqual({
      "Total amount": 20_000,
      "Payments received": 10_000,
      Refunded: 4_000,
      "Net paid": 6_000,
      balance: 14_000,
      status: "Partially paid",
      charged: 20_000,
    });
  });

  it("shows the amount kept for a cancelled booking", () => {
    expect(lines(cancelledThenRefund4000, 4_000)).toEqual({
      "Payments received": 10_000,
      Refunded: 4_000,
      "Amount kept": 6_000,
      balance: 0,
      status: "Cancelled",
      charged: 6_000,
    });
  });
});

describe("an amount typed by staff", () => {
  it.each([
    ["", "Enter an amount"],
    ["0", "greater than zero"],
    ["-5", "valid amount"],
    ["10.555", "valid amount"],
    ["1e3", "valid amount"],
    ["6000.01", "too much"],
  ])("%j is refused", (text, message) => {
    expect(readAmount(text, 6_000, "too much").error).toContain(message);
  });

  it("may be everything, and 0 only at check-out", () => {
    expect(readAmount("20416.73", 20_416.73, "too much").amount).toBe(20_416.73);
    expect(readAmount("0", 6_000, "too much", { allowZero: true }).amount).toBe(0);
  });
});
