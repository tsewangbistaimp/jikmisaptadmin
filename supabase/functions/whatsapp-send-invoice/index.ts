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

import { createClient, type SupabaseClient } from "npm:@supabase/supabase-js@2";
import { createWhatsAppClient, readWhatsAppConfig } from "../_shared/whatsapp.ts";
import {
  type ClaimRow,
  type FinishPatch,
  type LoadedBooking,
  SEND_KINDS,
  type SendKind,
  type SendRepo,
  sendBookingWhatsApp,
} from "../_shared/whatsapp_send.ts";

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

// ---------------------------------------------------------------------------
// Database and storage, with the service-role key (bypasses RLS on purpose:
// notification_log and the invoices bucket have no browser write access).
// ---------------------------------------------------------------------------

function supabaseRepo(db: SupabaseClient): SendRepo {
  return {
    async loadBooking(bookingId: string): Promise<LoadedBooking | null> {
      const { data: b, error } = await db
        .from("bookings")
        .select(
          "id, booking_number, booking_status, check_in, check_out, total_amount, discount, tax, guest_id, " +
            "guest:guests(id, full_name, phone, whatsapp_consent), room:rooms(room_number, room_type)",
        )
        .eq("id", bookingId)
        .maybeSingle();
      if (error) throw new Error("Could not load the booking");
      // deno-lint-ignore no-explicit-any
      const row = b as any;
      if (!row || !row.guest || !row.room) return null;

      const [{ data: addOns, error: addOnError }, { data: transactions, error: txError }] = await Promise.all([
        db.from("booking_services").select("name, unit_price, quantity").eq("booking_id", bookingId),
        db
          .from("transactions")
          .select("id, amount, transaction_type, notes, created_at, payment_method")
          .eq("booking_id", bookingId)
          .order("created_at", { ascending: true }),
      ]);
      if (addOnError || txError) throw new Error("Could not load the booking's charges or payments");

      return {
        booking: {
          id: row.id,
          booking_number: row.booking_number,
          booking_status: row.booking_status,
          check_in: row.check_in,
          check_out: row.check_out,
          total_amount: row.total_amount,
          discount: row.discount,
          tax: row.tax,
          guest_id: row.guest_id,
        },
        guest: {
          id: row.guest.id,
          full_name: row.guest.full_name,
          phone: row.guest.phone,
          whatsapp_consent: row.guest.whatsapp_consent === true,
        },
        room: { room_number: row.room.room_number, room_type: row.room.room_type },
        addOns: addOns ?? [],
        transactions: transactions ?? [],
      };
    },

    async countRecentWhatsApp(bookingId: string, sinceIso: string): Promise<number> {
      const { count, error } = await db
        .from("notification_log")
        .select("id", { count: "exact", head: true })
        .eq("booking_id", bookingId)
        .eq("channel", "whatsapp")
        .gte("created_at", sinceIso);
      if (error) throw new Error("Could not check recent messages");
      return count ?? 0;
    },

    async countInvoices(bookingId: string): Promise<number> {
      const { count, error } = await db
        .from("notification_log")
        .select("id", { count: "exact", head: true })
        .eq("booking_id", bookingId)
        .eq("channel", "whatsapp")
        .not("invoice_path", "is", null);
      if (error) throw new Error("Could not count invoices");
      return count ?? 0;
    },

    async claim(row: ClaimRow): Promise<{ id: string } | "duplicate"> {
      const { data, error } = await db.from("notification_log").insert(row).select("id").single();
      if (error) {
        if (error.code === "23505") return "duplicate";
        throw new Error("Could not record the message");
      }
      return { id: data.id };
    },

    async finish(notificationId: string, patch: FinishPatch): Promise<void> {
      const { error } = await db.from("notification_log").update(patch).eq("id", notificationId);
      if (error) console.error("whatsapp-send-invoice: could not update notification", notificationId);
    },

    async saveInvoice(path: string, pdf: Uint8Array): Promise<{ ok: boolean }> {
      const { error } = await db.storage
        .from("invoices")
        .upload(path, new Blob([pdf.slice().buffer as ArrayBuffer], { type: "application/pdf" }), {
          contentType: "application/pdf",
          upsert: true,
        });
      if (error) console.error("whatsapp-send-invoice: invoice upload failed");
      return { ok: !error };
    },
  };
}

function json(body: unknown, status: number) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}
