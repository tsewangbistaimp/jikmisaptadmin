// Tests for the invoice helpers: the money maths, dates, template values,
// and that a real PDF file comes out.
// Run with:  npx deno test --node-modules-dir=none supabase/functions/_shared/invoice_test.ts
// (--node-modules-dir=none: the repo root has a package.json, and without
//  this flag Deno looks for jspdf in node_modules instead of downloading it)
import { assert, assertEquals, assertThrows } from "jsr:@std/assert@1";
import {
  bookingConfirmationValues,
  buildInvoicePdf,
  computeInvoiceTotals,
  countNights,
  formatAmount,
  formatDateOnly,
  formatNepalDate,
  formatNpr,
  invoiceFilename,
  type InvoiceInput,
  type InvoiceTransaction,
  paymentUpdateValues,
  toPaisa,
} from "./invoice.ts";
import { BOOKING_CONFIRMATION_PARAMS, buildBodyParameters, PAYMENT_UPDATE_PARAMS } from "./whatsapp.ts";

function makeInput(transactions: InvoiceTransaction[], total: string = "45000.00"): InvoiceInput {
  return {
    invoiceNumber: "INV-JK-00012-01",
    issuedAt: new Date("2026-12-13T20:30:00Z"), // 14 Dec 2026, 02:15 in Nepal
    booking: { booking_number: "JK-00012", check_in: "2026-12-15", check_out: "2027-01-15", total_amount: total, discount: "0.00", tax: "0.00" },
    guest: { full_name: "Pema Sherpa", phone: "9812345678" },
    room: { room_number: "101", room_type: "Standard" },
    addOns: [{ name: "Airport pickup", unit_price: "1500.00", quantity: 2 }],
    transactions,
  };
}

const advance = (amount: string, at = "2026-12-13T09:00:00Z"): InvoiceTransaction => ({
  amount, transaction_type: "partial", notes: "Advance payment at booking", created_at: at, payment_method: "cash",
});
const later = (amount: string, at: string, type = "partial"): InvoiceTransaction => ({
  amount, transaction_type: type, notes: null, created_at: at, payment_method: "cash",
});

// ---- Money and dates -------------------------------------------------------

Deno.test("amounts become whole paisa, never floating rupees", () => {
  assertEquals(toPaisa("45000.00"), 4500000);
  assertEquals(toPaisa(0.1), 10);
  assertEquals(toPaisa("1234.56"), 123456);
  assertEquals(toPaisa(null), 0);
  assertThrows(() => toPaisa("abc"));
});

Deno.test("amounts are formatted for NPR", () => {
  assertEquals(formatAmount(4500000), "45,000");
  assertEquals(formatAmount(4500050), "45,000.50");
  assertEquals(formatAmount(0), "0");
  assertEquals(formatAmount(123456789), "1,234,567.89");
  assertEquals(formatNpr(2500000), "NPR 25,000");
});

Deno.test("dates are shown without a time zone shift", () => {
  assertEquals(formatDateOnly("2026-12-15"), "15 Dec 2026");
  assertEquals(formatDateOnly("2027-01-05"), "5 Jan 2027");
  assertThrows(() => formatDateOnly("2026-02-30"));
  assertThrows(() => formatDateOnly("15/12/2026"));
});

Deno.test("nights are counted day by day, not by month", () => {
  assertEquals(countNights("2026-12-15", "2027-01-15"), 31);
  assertEquals(countNights("2027-02-01", "2027-03-01"), 28);
  assertEquals(countNights("2026-12-15", "2026-12-16"), 1);
  assertEquals(countNights("2026-12-16", "2026-12-15"), 0);
});

Deno.test("the invoice date uses Nepal time", () => {
  // 20:30 UTC on 13 Dec is already 14 Dec in Kathmandu (UTC+5:45).
  assertEquals(formatNepalDate(new Date("2026-12-13T20:30:00Z")), "14 Dec 2026");
  assertEquals(formatNepalDate(new Date("2026-12-13T18:00:00Z")), "13 Dec 2026");
});

// ---- Totals -----------------------------------------------------------------

Deno.test("owner's example: 10,000 advance then 5,000 later", () => {
  const t = computeInvoiceTotals(makeInput([advance("10000.00"), later("5000.00", "2026-12-20T05:00:00Z")]));
  assertEquals(t.nights, 31);
  assertEquals(t.totalAmount, 4500000);
  assertEquals(t.advancePaid, 1000000);
  assertEquals(t.otherPayments, 500000);
  assertEquals(t.refunds, 0);
  assertEquals(t.totalPaid, 1500000);
  assertEquals(t.dueBalance, 3000000);
  assertEquals(t.status, "partial");
  assertEquals(t.statusLabel, "Partly paid");
});

Deno.test("no payments yet: unpaid, everything due", () => {
  const t = computeInvoiceTotals(makeInput([]));
  assertEquals([t.advancePaid, t.otherPayments, t.totalPaid, t.dueBalance], [0, 0, 0, 4500000]);
  assertEquals(t.status, "unpaid");
});

Deno.test("a first payment that is not an advance counts as an other payment", () => {
  const t = computeInvoiceTotals(makeInput([later("20000.00", "2026-12-14T05:00:00Z")]));
  assertEquals(t.advancePaid, 0);
  assertEquals(t.otherPayments, 2000000);
});

