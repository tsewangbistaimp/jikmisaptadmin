// Supabase Edge Function: whatsapp-send-invoice
//
// Sends a guest their WhatsApp booking confirmation or payment update, with
// a PDF invoice attached, through the official Meta WhatsApp Cloud API.
// The step-by-step rules live in ../_shared/whatsapp_send.ts; this file only
// checks the caller, reads the request, and connects those rules to the
// database, storage and Meta.
//
// Who may call it: signed-in staff (Admin or Reception) whose profile is
// active. Everyone else gets 401/403.
//
// What it trusts from the browser: ONLY the booking id, the kind of message
// and (for payment updates) the payment id. Every amount, date, name and
// phone number is read from the database with the service-role key.
//
// Body: { booking_id: uuid, kind: "booking_confirmation" | "payment_update" | "resend",
//         transaction_id?: uuid (required for payment_update) }
// Answer (always HTTP 200 once the caller is checked):
//   { ok: boolean, status: "sent"|"failed"|"duplicate"|"too_soon"|"skipped",
//     message: string, notification_id?: string, invoice_number?: string }
//
// Deploy:  npx supabase functions deploy whatsapp-send-invoice
// Secrets (Supabase Dashboard -> Edge Functions -> Secrets), added in Stage 3:
//   WHATSAPP_ACCESS_TOKEN, WHATSAPP_PHONE_NUMBER_ID, WHATSAPP_API_VERSION

import { createClient } from "npm:@supabase/supabase-js@2";
import { createWhatsAppClient, readWhatsAppConfig } from "../_shared/whatsapp.ts";
import { SEND_KINDS, type SendKind, sendBookingWhatsApp } from "../_shared/whatsapp_send.ts";
import { supabaseRepo } from "../_shared/whatsapp_repo.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  try {
    // ---- Configuration (server-side secrets only) ----
    const supabaseUrl = Deno.env.get("SUPABASE_URL");
    const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    if (!supabaseUrl || !serviceRoleKey) {
      console.error("whatsapp-send-invoice: missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY");
      return json({ error: "Server is not configured." }, 500);
    }

    const admin = createClient(supabaseUrl, serviceRoleKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    // ---- Who is calling? Must be active staff ----
    const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
    if (!token) return json({ error: "Not signed in" }, 401);
    const { data: userData, error: userError } = await admin.auth.getUser(token);
    const user = userData?.user;
    if (userError || !user) return json({ error: "Not signed in" }, 401);

    const { data: profile } = await admin
      .from("profiles")
      .select("role, status")
      .eq("id", user.id)
      .maybeSingle();
    if (!profile || profile.status !== "active" || !["admin", "receptionist"].includes(profile.role)) {
      return json({ error: "Only active staff can send WhatsApp messages." }, 403);
    }

    // ---- Read and check the request ----
    let body: { booking_id?: unknown; kind?: unknown; transaction_id?: unknown };
    try {
      body = await req.json();
    } catch {
      return json({ error: "Invalid request" }, 400);
    }
    const bookingId = typeof body.booking_id === "string" ? body.booking_id : "";
    const kind = body.kind as SendKind;
    const transactionId = typeof body.transaction_id === "string" ? body.transaction_id : null;
    if (!UUID_RE.test(bookingId)) return json({ error: "Invalid booking" }, 400);
    if (!SEND_KINDS.includes(kind)) return json({ error: "Invalid message kind" }, 400);
    if (kind === "payment_update" && (!transactionId || !UUID_RE.test(transactionId))) {
      return json({ error: "A payment update needs the payment id" }, 400);
    }

    // ---- WhatsApp secrets ----
    let config;
    try {
      config = readWhatsAppConfig();
    } catch (e) {
      // The message names the missing secret only, never a value.
      const reason = e instanceof Error ? e.message : "WhatsApp is not configured.";
      console.error("whatsapp-send-invoice:", reason);
      return json({ ok: false, status: "failed", message: reason }, 200);
    }

    const outcome = await sendBookingWhatsApp(
      { bookingId, kind, transactionId },
      { repo: supabaseRepo(admin), client: createWhatsAppClient(config) },
    );

    return json({
      ok: outcome.status === "sent",
      status: outcome.status,
      message: outcome.message,
      notification_id: outcome.notificationId,
      invoice_number: outcome.invoiceNumber,
    }, 200);
  } catch (err) {
    console.error("whatsapp-send-invoice failure:", err instanceof Error ? err.name : typeof err);
    return json({ error: "Could not send the WhatsApp message. Please try again." }, 500);
  }
});

function json(body: unknown, status: number) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}
