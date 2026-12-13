// Supabase Edge Function: esewa-verify
//
// Checks an eSewa payment with eSewa itself and, if it really completed,
// records it and confirms the booking (eSewa Step 3).
//
// The guest website calls this when eSewa sends the guest back:
//   - success page: { data }             (the base64 "data" eSewa adds to success_url)
//   - failure page: { transaction_uuid } (we put it in failure_url ourselves)
//
// What it trusts: ONLY eSewa's status API, called here, server to server.
// The redirect data is used just to find which payment to check (and its
// signature is logged if wrong). The amount checked is the one WE saved in
// esewa_payments when the payment started, never one from the browser.
//
// No login is needed to call it: someone who knows a random transaction_uuid
// can at most make us ask eSewa for the truth, which is always safe. The
// answer contains only the result and the booking number.
//
// Then esewa_record_status() (database, one transaction) saves the result.
// On COMPLETE it records the money once, confirms the booking and queues the
// confirmation email, which this function sends with the same Gmail SMTP
// secrets as notify-new-booking.
//
// Deploy:  npx supabase functions deploy esewa-verify --no-verify-jwt
//          (--no-verify-jwt: the guest may come back from eSewa logged out)
// Secrets (Supabase Dashboard -> Edge Functions -> Secrets):
//   ESEWA_SECRET_KEY, ESEWA_PRODUCT_CODE   already added in Step 2
//   ESEWA_STATUS_URL   https://uat.esewa.com.np/api/epay/transaction/status/ while testing
//   SMTP_HOST/PORT/USER/PASS/FROM_NAME/FROM_EMAIL   already used by notify-new-booking

import { createClient } from "npm:@supabase/supabase-js@2";
import nodemailer from "npm:nodemailer@6.9.14";
import { createWhatsAppClient, readWhatsAppConfig } from "../_shared/whatsapp.ts";
import { sendBookingWhatsApp } from "../_shared/whatsapp_send.ts";
import { supabaseRepo } from "../_shared/whatsapp_repo.ts";
import {
  decodeEsewaData,
  formatAmount,
  mapEsewaStatus,
  verifyEsewaDataSignature,
} from "../_shared/esewa.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const UUID_TEXT_RE = /^[A-Za-z0-9-]{1,100}$/;
const STATUS_TIMEOUT_MS = 10_000;

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }
  if (req.method !== "POST") {
    return json({ error: "Method not allowed" }, 405);
  }

  try {
    const supabaseUrl = Deno.env.get("SUPABASE_URL");
    const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    const secretKey = Deno.env.get("ESEWA_SECRET_KEY");
    const productCode = Deno.env.get("ESEWA_PRODUCT_CODE")?.trim();
    const statusUrl = Deno.env.get("ESEWA_STATUS_URL")?.trim();

    if (!supabaseUrl || !serviceRoleKey || !secretKey || !productCode || !statusUrl ||
        !/^https:\/\//.test(statusUrl)) {
      console.error("esewa-verify: missing or invalid ESEWA_* secret");
      return json({ error: "Online payment is not set up yet. Please contact us." }, 500);
    }

    // ---- Which payment? ----
    let body: { data?: unknown; transaction_uuid?: unknown };
    try {
      body = await req.json();
    } catch {
      return json({ error: "Invalid request" }, 400);
    }

    let transactionUuid = typeof body.transaction_uuid === "string" ? body.transaction_uuid.trim() : "";
    if (typeof body.data === "string" && body.data.length > 0 && body.data.length < 5000) {
      const decoded = decodeEsewaData(body.data);
      if (decoded && typeof decoded.transaction_uuid === "string") {
        transactionUuid = decoded.transaction_uuid.trim();
        if (!(await verifyEsewaDataSignature(decoded, secretKey))) {
          // Not a reason to trust or reject anything: the status API below
          // decides. Logged so a tampered redirect can be spotted.
          console.warn("esewa-verify: redirect data signature did not match", transactionUuid);
        }
      }
    }
    if (!UUID_TEXT_RE.test(transactionUuid)) {
      return json({ error: "Payment not found" }, 404);
    }

    const db = createClient(supabaseUrl, serviceRoleKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    // The amount and product code come from OUR record, not the browser.
    const { data: payment, error: paymentError } = await db
      .from("esewa_payments")
      .select("transaction_uuid, product_code, amount, status, booking_number")
      .eq("transaction_uuid", transactionUuid)
      .maybeSingle();

    if (paymentError) {
      console.error("esewa-verify: lookup failed", paymentError);
      return json({ error: "Couldn't check the payment. Please try again." }, 500);
    }
    if (!payment) return json({ error: "Payment not found" }, 404);

    if (payment.status === "complete") {
      return json({ outcome: "already_complete", status: "complete", booking_number: payment.booking_number });
    }

    // ---- Ask eSewa (server to server) ----
    const amountText = formatAmount(String(payment.amount));
    const url = new URL(statusUrl);
    url.searchParams.set("product_code", payment.product_code);
    url.searchParams.set("total_amount", amountText);
    url.searchParams.set("transaction_uuid", payment.transaction_uuid);

    let esewa: Record<string, unknown>;
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(STATUS_TIMEOUT_MS) });
      esewa = await res.json();
    } catch (err) {
      console.error("esewa-verify: status API unreachable", err);
      // Nothing is changed: the guest (or staff) can check again later.
      return json({ outcome: "check_later", status: payment.status, booking_number: payment.booking_number });
    }

    // eSewa's "service unavailable" answer has no status field.
    if (!esewa || typeof esewa.status !== "string") {
      console.error("esewa-verify: unexpected status API answer", esewa);
      return json({ outcome: "check_later", status: payment.status, booking_number: payment.booking_number });
    }

    // The answer must be about this exact payment.
    if (String(esewa.transaction_uuid ?? "") !== payment.transaction_uuid ||
        String(esewa.product_code ?? "") !== payment.product_code) {
      console.error("esewa-verify: status API answered for a different payment", esewa);
      return json({ outcome: "check_later", status: payment.status, booking_number: payment.booking_number });
    }

    const status = mapEsewaStatus(esewa.status);
    const refId = typeof esewa.ref_id === "string" && esewa.ref_id.trim() ? esewa.ref_id.trim() : null;

    if (status === "complete" && !refId) {
      console.error("esewa-verify: COMPLETE without ref_id", esewa);
      return json({ outcome: "check_later", status: payment.status, booking_number: payment.booking_number });
    }

    // ---- Save the result (database does the money part atomically) ----
    const { data: rows, error: recordError } = await db.rpc("esewa_record_status", {
      p_transaction_uuid: payment.transaction_uuid,
      p_status: status,
      p_esewa_transaction_code: refId,
      // Passed as text; Postgres turns it into an exact numeric.
      p_total_amount: esewa.total_amount == null ? null : String(esewa.total_amount),
      p_response: esewa,
    });

    if (recordError) {
      console.error("esewa-verify: esewa_record_status failed", recordError);
      return json({ error: "Couldn't save the payment result. Please contact us." }, 500);
    }

    const result = Array.isArray(rows) ? rows[0] : rows;

    // ---- Send the confirmation email, if one was queued ----
    if (result?.notification_id) {
      await sendQueuedEmail(db, result.notification_id);
    }

    // ---- WhatsApp payment update (Stage 6) ----
    // Only when this call recorded the money. It runs after the answer is
    // ready and never changes it: a WhatsApp problem can't affect the payment.
    if (status === "complete" && result?.booking_id) {
      const task = sendEsewaWhatsApp(db, payment.transaction_uuid, result.booking_id);
      // deno-lint-ignore no-explicit-any
      const runtime = (globalThis as any).EdgeRuntime;
      if (runtime?.waitUntil) runtime.waitUntil(task);
      else await task;
    }

    return json({
      outcome: result?.outcome ?? status,
      status,
      booking_number: result?.booking_number ?? payment.booking_number,
    });
  } catch (err) {
    console.error("esewa-verify: unexpected error", err);
    return json({ error: "Couldn't check the payment. Please try again." }, 500);
  }
});

