// Shared invoice helpers for the WhatsApp Edge Functions (added in a later
// step). Nothing in this file runs by itself, and it reads nothing from the
// database: the caller loads the saved rows and passes them in.
//
//   computeInvoiceTotals()      the money, worked out ONLY from saved payments
//   bookingConfirmationValues() values for the booking_confirmation template
//   paymentUpdateValues()       values for the payment_update template
//   buildInvoicePdf()           the one-page PDF, same look as the admin
//                               panel's src/lib/export-invoice-pdf.ts
//
// Money is handled in whole paisa (integers), never as floating-point rupees,
// so totals can't drift by a fraction.
//
// Dates: check_in / check_out are plain dates (YYYY-MM-DD) in the database,
// so they are formatted as-is, without any time zone shift. Nights are
// counted day by day: 15 Dec 2026 -> 15 Jan 2027 = 31 nights (owner's
// choice: count days, not months). The invoice date uses Nepal time.

import { jsPDF } from "npm:jspdf@4.2.1";
import { autoTable } from "npm:jspdf-autotable@5.0.8";
import type { BookingConfirmationValues, PaymentUpdateValues } from "./whatsapp.ts";

// ---------------------------------------------------------------------------
// Property details (same values as the guest emails in notify-new-booking)
// ---------------------------------------------------------------------------

export const PROPERTY = {
  name: "Jikmis Apartment",
  checkInTime: "2:00 PM",
  checkOutTime: "12:00 PM",
  timeZone: "Asia/Kathmandu",
  contactLines: [
    "Boudha, Kathmandu, Nepal (3-5 minute walk from Boudhanath Stupa)",
    "Phone / WhatsApp: +977 9708538395  |  Phone: +977 9869035191",
    "Email: jikmisdonkhang@gmail.com  |  Website: https://jikmisapartment.tsewangbista.com",
  ],
} as const;

// ---------------------------------------------------------------------------
// Input: saved database rows, as the Edge Function loads them
// ---------------------------------------------------------------------------

type Money = string | number;

export interface InvoiceTransaction {
  amount: Money;
  /** 'advance' | 'partial' | 'final' | 'refund' */
  transaction_type: string;
  notes: string | null;
  created_at: string;
  payment_method?: string | null;
}

export interface InvoiceInput {
  invoiceNumber: string;
  issuedAt: Date;
  booking: {
    booking_number: string;
    check_in: string;
    check_out: string;
    total_amount: Money;
    discount?: Money | null;
    tax?: Money | null;
  };
  guest: { full_name: string; phone: string | null };
  room: { room_number: string; room_type: string };
  addOns: { name: string; unit_price: Money; quantity: number }[];
  transactions: InvoiceTransaction[];
}

// ---------------------------------------------------------------------------
// Money and dates
// ---------------------------------------------------------------------------

/** "5000.50" / 5000.5 -> 500050 paisa. Refuses anything that isn't a
 *  plain amount with at most 2 decimals. */
export function toPaisa(value: Money | null | undefined): number {
  if (value === null || value === undefined || value === "") return 0;
  const text = String(value).trim();
  if (!/^-?\d+(\.\d+)?$/.test(text)) throw new Error(`Invalid amount: ${text}`);
  const paisa = Math.round(Number(text) * 100);
  if (!Number.isSafeInteger(paisa)) throw new Error(`Invalid amount: ${text}`);
  return paisa;
}

/** 4500000 paisa -> "45,000"; 4500050 -> "45,000.50". No currency word,
 *  because the WhatsApp templates already say "NPR". */
export function formatAmount(paisa: number): string {
  const negative = paisa < 0;
  const abs = Math.abs(paisa);
  const rupees = Math.floor(abs / 100);
  const rest = abs % 100;
  const whole = new Intl.NumberFormat("en-NP", { maximumFractionDigits: 0 }).format(rupees);
  return `${negative ? "-" : ""}${whole}${rest ? `.${String(rest).padStart(2, "0")}` : ""}`;
}

