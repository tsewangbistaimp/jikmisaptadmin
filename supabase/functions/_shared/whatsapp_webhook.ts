// Rules for Meta's WhatsApp webhook (delivery reports), used by
// supabase/functions/whatsapp-webhook. Kept separate so tests can run them
// against fake reports without a database.
//
// Meta calls the webhook in two ways:
//   GET  once, when you connect it in Meta's dashboard ("verify"): we answer
//        with hub.challenge only if hub.verify_token matches our secret.
//   POST for every event. We check the X-Hub-Signature-256 signature with the
//        App Secret first, then read the delivery "statuses". Incoming guest
//        messages are only passed on (AI assistant, Step 16) when the caller
//        asks for them; whether they are saved or answered is decided by
//        assistant/whatsapp_chat.ts.
//
// Docs: https://developers.facebook.com/docs/whatsapp/cloud-api/webhooks/components
//       https://developers.facebook.com/docs/graph-api/webhooks/getting-started

import { describeMetaError, verifyMetaSignature } from "./whatsapp.ts";
import type { IncomingWhatsApp } from "./assistant/whatsapp_chat.ts";

// ---------------------------------------------------------------------------
// GET: subscription handshake
// ---------------------------------------------------------------------------

/** Returns the challenge to echo back, or null to refuse. */
export function verifySubscription(params: URLSearchParams, expectedToken: string | undefined): string | null {
  const mode = params.get("hub.mode");
  const token = params.get("hub.verify_token") ?? "";
  const challenge = params.get("hub.challenge");
  if (mode !== "subscribe" || !challenge || !expectedToken) return null;
  return constantTimeEqual(token, expectedToken) ? challenge : null;
}

function constantTimeEqual(a: string, b: string): boolean {
  const enc = new TextEncoder();
  const x = enc.encode(a);
  const y = enc.encode(b);
  let diff = x.length ^ y.length;
  for (let i = 0; i < Math.max(x.length, y.length); i++) diff |= (x[i] ?? 0) ^ (y[i] ?? 0);
  return diff === 0;
}

// ---------------------------------------------------------------------------
// POST: delivery reports
// ---------------------------------------------------------------------------

export type DeliveryStatus = "sent" | "delivered" | "read" | "failed";

export interface StatusUpdate {
  messageId: string;
  status: DeliveryStatus;
  /** When Meta says it happened (ISO). */
  at: string;
  errorCode?: number;
}

/** Pulls every delivery report out of a webhook payload. Anything that isn't
 *  a well-formed status (guest messages, other fields) is skipped. */
export function parseStatusUpdates(payload: unknown): StatusUpdate[] {
  const out: StatusUpdate[] = [];
  const p = payload as { object?: unknown; entry?: unknown } | null;
  if (!p || p.object !== "whatsapp_business_account" || !Array.isArray(p.entry)) return out;

  for (const entry of p.entry) {
    const changes = (entry as { changes?: unknown })?.changes;
    if (!Array.isArray(changes)) continue;
    for (const change of changes) {
      const c = change as { field?: unknown; value?: { statuses?: unknown } };
      if (c?.field !== "messages" || !Array.isArray(c.value?.statuses)) continue;
      for (const s of c.value.statuses) {
        const st = s as { id?: unknown; status?: unknown; timestamp?: unknown; errors?: unknown };
        if (typeof st?.id !== "string" || !st.id) continue;
        if (st.status !== "sent" && st.status !== "delivered" && st.status !== "read" && st.status !== "failed") continue;
        const seconds = Number(st.timestamp);
        const at = Number.isFinite(seconds) && seconds > 0 ? new Date(seconds * 1000).toISOString() : new Date().toISOString();
        const firstError = Array.isArray(st.errors) ? (st.errors[0] as { code?: unknown } | undefined) : undefined;
        const errorCode = typeof firstError?.code === "number" ? firstError.code : undefined;
        out.push({ messageId: st.id, status: st.status, at, ...(errorCode !== undefined ? { errorCode } : {}) });
      }
    }
  }
  return out;
}

/** Pulls the guests' messages out of a webhook payload (Step 16). Only
 *  messages sent to OUR number (phoneNumberId) are kept. */
