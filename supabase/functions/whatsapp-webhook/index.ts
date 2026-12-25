// Supabase Edge Function: whatsapp-webhook
//
// Receives Meta's WhatsApp delivery reports (sent / delivered / read /
// failed) and saves them on the matching notification_log row, so staff can
// see what happened to each message. The rules live in
// ../_shared/whatsapp_webhook.ts.
//
// AI assistant, Step 16: guest messages are passed to Jikmis Assistant
// (../_shared/assistant/whatsapp_chat.ts), which answers on WhatsApp only
// while the "WhatsApp AI" switch on the AI Settings page is ON. When it is
// off, guest messages are ignored exactly as before. Meta gets its "ok"
// straight away; the AI reply is made and sent in the background.
//
// Security:
//   - GET (connecting the webhook in Meta): answered only when Meta sends
//     the same verify token we saved as WHATSAPP_WEBHOOK_VERIFY_TOKEN.
//   - POST (every report): refused with 401 unless the X-Hub-Signature-256
//     signature matches META_APP_SECRET. Meta can't send a Supabase login,
//     so this signature IS the login check.
//   - Guest messages: only handled when the WhatsApp AI switch is ON.
//   - Only rows that already have a matching whatsapp_message_id are touched.
//
// Deploy:  npx supabase functions deploy whatsapp-webhook --no-verify-jwt
//          (--no-verify-jwt: Meta calls it without a Supabase login)
// Secrets: META_APP_SECRET, WHATSAPP_WEBHOOK_VERIFY_TOKEN (added in Stage 3)
//          Step 16 also uses the existing WHATSAPP_ACCESS_TOKEN,
//          WHATSAPP_PHONE_NUMBER_ID, WHATSAPP_API_VERSION and ANTHROPIC_API_KEY.
// Meta setup: App dashboard -> WhatsApp -> Configuration -> Webhook
//   Callback URL: https://<project-ref>.supabase.co/functions/v1/whatsapp-webhook
//   Verify token: the same value as WHATSAPP_WEBHOOK_VERIFY_TOKEN
//   Webhook fields: subscribe to "messages"

import { createClient, type SupabaseClient } from "npm:@supabase/supabase-js@2";
import { createAnthropicClient } from "../_shared/assistant/anthropic.ts";
import { supabaseChatRepo } from "../_shared/assistant/repo.ts";
import { timeAi, timingLine } from "../_shared/assistant/timing.ts";
import { deliverWhatsAppReply, handleWhatsAppMessage, type IncomingWhatsApp } from "../_shared/assistant/whatsapp_chat.ts";
import { createWhatsAppClient, readWhatsAppConfig } from "../_shared/whatsapp.ts";
import {
  type DeliveryStatus,
  handleWebhookPost,
  parseIncomingMessages,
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
    const phoneNumberId = Deno.env.get("WHATSAPP_PHONE_NUMBER_ID")?.trim() ?? "";
    let incoming: IncomingWhatsApp[] = [];
    const result = await handleWebhookPost(
      rawBody,
      req.headers.get("X-Hub-Signature-256"),
      appSecret,
      supabaseRepo(db),
      (payload) => {
        incoming = parseIncomingMessages(payload, phoneNumberId);
      },
    );
    if (incoming.length > 0) {
      // Answer Meta now; the AI can take a few seconds.
      const work = answerGuests(incoming, db);
      // deno-lint-ignore no-explicit-any
      const runtime = (globalThis as any).EdgeRuntime;
      if (runtime?.waitUntil) runtime.waitUntil(work);
      else await work;
    }
    return new Response(result.status === 200 ? "ok" : "refused", { status: result.status });
  } catch (err) {
    console.error("whatsapp-webhook failure:", err instanceof Error ? err.name : typeof err);
    return new Response("Error", { status: 500 });
  }
});

/** Step 16: lets Jikmis Assistant answer each guest message, one by one. */
async function answerGuests(messages: IncomingWhatsApp[], db: SupabaseClient): Promise<void> {
  let startedMs = Date.now();
  const apiKey = Deno.env.get("ANTHROPIC_API_KEY")?.trim();
  let sender;
  let client: ReturnType<typeof createWhatsAppClient>;
  try {
    client = createWhatsAppClient(readWhatsAppConfig());
    sender = {
      sendText: async (to: string, body: string) => toSendOk(await client.sendText(to, body)),
      sendVideoLink: async (to: string, link: string, caption: string) =>
        toSendOk(await client.sendVideoLink(to, link, caption)),
      sendDocumentLink: async (to: string, link: string, filename: string, caption: string) =>
        toSendOk(await client.sendDocumentLink(to, link, filename, caption)),
    };
  } catch (err) {
    console.error("whatsapp-ai:", err instanceof Error ? err.message : "WhatsApp is not configured");
    return;
  }
  if (!apiKey) {
    console.error("whatsapp-ai: missing ANTHROPIC_API_KEY");
    return;
  }
  const repo = supabaseChatRepo(db);
  const ai = createAnthropicClient(apiKey);
  for (const message of messages) {
    try {
      const timer = timeAi(ai);
      const outcome = await handleWhatsAppMessage(message, {
        repo,
        ai: timer.ai,
        onAnswering: async () => {
          const r = await client.showTyping(message.messageId);
          if (!r.ok) throw new Error(r.error.message);
        },
      });
      const answeredMs = Date.now();
      if (outcome.reply || outcome.media.length > 0) await deliverWhatsAppReply(message.from, outcome, sender);
      console.log(timingLine({
        status: outcome.status,
        sentAt: message.timestamp,
        startedMs,
        answeredMs,
        finishedMs: Date.now(),
        ai: timer.spent(),
        region: Deno.env.get("SB_REGION"),
      }));
    } catch (err) {
      console.error("whatsapp-ai failure:", err instanceof Error ? err.message : typeof err);
    }
    startedMs = Date.now();
  }
}

function toSendOk(r: { ok: true } | { ok: false; error: { message: string } }) {
  return r.ok ? { ok: true as const } : { ok: false as const, error: r.error.message };
}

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