Deno.test("online and eSewa advances are recognised", () => {
  const online: InvoiceTransaction = {
    amount: "22500.00", transaction_type: "partial", notes: "Advance payment verified from guest-submitted screenshot", created_at: "2026-12-13T09:00:00Z",
  };
  assertEquals(computeInvoiceTotals(makeInput([online])).advancePaid, 2250000);
  const esewa: InvoiceTransaction = { amount: "22500.00", transaction_type: "advance", notes: "eSewa", created_at: "2026-12-13T09:00:00Z" };
  assertEquals(computeInvoiceTotals(makeInput([esewa])).advancePaid, 2250000);
});

Deno.test("only the earliest payment can be the advance, whatever the order given", () => {
  const t = computeInvoiceTotals(makeInput([
    later("5000.00", "2026-12-20T05:00:00Z"),
    advance("10000.00", "2026-12-13T09:00:00Z"),
    { ...advance("3000.00", "2026-12-25T05:00:00Z") },
  ]));
  assertEquals(t.advancePaid, 1000000);
  assertEquals(t.otherPayments, 800000);
});

Deno.test("refunds are subtracted from total paid", () => {
  const t = computeInvoiceTotals(makeInput([
    advance("10000.00"),
    later("35000.00", "2026-12-20T05:00:00Z", "final"),
    later("2000.00", "2026-12-21T05:00:00Z", "refund"),
  ]));
  assertEquals(t.totalPaid, 4300000);
  assertEquals(t.refunds, 200000);
  assertEquals(t.dueBalance, 200000);
  assertEquals(t.status, "partial");
});

Deno.test("fully paid: zero balance, paid in full", () => {
  const t = computeInvoiceTotals(makeInput([advance("10000.00"), later("35000.00", "2026-12-20T05:00:00Z", "final")]));
  assertEquals(t.dueBalance, 0);
  assertEquals(t.status, "paid");
  assertEquals(t.statusLabel, "Paid in full");
});

Deno.test("money with paisa adds up exactly", () => {
  const t = computeInvoiceTotals(makeInput([advance("0.10"), later("0.20", "2026-12-20T05:00:00Z")], "0.30"));
  assertEquals(t.totalPaid, 30);
  assertEquals(t.dueBalance, 0);
  assertEquals(t.status, "paid");
});

// ---- Template values ----------------------------------------------------------

Deno.test("booking confirmation values match the approved template", () => {
  const input = makeInput([advance("10000.00"), later("5000.00", "2026-12-20T05:00:00Z")]);
  const v = bookingConfirmationValues(input, computeInvoiceTotals(input));
  assertEquals(v, {
    guest_name: "Pema Sherpa",
    booking_id: "JK-00012",
    full_name: "Pema Sherpa",
    room_number: "101",
    check_in_date: "15 Dec 2026",
    check_out_date: "15 Jan 2027",
    total_nights: "31",
    total_amount: "45,000",
    advance_paid: "10,000",
    total_paid: "15,000",
    due_balance: "30,000",
  });
  assertEquals(buildBodyParameters(BOOKING_CONFIRMATION_PARAMS, v).length, 11);
});

Deno.test("payment update values match the approved template", () => {
  const input = makeInput([advance("10000.00"), later("5000.00", "2026-12-20T05:00:00Z")]);
  const v = paymentUpdateValues(input, computeInvoiceTotals(input), { amount: "5000.00", created_at: "2026-12-20T05:00:00Z" });
  assertEquals(v.payment_amount, "5,000");
  assertEquals(v.payment_date, "20 Dec 2026");
  assertEquals(v.payment_status, "Partly paid");
  assertEquals(buildBodyParameters(PAYMENT_UPDATE_PARAMS, v).length, 8);
});

Deno.test("invoice file name is safe", () => {
  assertEquals(invoiceFilename("JK-00012"), "Invoice-JK-00012.pdf");
  assertEquals(invoiceFilename("JK/../12"), "Invoice-JK12.pdf");
});

// ---- PDF ----------------------------------------------------------------------

Deno.test("a real one-page PDF is produced", () => {
  const input = makeInput([advance("10000.00"), later("5000.00", "2026-12-20T05:00:00Z")]);
  const pdf = buildInvoicePdf(input);
  assertEquals(new TextDecoder().decode(pdf.slice(0, 5)), "%PDF-");
  assert(pdf.length > 3000, "PDF should not be empty");
  assert(pdf.length < 5 * 1024 * 1024, "PDF must fit the 5 MB invoices bucket limit");
  const text = new TextDecoder("latin1").decode(pdf);
  assertEquals((text.match(/\/Type \/Page\b/g) ?? []).length, 1);
  for (const expected of ["INV-JK-00012-01", "Pema Sherpa", "15 Dec 2026", "15 Jan 2027", "31 nights", "NPR 30,000", "Partly paid"]) {
    assert(text.includes(expected), `PDF should contain "${expected}"`);
  }
});

Deno.test("names the PDF fonts can't show don't break the file", () => {
  const input = makeInput([]);
  input.guest.full_name = "पेमा शेर्पा";
  const pdf = buildInvoicePdf(input);
  assertEquals(new TextDecoder().decode(pdf.slice(0, 5)), "%PDF-");
});
