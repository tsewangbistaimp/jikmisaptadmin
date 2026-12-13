// The WhatsApp booking-confirmation / payment-update flow, step by step.
//
// This file holds only the DECISIONS (what to check, in what order, what to
// record). It talks to the database and to Meta through two small
// interfaces, so tests can run it against fakes. The real database version
// lives in supabase/functions/whatsapp-send-invoice/index.ts.
//
// Order of work (owner's rules):
//   1. Load the saved booking, guest, room, add-ons and payments.
//   2. Check the booking can get this message.
//   3. Claim a notification_log row FIRST (status 'pending'). Its unique
//      dedupe_key makes the database refuse a second automatic confirmation
//      for the same booking, or a second update for the same payment, even
//      if two requests arrive at the same moment. Resends have no key but
//      are limited to one per minute.
//   4. Consent and phone number checks. A failure is RECORDED on the row
//      (so staff see why), never thrown.
//   5. Build the PDF, save it in the private invoices bucket.
//   6. Upload the PDF to Meta, send the approved template.
//   7. Mark the row sent (with Meta's message id) or failed (with a reason).
//   The booking itself is never changed.

import {
  buildInvoicePdf,
  bookingConfirmationValues,
  computeInvoiceTotals,
  formatNpr,
  invoiceFilename,
  type InvoiceInput,
  type InvoiceTransaction,
  paymentUpdateValues,
} from "./invoice.ts";
import {
  BOOKING_CONFIRMATION_PARAMS,
  BOOKING_CONFIRMATION_TEMPLATE,
  normalizeWhatsAppNumber,
  PAYMENT_UPDATE_PARAMS,
  PAYMENT_UPDATE_TEMPLATE,
  type SendResult,
  type UploadResult,
} from "./whatsapp.ts";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type SendKind = "booking_confirmation" | "payment_update" | "resend";
export const SEND_KINDS: readonly SendKind[] = ["booking_confirmation", "payment_update", "resend"];

export interface SendRequest {
  bookingId: string;
  kind: SendKind;
  /** Required for payment_update: the payment this message is about. */
  transactionId?: string | null;
}

export interface LoadedBooking {
  booking: {
    id: string;
    booking_number: string;
    booking_status: string;
    check_in: string;
    check_out: string;
    total_amount: string | number;
    discount?: string | number | null;
    tax?: string | number | null;
    guest_id: string;
  };
  guest: { id: string; full_name: string; phone: string | null; whatsapp_consent: boolean };
  room: { room_number: string; room_type: string };
  addOns: InvoiceInput["addOns"];
  transactions: (InvoiceTransaction & { id: string })[];
}

export interface ClaimRow {
  booking_id: string;
  guest_id: string;
  channel: "whatsapp";
  template: "booking_confirmation" | "payment_update";
  recipient: string | null;
  message: string;
  status: "pending";
  provider: string;
  dedupe_key: string | null;
  transaction_id: string | null;
}

export interface FinishPatch {
  status: "sent" | "failed";
  failure_reason?: string | null;
  whatsapp_message_id?: string | null;
  delivery_status?: "sent" | null;
  sent_at?: string | null;
  invoice_path?: string | null;
  message?: string;
}

/** Everything the flow needs from the database and storage. */
export interface SendRepo {
  loadBooking(bookingId: string): Promise<LoadedBooking | null>;
  /** WhatsApp rows for this booking created at or after `sinceIso`. */
  countRecentWhatsApp(bookingId: string, sinceIso: string): Promise<number>;
  /** WhatsApp rows for this booking that already have an invoice file. */
  countInvoices(bookingId: string): Promise<number>;
  /** Inserts the pending row. Returns "duplicate" when the dedupe_key is taken. */
  claim(row: ClaimRow): Promise<{ id: string } | "duplicate">;
  finish(notificationId: string, patch: FinishPatch): Promise<void>;
  /** Saves the PDF in the private invoices bucket. */
  saveInvoice(path: string, pdf: Uint8Array): Promise<{ ok: boolean }>;
}

