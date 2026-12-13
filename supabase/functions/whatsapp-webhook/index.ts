// Supabase Edge Function: whatsapp-webhook
//
// Receives Meta's WhatsApp delivery reports (sent / delivered / read /
// failed) and saves them on the matching notification_log row, so staff can
// see what happened to each message. The rules live in
// ../_shared/whatsapp_webhook.ts.
//
// Security:
//   - GET (connecting the webhook in Meta): answered only when Meta sends
//     the same verify token we saved as WHATSAPP_WEBHOOK_VERIFY_TOKEN.
//   - POST (every report): refused with 401 unless the X-Hub-Signature-256
//     signature matches META_APP_SECRET. Meta can't send a Supabase login,
//     so this signature IS the login check.
//   - Guest replies are ignored; nothing about them is stored.
//   - Only rows that already have a matching whatsapp_message_id are touched.
//
// Deploy:  npx supabase functions deploy whatsapp-webhook --no-verify-jwt
//          (--no-verify-jwt: Meta calls it without a Supabase login)
// Secrets: META_APP_SECRET, WHATSAPP_WEBHOOK_VERIFY_TOKEN (added in Stage 3)
// Meta setup: App dashboard -> WhatsApp -> Configuration -> Webhook
//   Callback URL: https://<project-ref>.supabase.co/functions/v1/whatsapp-webhook
//   Verify token: the same value as WHATSAPP_WEBHOOK_VERIFY_TOKEN
//   Webhook fields: subscribe to "messages"

import { createClient, type SupabaseClient } from "npm:@supabase/supabase-js@2";
import {
  type DeliveryStatus,
  handleWebhookPost,
  type StatusPatch,
  verifySubscription,
  type WebhookRepo,
} from "../_shared/whatsapp_webhook.ts";

Deno.serve(async (req: Request) => {
  try {
    if (req.method === "GET") {
      const challenge = verifySubscription(new URL(req.url).searchParams, Deno.env.get("WHATSAPP_WEBHOOK_VERIFY_TOKEN"));
      return challenge === null
        ? new Response("Forbidden", { status: 403 })
        : new Response(challenge, { status: 200, headers: { "Content-Type": "text/plain" } });
    }

    if (req.method !== "POST") return new Response("Method not allowed", { status: 405 });

    const appSecret = Deno.env.get("META_APP_SECRET");
    const supabaseUrl = Deno.env.get("SUPABASE_URL");
    const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    if (!appSecret || !supabaseUrl || !serviceRoleKey) {
      console.error("whatsapp-webhook: missing META_APP_SECRET or Supabase settings");
      return new Response("Not configured", { status: 500 });
    }

    // The signature is made over the exact bytes Meta sent, so read the raw
    // text first and only parse it after the check.
    const rawBody = await req.text();
    const db = createClient(supabaseUrl, serviceRoleKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const result = await handleWebhookPost(rawBody, req.headers.get("X-Hub-Signature-256"), appSecret, supabaseRepo(db));
    return new Response(result.status === 200 ? "ok" : "refused", { status: result.status });
  } catch (err) {
    console.error("whatsapp-webhook failure:", err instanceof Error ? err.name : typeof err);
    return new Response("Error", { status: 500 });
  }
});

function supabaseRepo(db: SupabaseClient): WebhookRepo {
  return {
    async applyStatus(messageId: string, patch: StatusPatch, allowedFrom: (DeliveryStatus | null)[]) {
      const values = allowedFrom.filter((v): v is DeliveryStatus => v !== null);
      const filters = [
        ...(allowedFrom.includes(null) ? ["delivery_status.is.null"] : []),
        ...(values.length > 0 ? [`delivery_status.in.(${values.join(",")})`] : []),
      ];
      const { error } = await db
        .from("notification_log")
        .update(patch)
        .eq("whatsapp_message_id", messageId)
        .or(filters.join(","));
      if (error) throw new Error("update failed");
    },
  };
}
