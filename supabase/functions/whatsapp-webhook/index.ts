// Supabase Edge Function: whatsapp-webhook
//
// Receives Meta's WhatsApp delivery reports (sent / delivered / read /
// failed) and saves them on the matching notification_log row, so staff can
// see what happened to each message. The rules live in
// ../_shared/whatsapp_webhook.ts.
//
// AI assistant, Step 16: guest messages are saved in the chat first. If that
// fails, Meta gets an error and sends the message again later, so no message
// is lost. Once saved, Meta gets its "ok" straight away, and Jikmis Assistant
// (../_shared/assistant/whatsapp_chat.ts) answers in the background. While the
// "WhatsApp AI" switch on the AI Settings page is off, messages are only saved
// and marked "Needs you" for reception. Voice messages are also fetched from
// WhatsApp and kept in a private folder (../_shared/whatsapp_audio.ts).
//
// Security:
//   - GET (connecting the webhook in Meta): answered only when Meta sends
//     the same verify token we saved as WHATSAPP_WEBHOOK_VERIFY_TOKEN.
//   - POST (every report): refused with 401 unless the X-Hub-Signature-256
//     signature matches META_APP_SECRET. Meta can't send a Supabase login,
//     so this signature IS the login check.
//   - Only rows that already have a matching whatsapp_message_id are touched.
//
// Deploy:  npx supabase functions deploy whatsapp-webhook --no-verify-jwt
//          (--no-verify-jwt: Meta calls it without a Supabase login)
// Secrets: META_APP_SECRET, WHATSAPP_WEBHOOK_VERIFY_TOKEN (added in Stage 3)
//          Step 16 also uses the existing WHATSAPP_ACCESS_TOKEN,
//          WHATSAPP_PHONE_NUMBER_ID, WHATSAPP_API_VERSION and ANTHROPIC_API_KEY.
//          VAPID_PUBLIC_KEY and VAPID_PRIVATE_KEY: alerts on staff phones
//          (../_shared/guest_alerts.ts).
// Meta setup: App dashboard -> WhatsApp -> Configuration -> Webhook
//   Callback URL: https://<project-ref>.supabase.co/functions/v1/whatsapp-webhook
//   Verify token: the same value as WHATSAPP_WEBHOOK_VERIFY_TOKEN
//   Webhook fields: subscribe to "messages"

import { createClient, type SupabaseClient } from "npm:@supabase/supabase-js@2";
import { createAnthropicClient } from "../_shared/assistant/anthropic.ts";
import { supabaseChatRepo } from "../_shared/assistant/repo.ts";
import { timeAi, timingLine } from "../_shared/assistant/timing.ts";
import {
  answerWhatsAppMessage,
  deliverWhatsAppReply,
  type IncomingWhatsApp,
  isAudio,
  type ReceivedWhatsApp,
  receiveWhatsAppMessage,
  type WhatsAppChatRepo,
  type WhatsAppSender,
} from "../_shared/assistant/whatsapp_chat.ts";
import { alertDeps, alertStaff } from "../_shared/guest_alerts.ts";
import { createWhatsAppClient, readWhatsAppConfig, type SendResult } from "../_shared/whatsapp.ts";
import { keepGuestAudio } from "../_shared/whatsapp_audio.ts";
import { applyChatStatus, saveSendOutcome, type SendOutcome } from "../_shared/whatsapp_delivery.ts";
import {
  type DeliveryStatus,
  handleWebhookPost,
  parseIncomingMessages,
  type StatusPatch,
  verifySubscription,
  type WebhookRepo,
} from "../_shared/whatsapp_webhook.ts";

Deno.serve(async (req: Request) => {
  const startedMs = Date.now();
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
    let allSaved = true;
    if (incoming.length > 0) {
      const repo = supabaseChatRepo(db);
      const received: ReceivedWhatsApp[] = [];
      for (const message of incoming) {
        try {
          const r = await receiveWhatsAppMessage(message, { repo });
          if (typeof r !== "string") received.push(r);
        } catch (err) {
          allSaved = false;
          console.error("whatsapp-webhook: could not save a guest message:", err instanceof Error ? err.message : typeof err);
        }
      }
      // Answer Meta now; the AI can take a few seconds.
      if (received.length > 0) {
        await inBackground(Promise.all([
          answerGuests(received, repo, db, startedMs),
          ...received.map((m) => alertStaff(m.conversation.id, m.text, alertDeps(db))),
          ...received.filter((m) => isAudio(m.input)).map((m) => keepAudio(m, db)),
        ]));
      }
    }
    // Anything but 200 makes Meta send it again. What was saved is not saved twice.
    if (result.status === 200 && !allSaved) return new Response("Not saved", { status: 500 });
    return new Response(result.status === 200 ? "ok" : "refused", { status: result.status });
  } catch (err) {
    console.error("whatsapp-webhook failure:", err instanceof Error ? err.name : typeof err);
    return new Response("Error", { status: 500 });
  }
});

/** Lets the work finish after Meta got its answer. */
async function inBackground(work: Promise<unknown>): Promise<void> {
  // deno-lint-ignore no-explicit-any
  const runtime = (globalThis as any).EdgeRuntime;
  if (runtime?.waitUntil) runtime.waitUntil(work);
  else await work;
}

