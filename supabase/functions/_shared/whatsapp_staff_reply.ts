// Reception replies to a WhatsApp chat from the AI Chats page
// (AI assistant, Step 16). Used by supabase/functions/whatsapp-staff-reply.
//
// The rules, in order:
//   1. The chat must be one the staff member can see (the database only
//      shows chats to active staff) and must be a WhatsApp chat.
//   2. Reception must have taken the chat over first.
//   3. WhatsApp only allows free replies within 24 hours of the guest's last
//      message. After that, refuse with plain words (no template exists
//      for this).
//   4. Save the reply (staff_send_whatsapp_message, which checks staff
//      again), then send it. The page gives every reply its own key: if the
//      same key comes twice, the reply is not sent again.
//   5. Save what happened. The page shows it as ticks, or as "Not delivered"
//      with the reason.

import type { SendOutcome } from "./whatsapp_delivery.ts";

export const WHATSAPP_WINDOW_MS = 24 * 60 * 60 * 1000;
export const MAX_STAFF_REPLY_CHARS = 2000;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface StaffChatInfo {
  channel: "website" | "whatsapp";
  whatsapp_phone: string | null;
  mode: "ai" | "human" | "closed";
}

/** A saved reply. isNew is false if this key was used before. */
export interface SavedReply {
  messageId: string;
  isNew: boolean;
  status: string | null;
  error: string | null;
}

export interface StaffReplyRepo {
  /** Read as the logged-in staff member: null if not found or not staff. */
  chatInfo(conversationId: string): Promise<StaffChatInfo | null>;
  /** When the guest last wrote (ISO), or null. */
  lastGuestMessageAt(conversationId: string): Promise<string | null>;
  /** staff_send_whatsapp_message, run as the logged-in staff member. */
  saveStaffReply(
    conversationId: string,
    text: string,
    clientId: string,
  ): Promise<{ ok: true; reply: SavedReply } | { ok: false; error: string }>;
  /** Saves how sending went (server only). */
  saveOutcome(messageId: string, outcome: SendOutcome): Promise<void>;
}

/** messageId is the saved reply (ai_messages.id). */
export type StaffSend = (to: string, body: string, messageId: string) => Promise<SendOutcome>;

export interface StaffReplyResult {
  status: number;
  error?: string;
}

export async function handleStaffWhatsAppReply(
  input: { conversation_id?: unknown; text?: unknown; client_id?: unknown },
  repo: StaffReplyRepo,
  send: StaffSend,
  now: Date = new Date(),
): Promise<StaffReplyResult> {
  const id = typeof input.conversation_id === "string" ? input.conversation_id : "";
  const text = typeof input.text === "string" ? input.text.trim() : "";
  // A page opened before this update sends no key.
  const clientId = input.client_id === undefined ? crypto.randomUUID() : input.client_id;
  if (!UUID_RE.test(id)) return { status: 400, error: "Invalid chat." };
  if (typeof clientId !== "string" || !UUID_RE.test(clientId)) return { status: 400, error: "Invalid reply." };
  if (!text) return { status: 400, error: "Please type a reply." };
  if (text.length > MAX_STAFF_REPLY_CHARS) {
    return { status: 400, error: `Please keep the reply under ${MAX_STAFF_REPLY_CHARS} characters.` };
  }

  const chat = await repo.chatInfo(id);
  if (!chat) return { status: 404, error: "Chat not found." };
  if (chat.channel !== "whatsapp" || !chat.whatsapp_phone) return { status: 400, error: "This is not a WhatsApp chat." };
  if (chat.mode !== "human") return { status: 409, error: "Press Take over before replying." };

  const last = await repo.lastGuestMessageAt(id);
  if (!last || now.getTime() - new Date(last).getTime() > WHATSAPP_WINDOW_MS) {
    return {
      status: 409,
      error: "WhatsApp only allows replies within 24 hours of the guest's last message. " +
        "Please call the guest, or wait for them to message again.",
    };
  }

  const saved = await repo.saveStaffReply(id, text, clientId);
  if (!saved.ok) return { status: 403, error: saved.error };
  const { reply } = saved;
  if (!reply.isNew) {
    if (reply.status === "failed") return { status: 502, error: notDelivered(reply.error ?? "unknown reason") };
    if (reply.status === "sending") {
      return { status: 409, error: "This reply is already being sent. Look at its ticks in the chat before you send it again." };
    }
    return { status: 200 };
  }

  const sent = await send(chat.whatsapp_phone, text, reply.messageId);
  await repo.saveOutcome(reply.messageId, sent).catch((err) =>
    console.error("whatsapp-staff-reply: could not save the status:", err instanceof Error ? err.message : err)
  );
  if (!sent.ok) return { status: 502, error: notDelivered(sent.error) };
  return { status: 200 };
}

const notDelivered = (reason: string) => `Saved, but WhatsApp did not deliver it: ${reason}`;