// Sends one queued notification_log email and records sent/failed on it.
// A failed email never undoes the payment; staff can resend it from the
// admin panel's notifications.
// deno-lint-ignore no-explicit-any
async function sendQueuedEmail(db: any, notificationId: string) {
  const { data: row } = await db
    .from("notification_log")
    .select("id, recipient, subject, message")
    .eq("id", notificationId)
    .maybeSingle();
  if (!row?.recipient) return;

  const smtpHost = Deno.env.get("SMTP_HOST");
  const smtpPort = Deno.env.get("SMTP_PORT");
  const smtpUser = Deno.env.get("SMTP_USER");
  const smtpPass = Deno.env.get("SMTP_PASS");
  const fromName = Deno.env.get("SMTP_FROM_NAME") ?? "Jikmis Apartment";
  const fromEmail = Deno.env.get("SMTP_FROM_EMAIL") ?? smtpUser;

  if (!(smtpHost && smtpPort && smtpUser && smtpPass && fromEmail)) {
    await db.from("notification_log")
      .update({ status: "failed", provider: "smtp", failure_reason: "SMTP is not configured" })
      .eq("id", row.id);
    return;
  }

  try {
    const transporter = nodemailer.createTransport({
      host: smtpHost,
      port: Number(smtpPort),
      secure: Number(smtpPort) === 465,
      auth: { user: smtpUser, pass: smtpPass },
    });
    await transporter.sendMail({
      from: `"${fromName}" <${fromEmail}>`,
      to: row.recipient,
      subject: row.subject ?? "Jikmis Apartment",
      text: row.message,
    });
    await db.from("notification_log")
      .update({ status: "sent", provider: "smtp", sent_at: new Date().toISOString() })
      .eq("id", row.id);
  } catch (err) {
    console.error("esewa-verify: email failed", err);
    await db.from("notification_log")
      .update({ status: "failed", provider: "smtp", failure_reason: String((err as Error)?.message ?? err).slice(0, 500) })
      .eq("id", row.id);
  }
}

// Sends the "payment update" WhatsApp for the transaction this eSewa payment
// created. The shared sender checks consent, the phone number and the booking
// status, and its dedupe key stops a second message for the same payment.
// deno-lint-ignore no-explicit-any
async function sendEsewaWhatsApp(db: any, transactionUuid: string, bookingId: string): Promise<void> {
  try {
    const { data } = await db
      .from("esewa_payments")
      .select("transaction_id")
      .eq("transaction_uuid", transactionUuid)
      .maybeSingle();
    const transactionId = data?.transaction_id;
    if (!transactionId) return;
    const config = readWhatsAppConfig();
    const outcome = await sendBookingWhatsApp(
      { bookingId, kind: "payment_update", transactionId },
      { repo: supabaseRepo(db), client: createWhatsAppClient(config) },
    );
    console.log("esewa-verify: WhatsApp payment update", outcome.status);
  } catch (err) {
    console.error("esewa-verify: WhatsApp payment update not sent", err instanceof Error ? err.message : typeof err);
  }
}

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}