export function parseIncomingMessages(payload: unknown, phoneNumberId: string): IncomingWhatsApp[] {
  const out: IncomingWhatsApp[] = [];
  const p = payload as { object?: unknown; entry?: unknown } | null;
  if (!phoneNumberId || !p || p.object !== "whatsapp_business_account" || !Array.isArray(p.entry)) return out;

  for (const entry of p.entry) {
    const changes = (entry as { changes?: unknown })?.changes;
    if (!Array.isArray(changes)) continue;
    for (const change of changes) {
      const c = change as { field?: unknown; value?: { messages?: unknown; metadata?: { phone_number_id?: unknown } } };
      if (c?.field !== "messages" || !Array.isArray(c.value?.messages)) continue;
      if (String(c.value?.metadata?.phone_number_id ?? "") !== phoneNumberId) continue;
      for (const m of c.value.messages) {
        const msg = m as { from?: unknown; id?: unknown; type?: unknown; timestamp?: unknown; text?: { body?: unknown }; audio?: { id?: unknown } };
        if (typeof msg?.from !== "string" || typeof msg.id !== "string" || typeof msg.type !== "string") continue;
        // Meta's own notices (e.g. "unsupported") and reactions are skipped.
        if (msg.type === "reaction" || msg.type === "unsupported" || msg.type === "system") continue;
        const seconds = Number(msg.timestamp);
        out.push({
          from: msg.from,
          messageId: msg.id,
          type: msg.type,
          ...(msg.type === "text" && typeof msg.text?.body === "string" ? { text: msg.text.body } : {}),
          ...(msg.type === "audio" && typeof msg.audio?.id === "string" ? { audioId: msg.audio.id } : {}),
          ...(Number.isFinite(seconds) && seconds > 0 ? { timestamp: seconds } : {}),
        });
      }
    }
  }
  return out;
}

export interface StatusPatch {
  delivery_status: DeliveryStatus;
  delivered_at?: string;
  read_at?: string;
  status?: "failed";
  failure_reason?: string;
}

/** What to write, and which CURRENT delivery_status values may be replaced.
 *  The order only moves forward: (none) -> sent -> delivered -> read, so a
 *  late "delivered" can never overwrite "read". "failed" can replace
 *  anything except "read" (a read message was clearly delivered). */
export function planStatusUpdate(u: StatusUpdate): { patch: StatusPatch; allowedFrom: (DeliveryStatus | null)[] } {
  switch (u.status) {
    case "sent":
      return { patch: { delivery_status: "sent" }, allowedFrom: [null] };
    case "delivered":
      return { patch: { delivery_status: "delivered", delivered_at: u.at }, allowedFrom: [null, "sent"] };
    case "read":
      return { patch: { delivery_status: "read", read_at: u.at }, allowedFrom: [null, "sent", "delivered"] };
    case "failed":
      return {
        patch: {
          delivery_status: "failed",
          status: "failed",
          failure_reason: u.errorCode !== undefined
            ? describeMetaError({ error: { code: u.errorCode } }).message
            : "WhatsApp could not deliver the message.",
        },
        allowedFrom: [null, "sent", "delivered"],
      };
  }
}

export interface WebhookRepo {
  /** Updates the notification_log row with this whatsapp_message_id, only if
   *  its current delivery_status is one of allowedFrom. */
  applyStatus(messageId: string, patch: StatusPatch, allowedFrom: (DeliveryStatus | null)[]): Promise<void>;
}

/** Handles one POST from Meta. Returns the HTTP status to answer with.
 *  Meta retries anything that isn't 200, so once the signature is valid we
 *  always answer 200, even if one update could not be saved. */
export async function handleWebhookPost(
  rawBody: string,
  signatureHeader: string | null,
  appSecret: string,
  repo: WebhookRepo,
  /** Step 16: gets the payload after the signature check, to pick out guest messages. */
  onVerifiedPayload?: (payload: unknown) => void,
): Promise<{ status: number; applied: number }> {
  if (!(await verifyMetaSignature(rawBody, signatureHeader, appSecret))) return { status: 401, applied: 0 };

  let payload: unknown;
  try {
    payload = JSON.parse(rawBody);
  } catch {
    return { status: 400, applied: 0 };
  }

  if (onVerifiedPayload) {
    try {
      onVerifiedPayload(payload);
    } catch {
      console.error("whatsapp-webhook: could not read guest messages");
    }
  }

  let applied = 0;
  for (const update of parseStatusUpdates(payload)) {
    const { patch, allowedFrom } = planStatusUpdate(update);
    try {
      await repo.applyStatus(update.messageId, patch, allowedFrom);
      applied++;
    } catch {
      console.error("whatsapp-webhook: could not save a delivery update");
    }
  }
  return { status: 200, applied };
}