/** The two calls the flow makes to Meta (see createWhatsAppClient). */
export interface SendClient {
  uploadPdf(bytes: Uint8Array, filename: string): Promise<UploadResult>;
  sendTemplate(opts: {
    to: string;
    template: string;
    parameterNames: readonly string[];
    values: Record<string, string>;
    documentMediaId: string;
    documentFilename: string;
  }): Promise<SendResult>;
}

export type SendStatus = "sent" | "failed" | "duplicate" | "too_soon" | "skipped";

export interface SendOutcome {
  status: SendStatus;
  /** Plain words for staff. */
  message: string;
  notificationId?: string;
  invoiceNumber?: string;
}

// ---------------------------------------------------------------------------
// Rules
// ---------------------------------------------------------------------------

export const PROVIDER_NAME = "meta-cloud-api";
export const RESEND_COOLDOWN_MS = 60_000;

/** Booking statuses that may receive each kind of message. */
const CONFIRMATION_STATUSES = ["confirmed", "checked_in"];
const CLOSED_STATUSES = ["cancelled", "rejected", "expired", "pending_approval", "payment_under_review"];

export function dedupeKeyFor(req: SendRequest): string | null {
  if (req.kind === "booking_confirmation") return `booking_confirmation:${req.bookingId}`;
  if (req.kind === "payment_update") return `payment_update:${req.transactionId}`;
  return null; // resends are deliberate staff actions, limited by the cooldown instead
}

/** INV-JK-00012-01, INV-JK-00012-02, ... */
export function invoiceNumberFor(bookingNumber: string, existingInvoices: number): string {
  return `INV-${bookingNumber}-${String(existingInvoices + 1).padStart(2, "0")}`;
}

// ---------------------------------------------------------------------------
// The flow
// ---------------------------------------------------------------------------

