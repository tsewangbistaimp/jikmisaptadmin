import { supabase } from "@/lib/supabase";
import { toast } from "sonner";
import { getFunctionErrorMessage } from "@/lib/utils";

/**
 * Asks the server (the whatsapp-send-invoice Edge Function) to send a
 * WhatsApp message with the PDF invoice for a booking.
 *
 * The browser never talks to Meta and never sees the WhatsApp token: it only
 * sends the booking id and what kind of message to send. The server loads the
 * booking and payments itself, works out the amounts, checks consent and the
 * phone number, and stops duplicates.
 *
 * This never throws. A WhatsApp problem must never break a booking, so every
 * failure comes back as { ok: false, message } for the screen to show.
 */
export type WhatsAppSendKind = "booking_confirmation" | "payment_update" | "resend";

export type WhatsAppSendStatus = "sent" | "failed" | "duplicate" | "too_soon" | "skipped";

export interface WhatsAppSendResult {
  ok: boolean;
  status: WhatsAppSendStatus;
  message: string;
  invoiceNumber?: string;
}

export async function sendWhatsAppInvoice(
  bookingId: string,
  kind: WhatsAppSendKind,
  transactionId?: string,
): Promise<WhatsAppSendResult> {
  try {
    const { data, error } = await supabase.functions.invoke("whatsapp-send-invoice", {
      body: { booking_id: bookingId, kind, ...(transactionId ? { transaction_id: transactionId } : {}) },
    });
    if (error) {
      return { ok: false, status: "failed", message: await getFunctionErrorMessage(error, "Could not reach the WhatsApp service.") };
    }
    const body = (data ?? {}) as { ok?: boolean; status?: WhatsAppSendStatus; message?: string; invoice_number?: string };
    return {
      ok: body.ok === true,
      status: body.status ?? "failed",
      message: body.message || "No answer from the WhatsApp service.",
      invoiceNumber: body.invoice_number,
    };
  } catch (err) {
    return { ok: false, status: "failed", message: err instanceof Error ? err.message : "Could not reach the WhatsApp service." };
  }
}

/**
 * Sends the "payment update" WhatsApp for the payment that was just saved on
 * a booking (Record Payment, Checkout, online payment approval). Call it only
 * after the payment is saved. It runs in the background and only shows a
 * small note, so it can never undo or block the payment.
 *
 * It does nothing when the guest hasn't agreed to WhatsApp updates. Refunds
 * are never sent. The server's dedupe key allows one message per payment.
 */
export function notifyPaymentOnWhatsApp(booking: { id: string; booking_number: string; guest_id: string }): void {
  void (async () => {
    const [{ data: guest }, { data: tx }] = await Promise.all([
      supabase.from("guests").select("whatsapp_consent").eq("id", booking.guest_id).maybeSingle(),
      supabase
        .from("transactions")
        .select("id")
        .eq("booking_id", booking.id)
        .neq("transaction_type", "refund")
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle(),
    ]);
    if (!guest?.whatsapp_consent || !tx?.id) return;
    const result = await sendWhatsAppInvoice(booking.id, "payment_update", tx.id);
    if (result.ok) toast.success(`WhatsApp payment update sent for ${booking.booking_number}`);
    else if (result.status !== "duplicate" && result.status !== "skipped") {
      toast.warning(`Payment saved. WhatsApp not sent: ${result.message}`);
    }
  })().catch(() => {
    // Never let a WhatsApp problem surface as an error on a saved payment.
  });
}
