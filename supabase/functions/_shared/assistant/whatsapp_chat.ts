// Jikmis Assistant on WhatsApp (AI assistant, Step 16).
//
// handleWhatsAppMessage() takes one guest message that Meta's webhook
// delivered and decides what to answer, in this order:
//   1. Is the WhatsApp AI switched ON (ai_settings.whatsapp_enabled)? If not,
//      do nothing at all: nothing is saved or sent, exactly as before.
//   2. Find the guest's open WhatsApp chat (by phone number) or start one.
//   3. Save the message with WhatsApp's own message id. If Meta sent the
//      same message twice, stop here (it is answered only once).
//   4. Reception has taken over: stay quiet, mark "Needs reception".
//   5. A message older than 15 minutes (Meta retried late): don't answer
//      with the AI, mark "Needs reception".
//   6. A photo, voice note, etc.: a fixed "text only, please" reply.
//   7. The main AI switch is off, too many messages, or the monthly budget
//      is used up: a fixed reply (or none), and reception is asked to help.
//   8. Otherwise the same AI as the website chat answers (chat.ts), with
//      the same tools, knowledge, night mode and budget.
// Fixed replies are written by us, never by the AI, and are saved in the
// chat so reception sees them on the AI Chats page.
//
// deliverWhatsAppReply() then sends the reply, and any room video or PDF
// the AI chose, through the WhatsApp Cloud API. Guests message first, so
// these are free-form replies inside Meta's 24-hour window: no template.

import {
  type AiSettings,
  type ChatDeps,
  type ChatRepo,
  type Conversation,
  generateReply,
  loadReplyContext,
  MAX_GUEST_MESSAGES_PER_HOUR,
  MAX_MESSAGE_CHARS,
  MAX_NEW_CHATS_PER_HOUR,
  nepalMonthStartIso,
} from "./chat.ts";
import { isKnownModel } from "./cost.ts";
import type { MediaAttachment } from "./media.ts";

const HOUR_MS = 60 * 60 * 1000;
/** Older messages are not answered by the AI (Meta can retry for hours). */
export const MAX_MESSAGE_AGE_MS = 15 * 60 * 1000;
/** WhatsApp text messages can be at most 4096 characters. */
export const MAX_WHATSAPP_TEXT = 4000;

export const WHATSAPP_REPLIES = {
  off: "Sorry, our assistant can't answer right now. A receptionist will reply to you here as soon as possible.",
  paused: "Sorry, our assistant is taking a short break. A receptionist will reply to you here as soon as possible.",
  error: "Sorry, I'm having trouble answering right now. A receptionist will reply to you here as soon as possible.",
  unsupported: "Sorry, I can only read text messages. Please type your question.",
} as const;

/** One guest message from the webhook. */
export interface IncomingWhatsApp {
  /** The guest's number, digits only (e.g. 9779812345678). */
  from: string;
  /** WhatsApp's id for this message. */
  messageId: string;
  /** "text", "image", "audio", ... */
  type: string;
  text?: string;
  /** When the guest sent it (Unix seconds, from Meta). */
  timestamp?: number;
}

export interface WhatsAppChatRepo extends ChatRepo {
  /** The guest's open (not closed) WhatsApp chat. */
  findWhatsAppConversation(phone: string): Promise<Conversation | null>;
  /** Starts a chat for this number. If one was just started by another
   *  message, returns that one instead. */
  createWhatsAppConversation(phone: string): Promise<Conversation>;
  countNewWhatsAppConversationsSince(sinceIso: string): Promise<number>;
  /** Saves the guest's message. false if this WhatsApp message id was already saved. */
  saveWhatsAppGuestMessage(conversationId: string, content: string, whatsappMessageId: string): Promise<boolean>;
}

export type WhatsAppStatus =
  | "ignored"
  | "duplicate"
  | "busy"
  | "human"
  | "stale"
  | "unsupported"
  | "off"
  | "limited"
  | "paused"
  | "error"
  | "ok";

export interface WhatsAppOutcome {
  status: WhatsAppStatus;
  /** Text to send to the guest, or null to send nothing. */
  reply: string | null;
  media: MediaAttachment[];
}

const PHONE_RE = /^[0-9]{8,15}$/;

const TYPE_WORDS: Record<string, string> = {
  image: "photo",
  audio: "voice message",
  video: "video",
  document: "file",
  sticker: "sticker",
  location: "location",
  contacts: "contact",
};

function nothing(status: WhatsAppStatus): WhatsAppOutcome {
  return { status, reply: null, media: [] };
}