export async function sendBookingWhatsApp(
  req: SendRequest,
  deps: { repo: SendRepo; client: SendClient; now?: () => Date },
): Promise<SendOutcome> {
  const { repo, client } = deps;
  const now = deps.now ?? (() => new Date());

  // 1. Load the saved records.
  const data = await repo.loadBooking(req.bookingId);
  if (!data) return { status: "skipped", message: "Booking not found." };
  const { booking, guest } = data;

  // 2. Can this booking get this message?
  if (req.kind === "booking_confirmation") {
    if (!CONFIRMATION_STATUSES.includes(booking.booking_status)) {
      return { status: "skipped", message: `No confirmation sent: the booking is ${booking.booking_status.replace(/_/g, " ")}.` };
    }
  } else if (CLOSED_STATUSES.includes(booking.booking_status)) {
    return { status: "skipped", message: `No WhatsApp sent: the booking is ${booking.booking_status.replace(/_/g, " ")}.` };
  }

  let payment: (InvoiceTransaction & { id: string }) | undefined;
  if (req.kind === "payment_update") {
    payment = data.transactions.find((t) => t.id === req.transactionId);
    if (!payment || payment.transaction_type === "refund") {
      return { status: "skipped", message: "No payment update sent: that payment wasn't found on this booking." };
    }
  }

  if (req.kind === "resend") {
    const since = new Date(now().getTime() - RESEND_COOLDOWN_MS).toISOString();
    if ((await repo.countRecentWhatsApp(booking.id, since)) > 0) {
      return { status: "too_soon", message: "A WhatsApp message was just sent for this booking. Please wait a minute before resending." };
    }
  }

  const template = req.kind === "payment_update" ? PAYMENT_UPDATE_TEMPLATE : BOOKING_CONFIRMATION_TEMPLATE;
  const phone = normalizeWhatsAppNumber(guest.phone);

  // 3. Claim the row (duplicate guard).
  const claim = await repo.claim({
    booking_id: booking.id,
    guest_id: guest.id,
    channel: "whatsapp",
    template,
    recipient: phone.ok ? phone.number : guest.phone,
    message: `WhatsApp ${template.replace("_", " ")} for ${booking.booking_number}`,
    status: "pending",
    provider: PROVIDER_NAME,
    dedupe_key: dedupeKeyFor(req),
    transaction_id: payment?.id ?? null,
  });
  if (claim === "duplicate") {
    return {
      status: "duplicate",
      message: req.kind === "payment_update"
        ? "A WhatsApp update for this payment was already sent."
        : "The booking confirmation was already sent. Use Resend to send it again.",
    };
  }
  const id = claim.id;
  const fail = async (reason: string, extra: Partial<FinishPatch> = {}): Promise<SendOutcome> => {
    await repo.finish(id, { status: "failed", failure_reason: reason, ...extra });
    return { status: "failed", message: reason, notificationId: id, invoiceNumber: extra.invoice_path ? invoiceFromPath(extra.invoice_path) : undefined };
  };

  try {
    // 4. Consent and phone number.
    if (!guest.whatsapp_consent) {
      return await fail("Guest hasn't agreed to receive WhatsApp messages. Tick the consent box, then resend.");
    }
    if (!phone.ok) return await fail(phone.error);

    // 5. Invoice from saved records.
    const invoiceNumber = invoiceNumberFor(booking.booking_number, await repo.countInvoices(booking.id));
    const input: InvoiceInput = {
      invoiceNumber,
      issuedAt: now(),
      booking,
      guest,
      room: data.room,
      addOns: data.addOns,
      transactions: data.transactions,
    };
    const totals = computeInvoiceTotals(input);
    let pdf: Uint8Array;
    try {
      pdf = buildInvoicePdf(input, totals);
    } catch {
      return await fail("Could not create the invoice PDF. Please try again.");
    }
    const invoicePath = `${booking.id}/${invoiceNumber}.pdf`;
    const saved = await repo.saveInvoice(invoicePath, pdf);
    if (!saved.ok) return await fail("Could not save the invoice file. Please try again.");

    const summary =
      `${invoiceNumber}: total ${formatNpr(totals.totalAmount)}, paid ${formatNpr(totals.totalPaid)}, due ${formatNpr(totals.dueBalance)}`;

    // 6. Send through Meta.
    const filename = invoiceFilename(booking.booking_number);
    const media = await client.uploadPdf(pdf, filename);
    if (!media.ok) return await fail(media.error.message, { invoice_path: invoicePath, message: summary });

    const values = req.kind === "payment_update"
      ? paymentUpdateValues(input, totals, payment!)
      : bookingConfirmationValues(input, totals);
    const sent = await client.sendTemplate({
      to: phone.number,
      template,
      parameterNames: req.kind === "payment_update" ? PAYMENT_UPDATE_PARAMS : BOOKING_CONFIRMATION_PARAMS,
      values,
      documentMediaId: media.mediaId,
      documentFilename: filename,
    });
    if (!sent.ok) return await fail(sent.error.message, { invoice_path: invoicePath, message: summary });

    // 7. Record success.
    await repo.finish(id, {
      status: "sent",
      failure_reason: null,
      whatsapp_message_id: sent.messageId,
      delivery_status: "sent",
      sent_at: now().toISOString(),
      invoice_path: invoicePath,
      message: summary,
    });
    return { status: "sent", message: `WhatsApp sent with invoice ${invoiceNumber}.`, notificationId: id, invoiceNumber };
  } catch (e) {
    // Never leave a row stuck on 'pending'. Log the error type only.
    console.error("whatsapp send: unexpected error", e instanceof Error ? e.name : typeof e);
    return await fail("Something went wrong while sending. Please try again.");
  }
}

function invoiceFromPath(path: string): string {
  return path.split("/").pop()?.replace(/\.pdf$/, "") ?? "";
}
