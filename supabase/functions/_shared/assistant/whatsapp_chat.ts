// Jikmis Assistant on WhatsApp (AI assistant, Step 16).
//
// receiveWhatsAppMessage() runs before Meta gets its "ok": it finds the
// guest's chat by phone number (or starts one) and saves the message with
// WhatsApp's own message id. If saving fails, Meta sends the message again
// later. If Meta sends the same message twice, it is saved and answered once.
//
// answerWhatsAppMessage() then decides what to answer, in this order:
//   1. The WhatsApp AI is switched OFF (ai_settings.whatsapp_enabled), or
//      very many new chats started this hour: don't answer, mark "Needs
//      reception" so staff can reply.
//   2. Reception has taken over: stay quiet, mark "Needs reception".
//   3. A message older than 15 minutes (Meta retried late): don't answer
//      with the AI, mark "Needs reception".
//   4. A voice message: a fixed reply, and reception is asked to listen to
//      it. A photo, file, etc.: a fixed "text only, please" reply.
//   5. The main AI switch is off, too many messages, or the monthly budget
//      is used up: a fixed reply (or none), and reception is asked to help.
//   6. Otherwise the same AI as the website chat answers (chat.ts), with
//      the same tools, knowledge, night mode and budget. If the guest sent
//      another text meanwhile, only the newest one is answered: that answer
//      has read them all.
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
import type { SendOutcome } from "../whatsapp_delivery.ts";

const HOUR_MS = 60 * 60 * 1000;
/** Older messages are not answered by the AI (Meta can retry for hours). */
export const MAX_MESSAGE_AGE_MS = 15 * 60 * 1000;
/** WhatsApp text messages can be at most 4096 characters. */
export const MAX_WHATSAPP_TEXT = 4000;

export const WHATSAPP_REPLIES = {
  off: "Sorry, our assistant can't answer right now. A receptionist will reply to you here as soon as possible.",
  paused: "Sorry, our assistant is taking a short break. A receptionist will reply to you here as soon as possible.",
  error: "Sorry, I'm having trouble answering right now. A receptionist will reply to you here as soon as possible.",
  voice:
    "Sorry, I can't listen to voice messages yet. A receptionist will listen to it and reply to you here as soon as possible. For a faster answer, please type your question.",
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
  /** WhatsApp's id for the recording of a voice message. */
  audioId?: string;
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
  /** Saves the guest's message. false if this WhatsApp message id was already
   *  saved. A voice message is marked as "saving" until its recording is kept
   *  (../whatsapp_audio.ts). */
  saveWhatsAppGuestMessage(conversationId: string, content: string, whatsappMessageId: string, isAudio: boolean): Promise<boolean>;
  /** Saves our reply as "sending" and returns its id. */
  saveWhatsAppReply(conversationId: string, content: string): Promise<string>;
  /** Is this the last text the guest sent in this chat? */
  isNewestGuestText(conversationId: string, whatsappMessageId: string): Promise<boolean>;
}

export type WhatsAppStatus =
  | "ignored"
  | "duplicate"
  | "superseded"
  | "ai_off"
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
  /** The saved reply, to keep its delivery status. */
  replyId?: string;
  media: MediaAttachment[];
}

const PHONE_RE = /^[0-9]{8,15}$/;

/** Starts the note saved for a photo, voice message and so on. */
export const UNREADABLE_PREFIX = "(The guest sent a ";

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

type ReceiveDeps = Pick<ChatDeps, "now"> & { repo: WhatsAppChatRepo };
type AnswerDeps = ChatDeps & {
  repo: WhatsAppChatRepo;
  /** Called when the AI starts on an answer: shows the guest blue ticks and
   *  "typing…". The answer never waits for it. */
  onAnswering?: () => Promise<unknown>;
};

/** A message that is safely saved and may need an answer. */
export interface ReceivedWhatsApp {
  input: IncomingWhatsApp;
  settings: AiSettings | null;
  conversation: Conversation;
  text: string;
  /** Very many new chats started this hour, so the AI doesn't answer this one. */
  crowded: boolean;
}

export const isAudio = (input: IncomingWhatsApp) => input.type === "audio";
const isText = (input: IncomingWhatsApp) => input.type === "text";
const hourBefore = (now: Date) => new Date(now.getTime() - HOUR_MS).toISOString();

/** Saves one guest message. Throws if it could not be saved. */
export async function receiveWhatsAppMessage(
  input: IncomingWhatsApp,
  deps: ReceiveDeps,
): Promise<ReceivedWhatsApp | "ignored" | "duplicate"> {
  const now = deps.now ?? (() => new Date());
  const { repo } = deps;
  if (!PHONE_RE.test(input.from) || !input.messageId || input.messageId.length > 200) return "ignored";
  const text = isText(input)
    ? (input.text ?? "").trim().slice(0, MAX_MESSAGE_CHARS)
    : `${UNREADABLE_PREFIX}${TYPE_WORDS[input.type] ?? "message"} that the assistant can't read.)`;
  if (!text) return "ignored";

  // Database requests that don't need each other's answers run together
  // everywhere below, so the guest waits once instead of once per request.
  const [settings, found]: [AiSettings | null, Conversation | null] = await Promise.all([
    repo.getSettings(),
    repo.findWhatsAppConversation(input.from),
  ]);
  let conversation = found;
  let crowded = false;
  if (!conversation) {
    crowded = (await repo.countNewWhatsAppConversationsSince(hourBefore(now()))) >= MAX_NEW_CHATS_PER_HOUR;
    conversation = await repo.createWhatsAppConversation(input.from);
  }
  if (!(await repo.saveWhatsAppGuestMessage(conversation.id, text, input.messageId, isAudio(input)))) return "duplicate";
  return { input, settings, conversation, text, crowded };
}