/** 4500000 -> "NPR 45,000" (for the PDF). */
export function formatNpr(paisa: number): string {
  return `NPR ${formatAmount(paisa)}`;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function parseDateOnly(value: string): { y: number; m: number; d: number } {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(value ?? "");
  if (!match) throw new Error(`Invalid date: ${value}`);
  const [y, m, d] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const check = new Date(Date.UTC(y, m - 1, d));
  if (check.getUTCFullYear() !== y || check.getUTCMonth() !== m - 1 || check.getUTCDate() !== d) {
    throw new Error(`Invalid date: ${value}`);
  }
  return { y, m, d };
}

/** "2026-12-15" -> "15 Dec 2026" (no time zone shift). */
export function formatDateOnly(value: string): string {
  const { y, m, d } = parseDateOnly(value);
  return `${d} ${MONTHS[m - 1]} ${y}`;
}

/** Nights between two plain dates, counted day by day. */
export function countNights(checkIn: string, checkOut: string): number {
  const a = parseDateOnly(checkIn);
  const b = parseDateOnly(checkOut);
  const diff = (Date.UTC(b.y, b.m - 1, b.d) - Date.UTC(a.y, a.m - 1, a.d)) / 86_400_000;
  return Math.max(diff, 0);
}

/** A moment shown as a Nepal-time date, e.g. "13 Dec 2026". */
export function formatNepalDate(moment: Date): string {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: PROPERTY.timeZone,
    day: "numeric",
    month: "short",
    year: "numeric",
  }).formatToParts(moment);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  return `${get("day")} ${get("month")} ${get("year")}`;
}

// ---------------------------------------------------------------------------
// Totals
// ---------------------------------------------------------------------------

export type PaymentStatus = "paid" | "partial" | "unpaid";

export const PAYMENT_STATUS_LABELS: Record<PaymentStatus, string> = {
  paid: "Paid in full",
  partial: "Partly paid",
  unpaid: "Unpaid",
};

export interface InvoiceTotals {
  nights: number;
  totalAmount: number;
  advancePaid: number;
  otherPayments: number;
  refunds: number;
  totalPaid: number;
  dueBalance: number;
  status: PaymentStatus;
  statusLabel: string;
}

/** Is this payment the advance? The advance is the FIRST payment on the
 *  booking, and only if it was recorded as one: New Booking writes the note
 *  "Advance payment at booking", online approval writes "Advance payment
 *  verified ...", and eSewa uses transaction_type 'advance'. */
function isAdvance(t: InvoiceTransaction): boolean {
  return t.transaction_type === "advance" || /^advance payment/i.test((t.notes ?? "").trim());
}

/** Works everything out from the saved payments only (owner's rule):
 *    Advance paid   = the first payment, when it is the advance
 *    Other payments = every other payment
 *    Refunds        = money given back
 *    Total paid     = advance + other payments - refunds
 *    Remaining      = total amount - total paid (never below 0)
 *  The status follows the same rule as record_payment(). */
export function computeInvoiceTotals(input: InvoiceInput): InvoiceTotals {
  const payments = input.transactions
    .filter((t) => t.transaction_type !== "refund")
    .slice()
    .sort((a, b) => a.created_at.localeCompare(b.created_at));
  const refunds = input.transactions
    .filter((t) => t.transaction_type === "refund")
    .reduce((sum, t) => sum + toPaisa(t.amount), 0);

  const advancePaid = payments.length > 0 && isAdvance(payments[0]) ? toPaisa(payments[0].amount) : 0;
  const allPayments = payments.reduce((sum, t) => sum + toPaisa(t.amount), 0);
  const otherPayments = allPayments - advancePaid;
  const totalPaid = allPayments - refunds;
  const totalAmount = toPaisa(input.booking.total_amount);
  const dueBalance = Math.max(totalAmount - totalPaid, 0);

  const status: PaymentStatus = totalPaid <= 0 ? "unpaid" : totalPaid >= totalAmount ? "paid" : "partial";

  return {
    nights: countNights(input.booking.check_in, input.booking.check_out),
    totalAmount,
    advancePaid,
    otherPayments,
    refunds,
    totalPaid,
    dueBalance,
    status,
    statusLabel: PAYMENT_STATUS_LABELS[status],
  };
}