export async function handleWhatsAppMessage(
  input: IncomingWhatsApp,
  deps: ChatDeps & {
    repo: WhatsAppChatRepo;
    /** Called when the AI starts on an answer: shows the guest blue ticks and
     *  "typing…". The answer never waits for it. */
    onAnswering?: () => Promise<unknown>;
  },
): Promise<WhatsAppOutcome> {
  const now = deps.now ?? (() => new Date());
  const { repo } = deps;

  // 1. Only when the WhatsApp AI is switched on.
  // Database requests that don't need each other's answers run together
  // everywhere below, so the guest waits once instead of once per request.
  if (!PHONE_RE.test(input.from) || !input.messageId || input.messageId.length > 200) return nothing("ignored");
  const [settings, found]: [AiSettings | null, Conversation | null] = await Promise.all([
    repo.getSettings(),
    repo.findWhatsAppConversation(input.from),
  ]);
  if (!settings || settings.whatsapp_enabled !== true) return nothing("ignored");

  let text = "";
  let unsupported = false;
  if (input.type === "text") {
    text = (input.text ?? "").trim().slice(0, MAX_MESSAGE_CHARS);
    if (!text) return nothing("ignored");
  } else {
    unsupported = true;
    text = `(The guest sent a ${TYPE_WORDS[input.type] ?? "message"} that the assistant can't read.)`;
  }

  const hourAgo = new Date(now().getTime() - HOUR_MS).toISOString();

  // 2. The guest's chat.
  let conversation = found;
  if (!conversation) {
    if ((await repo.countNewWhatsAppConversationsSince(hourAgo)) >= MAX_NEW_CHATS_PER_HOUR) return nothing("busy");
    conversation = await repo.createWhatsAppConversation(input.from);
  }
  const chatId = conversation.id;

  // 3. Save once.
  if (!(await repo.saveWhatsAppGuestMessage(chatId, text, input.messageId))) return nothing("duplicate");

  const askReception = () =>
    repo.markNeedsHuman(chatId).catch((err) =>
      console.error("whatsapp-ai: could not mark the chat:", err instanceof Error ? err.message : err)
    );
  const fixed = async (status: WhatsAppStatus, reply: string, needsHuman: boolean): Promise<WhatsAppOutcome> => {
    if (needsHuman) await askReception();
    await repo.saveMessage(chatId, "assistant", reply);
    await repo.touchConversation(chatId);
    return { status, reply, media: [] };
  };

  // 4. Reception is handling this chat.
  if (conversation.mode !== "ai") {
    await Promise.all([repo.touchConversation(chatId), askReception()]);
    return nothing("human");
  }

  // 5. Too old to answer automatically.
  const sentAt = typeof input.timestamp === "number" && input.timestamp > 0 ? input.timestamp * 1000 : now().getTime();
  if (now().getTime() - sentAt > MAX_MESSAGE_AGE_MS) {
    await Promise.all([repo.touchConversation(chatId), askReception()]);
    return nothing("stale");
  }

  // 6. Not text.
  if (unsupported) return await fixed("unsupported", WHATSAPP_REPLIES.unsupported, false);

  // 7. Main switch, limits, budget.
  if (!settings.enabled || !isKnownModel(settings.model)) return await fixed("off", WHATSAPP_REPLIES.off, true);
  const [guestMessages, spent, context] = await Promise.all([
    repo.countGuestMessagesSince(chatId, hourAgo),
    repo.spentUsdSince(nepalMonthStartIso(now())),
    loadReplyContext(conversation, repo),
    repo.touchConversation(chatId),
  ]);
  // This message is already saved, so it is counted too.
  if (guestMessages > MAX_GUEST_MESSAGES_PER_HOUR) return nothing("limited");
  if (spent >= settings.monthly_budget_usd) {
    return await fixed("paused", WHATSAPP_REPLIES.paused, true);
  }

  // 8. The AI answers.
  deps.onAnswering?.().catch((err) =>
    console.error("whatsapp-ai: could not show typing:", err instanceof Error ? err.message : err)
  );
  const out = await generateReply(conversation, text, settings, deps, "whatsapp", context);
  if (!out.reply) return await fixed("error", WHATSAPP_REPLIES.error, true);
  return { status: "ok", reply: out.reply, media: out.media };
}

// ---------------------------------------------------------------------------
// Sending
// ---------------------------------------------------------------------------

export type SendOk = { ok: true } | { ok: false; error: string };

/** The three kinds of message the assistant sends (see whatsapp.ts). */
export interface WhatsAppSender {
  sendText(to: string, body: string): Promise<SendOk>;
  sendVideoLink(to: string, link: string, caption: string): Promise<SendOk>;
  sendDocumentLink(to: string, link: string, filename: string, caption: string): Promise<SendOk>;
}

/** A safe file name for a PDF, from its title. */
export function pdfFilename(title: string): string {
  const base = title.replace(/[^\p{L}\p{N} ._-]+/gu, "").trim().slice(0, 80) || "document";
  return base.toLowerCase().endsWith(".pdf") ? base : `${base}.pdf`;
}

/** WhatsApp plays only MP4 (and 3GP) videos inside the chat. */
export function isWhatsAppVideo(url: string): boolean {
  try {
    return /\.(mp4|3gp)$/i.test(new URL(url).pathname);
  } catch {
    return false;
  }
}

/** Sends the reply, then each video or PDF. A video or PDF WhatsApp won't
 *  take is sent as a link instead. Returns how many messages failed. */
export async function deliverWhatsAppReply(to: string, outcome: WhatsAppOutcome, sender: WhatsAppSender): Promise<number> {
  let failed = 0;
  const note = (r: SendOk) => {
    if (!r.ok) {
      failed++;
      console.error("whatsapp-ai: could not send:", r.error);
    }
    return r.ok;
  };
  if (outcome.reply) note(await sender.sendText(to, outcome.reply.slice(0, MAX_WHATSAPP_TEXT)));
  for (const m of outcome.media) {
    const caption = m.title.slice(0, 200);
    let sent = false;
    if (m.type === "video" && isWhatsAppVideo(m.url)) {
      sent = (await sender.sendVideoLink(to, m.url, caption)).ok;
    } else if (m.type === "document") {
      sent = (await sender.sendDocumentLink(to, m.url, pdfFilename(m.title), caption)).ok;
    }
    if (!sent) note(await sender.sendText(to, `${caption}: ${m.url}`));
  }
  return failed;
}
