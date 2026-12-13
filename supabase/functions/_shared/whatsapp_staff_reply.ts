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
//   4. Save the reply with the same database function as website chats
//      (staff_send_chat_message, which checks staff again), then send it.
//   5. If WhatsApp refuses it, a note "Not delivered on WhatsApp" is added
//      to the chat and staff see why.

export const WHATSAPP_WINDOW_MS = 24 * 60 * 60 * 1000;
export const MAX_STAFF_REPLY_CHARS = 2000;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface StaffChatInfo {
  channel: "website" | "whatsapp";
  whatsapp_phone: string | null;
  mode: "ai" | "human" | "closed";
}

export interface StaffReplyRepo {
  /** Read as the logged-in staff member: null if not found or not staff. */
  chatInfo(conversationId: string): Promise<StaffChatInfo | null>;
  /** When the guest last wrote (ISO), or null. */
  lastGuestMessageAt(conversationId: string): Promise<string | null>;
  /** staff_send_chat_message, run as the logged-in staff member. */
  saveStaffReply(conversationId: string, text: string): Promise<{ ok: true } | { ok: false; error: string }>;
  /** Adds a system note to the chat (server only). */
  addNote(conversationId: string, note: string): Promise<void>;
}

export type StaffSend = (to: string, body: string) => Promise<{ ok: true } | { ok: false; error: string }>;

export interface StaffReplyResult {
  status: number;
  error?: string;
}

export async function handleStaffWhatsAppReply(
  input: { conversation_id?: unknown; text?: unknown },
  repo: StaffReplyRepo,
  send: StaffSend,
  now: Date = new Date(),
): Promise<StaffReplyResult> {
  const id = typeof input.conversation_id === "string" ? input.conversation_id : "";
  const text = typeof input.text === "string" ? input.text.trim() : "";
  if (!UUID_RE.test(id)) return { status: 400, error: "Invalid chat." };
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

  const saved = await repo.saveStaffReply(id, text);
  if (!saved.ok) return { status: 403, error: saved.error };

  const sent = await send(chat.whatsapp_phone, text);
  if (!sent.ok) {
    await repo.addNote(id, `Not delivered on WhatsApp: ${sent.error}`.slice(0, 500)).catch(() => {});
    return { status: 502, error: `Saved, but WhatsApp did not deliver it: ${sent.error}` };
  }
  return { status: 200 };
}
