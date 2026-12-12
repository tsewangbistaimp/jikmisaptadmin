// Supabase Edge Function: esewa-initiate
//
// Starts an eSewa payment for a website booking's advance (eSewa Step 2).
//
// Who can call it: only a guest signed in with Google, for their own booking.
// The browser sends just { booking_id, option: "half" | "full" }. It never
// sends an amount: the database function esewa_start_payment() checks the
// booking and decides the amount itself, then saves an 'initiated' row in
// esewa_payments. This function then signs the eSewa form with the secret
// key, which never leaves the server, and returns the fields for the browser
// to post to eSewa.
//
// Nothing is marked as paid here. A later step (esewa-verify) asks eSewa's
// status API whether the payment really completed before recording anything.
//
// Deploy:  npx supabase functions deploy esewa-initiate --no-verify-jwt
//          (this function checks the guest's login itself with getUser, so
//          the gateway check is not needed; it can reject valid logins on
//          projects that use Supabase's newer API/JWT keys)
// Secrets (Supabase Dashboard -> Edge Functions -> Secrets):
//   ESEWA_PRODUCT_CODE  EPAYTEST while testing
//   ESEWA_SECRET_KEY    eSewa's test key while testing (never put it in code)
//   ESEWA_FORM_URL      https://rc-epay.esewa.com.np/api/epay/main/v2/form while testing
//   SITE_URL            the guest website address, e.g. https://your-site.vercel.app
//   ESEWA_TEST_EMAILS   test mode only: comma-separated Google emails allowed to
//                       make test payments (e.g. your own). Everyone else is
//                       refused while ESEWA_PRODUCT_CODE is EPAYTEST.
// SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are provided automatically.

import { createClient } from "npm:@supabase/supabase-js@2";
import { buildEsewaForm, mayStartPayment } from "../_shared/esewa.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }
  if (req.method !== "POST") {
    return json({ error: "Method not allowed" }, 405);
  }

  try {
    // ---- Configuration (server-side secrets only) ----
    const supabaseUrl = Deno.env.get("SUPABASE_URL");
    const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    const productCode = Deno.env.get("ESEWA_PRODUCT_CODE")?.trim();
    const secretKey = Deno.env.get("ESEWA_SECRET_KEY");
    const formUrl = Deno.env.get("ESEWA_FORM_URL")?.trim();
    const siteUrl = Deno.env.get("SITE_URL")?.trim().replace(/\/+$/, "");

    if (!supabaseUrl || !serviceRoleKey || !productCode || !secretKey || !formUrl || !siteUrl) {
      console.error("esewa-initiate: missing ESEWA_* or SITE_URL secret");
      return json({ error: "Online payment is not set up yet. Please contact us." }, 500);
    }
    if (!/^https:\/\//.test(formUrl) || !/^https?:\/\//.test(siteUrl)) {
      console.error("esewa-initiate: ESEWA_FORM_URL or SITE_URL is not a valid URL");
      return json({ error: "Online payment is not set up yet. Please contact us." }, 500);
    }

    // ---- Who is calling? Must be a signed-in user ----
    const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
    if (!token) return json({ error: "Please sign in with Google to pay" }, 401);

    const admin = createClient(supabaseUrl, serviceRoleKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    const { data: userData, error: userError } = await admin.auth.getUser(token);
    const user = userData?.user;
    if (userError || !user) {
      return json({ error: "Please sign in with Google to pay" }, 401);
    }

    // ---- Test mode: only the owner's test accounts may pay ----
    // With eSewa's public test login anyone could "pay" without real money,
    // so while the product code is EPAYTEST, only ESEWA_TEST_EMAILS may start.
    if (!mayStartPayment(productCode, user.email, Deno.env.get("ESEWA_TEST_EMAILS"))) {
      return json({ error: "Online payment isn't available yet. Please use the eSewa QR code and WhatsApp below." }, 403);
    }

    // ---- Read and check the request ----
    let body: { booking_id?: unknown; option?: unknown };
    try {
      body = await req.json();
    } catch {
      return json({ error: "Invalid request" }, 400);
    }

    const bookingId = typeof body.booking_id === "string" ? body.booking_id : "";
    const option = body.option;
    if (!UUID_RE.test(bookingId)) return json({ error: "Invalid booking" }, 400);
    if (option !== "half" && option !== "full") {
      return json({ error: "Choose 50% or the full amount" }, 400);
    }

    // ---- The database checks ownership + status and decides the amount ----
    const { data, error } = await admin.rpc("esewa_start_payment", {
      p_auth_user_id: user.id,
      p_booking_id: bookingId,
      p_option: option,
      p_product_code: productCode,
    });

    if (error) {
      // Messages raised by esewa_start_payment() are written for guests.
      return json({ error: error.message }, 400);
    }

    const payment = Array.isArray(data) ? data[0] : data;
    if (!payment?.transaction_uuid || payment.amount == null) {
      console.error("esewa-initiate: esewa_start_payment returned no row", data);
      return json({ error: "Couldn't start the payment. Please try again." }, 500);
    }

    // ---- Sign the eSewa form (secret key stays here on the server) ----
    const fields = await buildEsewaForm({
      amount: String(payment.amount),
      transactionUuid: payment.transaction_uuid,
      productCode,
      successUrl: `${siteUrl}/payment/esewa/success`,
      failureUrl: `${siteUrl}/payment/esewa/failure?transaction_uuid=${encodeURIComponent(payment.transaction_uuid)}`,
      secretKey,
    });

    return json({
      form_url: formUrl,
      fields,
      booking_number: payment.booking_number,
    });
  } catch (err) {
    console.error("esewa-initiate: unexpected error", err);
    return json({ error: "Couldn't start the payment. Please try again." }, 500);
  }
});

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}