/** Decides what to answer to a saved message, and saves the answer. */
export async function answerWhatsAppMessage(received: ReceivedWhatsApp, deps: AnswerDeps): Promise<WhatsAppOutcome> {
  const now = deps.now ?? (() => new Date());
  const { repo } = deps;
  const { input, settings, conversation, text } = received;
  const chatId = conversation.id;

  const askReception = () =>
    repo.markNeedsHuman(chatId).catch((err) =>
      console.error("whatsapp-ai: could not mark the chat:", err instanceof Error ? err.message : err)
    );
  /** No answer from us: reception has to. */
  const leaveToReception = async (status: WhatsAppStatus): Promise<WhatsAppOutcome> => {
    await Promise.all([repo.touchConversation(chatId), askReception()]);
    return nothing(status);
  };
  const fixed = async (status: WhatsAppStatus, reply: string, needsHuman: boolean): Promise<WhatsAppOutcome> => {
    const [replyId] = await Promise.all([
      repo.saveWhatsAppReply(chatId, reply),
      repo.touchConversation(chatId),
      needsHuman ? askReception() : null,
    ]);
    return { status, reply, replyId, media: [] };
  };

  // 1. The WhatsApp AI is off, or there are too many new chats.
  if (!settings || settings.whatsapp_enabled !== true) return await leaveToReception("ai_off");
  if (received.crowded) return await leaveToReception("busy");

  // 2. Reception is handling this chat.
  if (conversation.mode !== "ai") return await leaveToReception("human");

  // 3. Too old to answer automatically.
  const sentAt = typeof input.timestamp === "number" && input.timestamp > 0 ? input.timestamp * 1000 : now().getTime();
  if (now().getTime() - sentAt > MAX_MESSAGE_AGE_MS) return await leaveToReception("stale");

  // 4. Not text.
  if (isAudio(input)) return await fixed("unsupported", WHATSAPP_REPLIES.voice, true);
  if (!isText(input)) return await fixed("unsupported", WHATSAPP_REPLIES.unsupported, false);

  // 5. Main switch, limits, budget.
  if (!settings.enabled || !isKnownModel(settings.model)) return await fixed("off", WHATSAPP_REPLIES.off, true);
  const isNewest = () => repo.isNewestGuestText(chatId, input.messageId);
  const [guestMessages, spent, context, newest] = await Promise.all([
    repo.countGuestMessagesSince(chatId, hourBefore(now())),
    repo.spentUsdSince(nepalMonthStartIso(now())),
    loadReplyContext(conversation, repo),
    isNewest(),
    repo.touchConversation(chatId),
  ]);
  if (!newest) return nothing("superseded");
  // This message is already saved, so it is counted too.
  if (guestMessages > MAX_GUEST_MESSAGES_PER_HOUR) {
    await askReception();
    return nothing("limited");
  }
  if (spent >= settings.monthly_budget_usd) {
    return await fixed("paused", WHATSAPP_REPLIES.paused, true);
  }

  // 6. The AI answers.
  deps.onAnswering?.().catch((err) =>
    console.error("whatsapp-ai: could not show typing:", err instanceof Error ? err.message : err)
  );
  let replyId: string | undefined;
  const out = await generateReply(conversation, text, settings, deps, "whatsapp", context, {
    stillWanted: isNewest,
    save: async (reply) => {
      replyId = await repo.saveWhatsAppReply(chatId, reply);
    },
  });
  if (out.superseded) return nothing("superseded");
  if (!out.reply) return await fixed("error", WHATSAPP_REPLIES.error, true);
  return { status: "ok", reply: out.reply, replyId, media: out.media };
}

/** Both steps, one after the other. */
export async function handleWhatsAppMessage(input: IncomingWhatsApp, deps: AnswerDeps): Promise<WhatsAppOutcome> {
  const received = await receiveWhatsAppMessage(input, deps);
  return typeof received === "string" ? nothing(received) : await answerWhatsAppMessage(received, deps);
}

// ---------------------------------------------------------------------------
// Sending
// ---------------------------------------------------------------------------

export type SendOk = SendOutcome;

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
 *  take is sent as a link instead. Returns how many messages failed.
 *  onReplySent gets the result for the reply itself, to save its status. */
export async function deliverWhatsAppReply(
  to: string,
  outcome: WhatsAppOutcome,
  sender: WhatsAppSender,
  onReplySent?: (result: SendOk) => Promise<void>,
): Promise<number> {
  let failed = 0;
  const note = (r: SendOk) => {
    if (!r.ok) {
      failed++;
      console.error("whatsapp-ai: could not send:", r.error);
    }
    return r.ok;
  };
  if (outcome.reply) {
    const result = await sender.sendText(to, outcome.reply.slice(0, MAX_WHATSAPP_TEXT));
    note(result);
    await onReplySent?.(result).catch((err) =>
      console.error("whatsapp-ai: could not save the status:", err instanceof Error ? err.message : err)
    );
  }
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