// ---------------------------------------------------------------------------
// WhatsApp template values
// ---------------------------------------------------------------------------

export function bookingConfirmationValues(input: InvoiceInput, totals: InvoiceTotals): BookingConfirmationValues {
  return {
    guest_name: input.guest.full_name,
    booking_id: input.booking.booking_number,
    full_name: input.guest.full_name,
    room_number: input.room.room_number,
    check_in_date: formatDateOnly(input.booking.check_in),
    check_out_date: formatDateOnly(input.booking.check_out),
    total_nights: String(totals.nights),
    total_amount: formatAmount(totals.totalAmount),
    advance_paid: formatAmount(totals.advancePaid),
    total_paid: formatAmount(totals.totalPaid),
    due_balance: formatAmount(totals.dueBalance),
  };
}

export function paymentUpdateValues(
  input: InvoiceInput,
  totals: InvoiceTotals,
  payment: { amount: Money; created_at: string },
): PaymentUpdateValues {
  return {
    guest_name: input.guest.full_name,
    booking_id: input.booking.booking_number,
    payment_amount: formatAmount(toPaisa(payment.amount)),
    payment_date: formatNepalDate(new Date(payment.created_at)),
    total_amount: formatAmount(totals.totalAmount),
    total_paid: formatAmount(totals.totalPaid),
    due_balance: formatAmount(totals.dueBalance),
    payment_status: totals.statusLabel,
  };
}

/** "Invoice-JK-00012.pdf" — the file name the guest sees in WhatsApp. */
export function invoiceFilename(bookingNumber: string): string {
  return `Invoice-${bookingNumber.replace(/[^A-Za-z0-9-]/g, "")}.pdf`;
}

// ---------------------------------------------------------------------------
// The PDF
// ---------------------------------------------------------------------------

type RGB = [number, number, number];
const NAVY: RGB = [21, 40, 72];
const SLATE: RGB = [51, 65, 85];
const MUTED: RGB = [148, 163, 184];
const FAINT_BG: RGB = [248, 250, 252];
const BORDER: RGB = [226, 232, 240];
const EMERALD: RGB = [4, 120, 87];
const EMERALD_BG: RGB = [236, 253, 245];
const AMBER: RGB = [180, 83, 9];
const AMBER_BG: RGB = [255, 251, 235];
const ROSE: RGB = [225, 29, 72];
const ROSE_BG: RGB = [255, 241, 242];

/** The built-in PDF fonts only cover Western characters. Anything else
 *  (e.g. a name typed in Devanagari) is replaced with "?" instead of
 *  breaking the file. */
function pdfText(value: string | null | undefined): string {
  return (value ?? "").replace(/[^\x20-\x7E -ÿ–—]/g, "?").trim() || "-";
}