/** Keeps the recording of a voice message, so staff can play it. */
async function keepAudio(message: ReceivedWhatsApp, db: SupabaseClient): Promise<void> {
  try {
    const client = createWhatsAppClient(readWhatsAppConfig());
    await keepGuestAudio(message.input.audioId, message.conversation.id, {
      download: (id, maxBytes) => client.downloadMedia(id, maxBytes),
      upload: async (path, bytes, type) => {
        const { error } = await db.storage.from("chat-audio").upload(path, bytes, { contentType: type });
        if (error) throw new Error("could not store the file");
      },
      save: async (record) => {
        const { error } = await db.from("ai_messages").update(record).eq("whatsapp_message_id", message.input.messageId);
        if (error) throw new Error("could not update the message");
      },
    });
  } catch (err) {
    console.error("whatsapp-audio failure:", err instanceof Error ? err.message : typeof err);
  }
}

/** Step 16: lets Jikmis Assistant answer each saved message, one by one. */
async function answerGuests(
  messages: ReceivedWhatsApp[],
  repo: WhatsAppChatRepo,
  db: SupabaseClient,
  startedMs: number,
): Promise<void> {
  const askReception = (m: ReceivedWhatsApp) =>
    repo.markNeedsHuman(m.conversation.id).catch(() => console.error("whatsapp-ai: could not mark the chat"));
  const apiKey = Deno.env.get("ANTHROPIC_API_KEY")?.trim();
  let client: ReturnType<typeof createWhatsAppClient>;
  try {
    client = createWhatsAppClient(readWhatsAppConfig());
    if (!apiKey) throw new Error("missing ANTHROPIC_API_KEY");
  } catch (err) {
    console.error("whatsapp-ai:", err instanceof Error ? err.message : "WhatsApp is not configured");
    await Promise.all(messages.map(askReception));
    return;
  }
  const sender: WhatsAppSender = {
    sendText: async (to, body) => toSendOk(await client.sendText(to, body)),
    sendVideoLink: async (to, link, caption) => toSendOk(await client.sendVideoLink(to, link, caption)),
    sendDocumentLink: async (to, link, filename, caption) =>
      toSendOk(await client.sendDocumentLink(to, link, filename, caption)),
  };
  const ai = createAnthropicClient(apiKey);
  for (const message of messages) {
    try {
      const timer = timeAi(ai);
      const outcome = await answerWhatsAppMessage(message, {
        repo,
        ai: timer.ai,
        onAnswering: async () => {
          const r = await client.showTyping(message.input.messageId);
          if (!r.ok) throw new Error(r.error.message);
        },
      });
      const answeredMs = Date.now();
      if (outcome.reply || outcome.media.length > 0) {
        await deliverWhatsAppReply(message.input.from, outcome, sender, async (r) => {
          await Promise.all([
            outcome.replyId ? saveSendOutcome(db, outcome.replyId, r) : null,
            r.ok ? null : askReception(message),
          ]);
        });
      }
      console.log(timingLine({
        status: outcome.status,
        sentAt: message.input.timestamp,
        startedMs,
        answeredMs,
        finishedMs: Date.now(),
        ai: timer.spent(),
        region: Deno.env.get("SB_REGION"),
      }));
    } catch (err) {
      console.error("whatsapp-ai failure:", err instanceof Error ? err.message : typeof err);
      await askReception(message);
    }
    startedMs = Date.now();
  }
}

function toSendOk(r: SendResult): SendOutcome {
  return r.ok ? { ok: true as const, messageId: r.messageId } : { ok: false as const, error: r.error.message };
}

/** How long to wait when a report arrives before the message's id is saved. */
const EARLY_REPORT_MS = 3_000;

function supabaseRepo(db: SupabaseClient): WebhookRepo {
  return {
    async applyStatus(messageId: string, patch: StatusPatch, allowedFrom: (DeliveryStatus | null)[]) {
      const values = allowedFrom.filter((v): v is DeliveryStatus => v !== null);
      const filters = [
        ...(allowedFrom.includes(null) ? ["delivery_status.is.null"] : []),
        ...(values.length > 0 ? [`delivery_status.in.(${values.join(",")})`] : []),
      ];
      const [{ data, error }, inChat] = await Promise.all([
        db
          .from("notification_log")
          .update(patch)
          .eq("whatsapp_message_id", messageId)
          .or(filters.join(","))
          .select("id"),
        applyChatStatus(db, messageId, patch, allowedFrom),
      ]);
      if (error) throw new Error("update failed");
      if (inChat || (data ?? []).length > 0) return;
      // Nothing matched. WhatsApp can be faster than our own saving, so look
      // once more a little later ("sent" is saved by us anyway).
      if (patch.delivery_status === "sent") return;
      const again = async () => {
        await new Promise((done) => setTimeout(done, EARLY_REPORT_MS));
        await applyChatStatus(db, messageId, patch, allowedFrom);
      };
      await inBackground(again().catch(() => console.error("whatsapp-webhook: could not save a delivery update")));
    },
  };
}
