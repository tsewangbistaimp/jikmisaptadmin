// What an invoice says. The screen and the PDF both draw this, so they can
// never disagree.
import { formatExact } from "@/lib/utils";
import { bookingBalance, invoiceMoney, isCalledOff, paymentBadge } from "@/lib/money";
import { BOOKING_STATUS_LABELS } from "@/lib/constants";
import type { Booking, BookingService } from "@/lib/database.types";

type InvoiceBooking = Pick<
  Booking,
  "booking_status" | "payment_status" | "nights" | "total_amount" | "advance_paid" | "remaining_balance" | "discount" | "tax"
>;

interface InvoiceLine {
  label: string;
  amount: number;
  minus?: boolean;
  refund?: boolean;
}

export function invoiceContent(b: InvoiceBooking, addOns: Pick<BookingService, "name" | "quantity" | "unit_price">[], refundTotal: number) {
  const money = invoiceMoney(b, refundTotal);
  const calledOff = isCalledOff(b);
  const paidLines: InvoiceLine[] = [
    { label: "Payments received", amount: money.received },
    ...(money.refunded > 0 ? [{ label: "Refunded", amount: money.refunded, minus: true, refund: true }] : []),
    { label: money.netLabel, amount: money.netPaid },
  ];

  // The stay did not happen as booked, so nights and extras are not charged.
  if (calledOff) {
    const status = BOOKING_STATUS_LABELS[b.booking_status] ?? b.booking_status;
    return {
      status: { label: status, tone: "slate" as const },
      charges: [{ description: `Booking ${status.toLowerCase()}, amount kept`, quantity: 1, amount: money.netPaid }],
      lines: paidLines,
      balance: 0,
    };
  }

  const extras = addOns.reduce((sum, a) => sum + a.unit_price * a.quantity, 0);
  const room = Math.max(b.total_amount - extras, 0);
  const perNight = b.nights > 0 ? room / b.nights : room;
  const badge = paymentBadge(b);
  return {
    status: bookingBalance(b) <= 0 ? { label: "Paid in full", tone: "green" as const } : { label: badge.label === "Partial" ? "Partially paid" : "Unpaid", tone: badge.tone },
    charges: [
      { description: `Room charge (${formatExact(perNight)}/night)`, quantity: b.nights, amount: room },
      ...addOns.map((a) => ({ description: a.name, quantity: a.quantity, amount: a.unit_price * a.quantity })),
    ],
    lines: [
      ...(b.discount > 0 ? [{ label: "Discount", amount: b.discount, minus: true }] : []),
      ...(b.tax > 0 ? [{ label: "Tax", amount: b.tax }] : []),
      { label: "Total amount", amount: b.total_amount },
      ...paidLines,
    ] as InvoiceLine[],
    balance: money.balance,
  };
}