/** Builds the invoice and returns the PDF file's bytes. */
export function buildInvoicePdf(input: InvoiceInput, totals: InvoiceTotals = computeInvoiceTotals(input)): Uint8Array {
  const doc = new jsPDF({ unit: "pt", format: "a4" });
  const pageWidth = doc.internal.pageSize.getWidth();
  const margin = 40;
  let y = 40;

  const label = (text: string, x: number, at: number, align: "left" | "right" = "left") => {
    doc.setFont("helvetica", "normal");
    doc.setFontSize(8);
    doc.setTextColor(...MUTED);
    doc.text(text, x, at, { align });
  };
  const value = (text: string, x: number, at: number, align: "left" | "right" = "left") => {
    doc.setFont("helvetica", "bold");
    doc.setFontSize(9.5);
    doc.setTextColor(...SLATE);
    doc.text(pdfText(text), x, at, { align });
  };

  // ---- Letterhead ----------------------------------------------------------
  doc.setFillColor(...NAVY);
  doc.roundedRect(margin, y, 34, 34, 8, 8, "F");
  doc.setFont("helvetica", "bold");
  doc.setFontSize(14);
  doc.setTextColor(255, 255, 255);
  doc.text("J", margin + 17, y + 23, { align: "center" });

  doc.setFontSize(15);
  doc.setTextColor(...SLATE);
  doc.text(PROPERTY.name, margin + 44, y + 15);
  label("Booking confirmation & invoice", margin + 44, y + 27);

  doc.setFont("helvetica", "bold");
  doc.setFontSize(16);
  doc.setTextColor(...NAVY);
  doc.text("INVOICE", pageWidth - margin, y + 12, { align: "right" });
  label("Invoice No.", pageWidth - margin, y + 22, "right");
  value(input.invoiceNumber, pageWidth - margin, y + 33, "right");

  y += 44;
  doc.setDrawColor(...NAVY);
  doc.setLineWidth(1.5);
  doc.line(margin, y, pageWidth - margin, y);
  doc.setLineWidth(1);
  y += 22;

  // ---- Meta row: invoice date / booking id / payment status -----------------
  label("Invoice Date", margin, y);
  label("Booking ID", margin + 140, y);
  value(formatNepalDate(input.issuedAt), margin, y + 12);
  value(input.booking.booking_number, margin + 140, y + 12);

  const [statusRgb, statusBg] = totals.status === "paid"
    ? [EMERALD, EMERALD_BG]
    : totals.status === "partial"
    ? [AMBER, AMBER_BG]
    : [ROSE, ROSE_BG];
  const statusText = totals.statusLabel.toUpperCase();
  doc.setFont("helvetica", "bold");
  doc.setFontSize(8);
  const statusWidth = doc.getTextWidth(statusText) + 20;
  doc.setFillColor(...statusBg);
  doc.roundedRect(pageWidth - margin - statusWidth, y - 12, statusWidth, 20, 10, 10, "F");
  doc.setTextColor(...statusRgb);
  doc.text(statusText, pageWidth - margin - statusWidth / 2, y + 1, { align: "center" });

  y += 30;

  // ---- Guest / Stay box -------------------------------------------------------
  const boxHeight = 112;
  const colWidth = (pageWidth - margin * 2) / 2;
  const pad = 14;
  const left = margin + pad;
  const right = margin + colWidth + pad;
  doc.setFillColor(...FAINT_BG);
  doc.roundedRect(margin, y, pageWidth - margin * 2, boxHeight, 6, 6, "F");

  doc.setFont("helvetica", "bold");
  doc.setFontSize(7.5);
  doc.setTextColor(...MUTED);
  doc.text("GUEST", left, y + 18);
  doc.text("STAY DETAILS", right, y + 18);

  label("Full name", left, y + 34);
  value(input.guest.full_name, left, y + 46);
  label("Phone", left, y + 64);
  value(input.guest.phone ?? "-", left, y + 76);

  label("Room", right, y + 34);
  value(`${input.room.room_number} - ${input.room.room_type}`, right, y + 46);
  label("Check-in", right, y + 64);
  label("Check-out", right + 120, y + 64);
  value(formatDateOnly(input.booking.check_in), right, y + 76);
  value(formatDateOnly(input.booking.check_out), right + 120, y + 76);
  label(PROPERTY.checkInTime, right, y + 88);
  label(PROPERTY.checkOutTime, right + 120, y + 88);
  label("Total stay", left, y + 94);
  value(`${totals.nights} night${totals.nights === 1 ? "" : "s"}`, left, y + 106);

  y += boxHeight + 24;

  // ---- Charges table ----------------------------------------------------------
  const addOnsTotal = input.addOns.reduce((sum, a) => sum + toPaisa(a.unit_price) * a.quantity, 0);
  const roomCharge = Math.max(totals.totalAmount - addOnsTotal, 0);
  const rows: string[][] = [
    [`Room ${pdfText(input.room.room_number)} (${totals.nights} night${totals.nights === 1 ? "" : "s"})`, "1", formatNpr(roomCharge)],
    ...input.addOns.map((a) => [pdfText(a.name), String(a.quantity), formatNpr(toPaisa(a.unit_price) * a.quantity)]),
  ];

  autoTable(doc, {
    startY: y,
    head: [["Description", "Qty", "Amount"]],
    body: rows,
    margin: { left: margin, right: margin, bottom: 50 },
    styles: { fontSize: 9, cellPadding: 7, textColor: SLATE },
    headStyles: { fillColor: NAVY, textColor: [255, 255, 255], fontStyle: "bold", fontSize: 8.5 },
    columnStyles: { 1: { halign: "center", cellWidth: 60 }, 2: { halign: "right", cellWidth: 110 } },
    alternateRowStyles: { fillColor: FAINT_BG },
  });

  const withTable = doc as jsPDF & { lastAutoTable?: { finalY: number } };
  y = (withTable.lastAutoTable?.finalY ?? y) + 22;

  // ---- Payment summary ------------------------------------------------------
  const totalsWidth = 240;
  const totalsX = pageWidth - margin - totalsWidth;
  let ty = y;
  const line = (name: string, amount: string, rgb: RGB = SLATE) => {
    doc.setFont("helvetica", "normal");
    doc.setFontSize(9);
    doc.setTextColor(...MUTED);
    doc.text(name, totalsX, ty);
    doc.setFont("helvetica", "bold");
    doc.setTextColor(...rgb);
    doc.text(amount, totalsX + totalsWidth, ty, { align: "right" });
    ty += 15;
  };

  doc.setFont("helvetica", "bold");
  doc.setFontSize(7.5);
  doc.setTextColor(...MUTED);
  doc.text("PAYMENT SUMMARY", totalsX, ty);
  ty += 16;

  const discount = toPaisa(input.booking.discount);
  const tax = toPaisa(input.booking.tax);
  if (discount > 0) line("Discount (included)", `-${formatNpr(discount)}`);
  if (tax > 0) line("Tax (included)", formatNpr(tax));
  line("Total booking amount", formatNpr(totals.totalAmount));
  line("Advance paid", formatNpr(totals.advancePaid));
  line("Other payments received", formatNpr(totals.otherPayments));
  if (totals.refunds > 0) line("Refunded", `-${formatNpr(totals.refunds)}`, ROSE);
  line("Total paid", formatNpr(totals.totalPaid));

  ty += 4;
  const paid = totals.dueBalance <= 0;
  doc.setFillColor(...(paid ? EMERALD_BG : AMBER_BG));
  doc.roundedRect(totalsX, ty - 12, totalsWidth, 26, 6, 6, "F");
  doc.setFont("helvetica", "bold");
  doc.setFontSize(10);
  doc.setTextColor(...(paid ? EMERALD : AMBER));
  doc.text("Remaining balance", totalsX + 8, ty + 5);
  doc.text(formatNpr(totals.dueBalance), totalsX + totalsWidth - 8, ty + 5, { align: "right" });
  ty += 26;
  label(`Payment status: ${totals.statusLabel}`, totalsX, ty + 4);
  ty += 30;

  // ---- Footer -----------------------------------------------------------------
  doc.setDrawColor(...BORDER);
  doc.line(margin, ty, pageWidth - margin, ty);
  ty += 18;
  doc.setFont("helvetica", "bold");
  doc.setFontSize(9);
  doc.setTextColor(...SLATE);
  doc.text(`Thank you for choosing ${PROPERTY.name}!`, pageWidth / 2, ty, { align: "center" });
  ty += 14;
  doc.setFont("helvetica", "normal");
  doc.setFontSize(7.5);
  doc.setTextColor(...MUTED);
  for (const contact of PROPERTY.contactLines) {
    doc.text(contact, pageWidth / 2, ty, { align: "center" });
    ty += 11;
  }
  ty += 4;
  doc.text("This is a computer-generated invoice and does not require a signature.", pageWidth / 2, ty, { align: "center" });

  return new Uint8Array(doc.output("arraybuffer"));
}
