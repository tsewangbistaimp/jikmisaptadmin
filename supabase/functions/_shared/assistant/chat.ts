// The core of Jikmis Assistant (AI assistant, Step 2).
//
// handleWebsiteMessage() takes one guest message from the website chat and
// decides what to do, in this order:
//   1. Check the message (not empty, not too long).
//   2. Is the AI switched ON in ai_settings? If not, send a polite
//      "contact reception" reply and don't call the AI.
//   3. Find the guest's chat from their secret token, or start a new one
//      (limited number of new chats per hour, to protect the budget).
//   4. If reception has taken over the chat, save the message and stay quiet.
//   5. Limit messages per chat per hour.
//   6. Pause if this month's AI cost has reached the budget.
//   7. Save the guest message, load the Public + On AI Knowledge items
//      (Step 3b), send them with only the last few messages to the AI,
//      run any live room tool it asks for (Step 4, see tools.ts), then
//      save the reply plus its tokens and cost.
// If the AI fails, the guest gets a fixed "please contact reception"
// message. Nothing is ever made up.
//
// All database access goes through the ChatRepo interface (supabase in
// repo.ts, a fake one in the tests), and the AI through AiClient.

import type { AiClient, ChatTurn, ContentBlock } from "./anthropic.ts";
import { costUsd, isKnownModel } from "./cost.ts";
import { buildSystemPrompt, type KnowledgeItem, RECEPTION_WHATSAPP } from "./prompt.ts";
import { nepalToday, type RoomRepo, runTool, TOOL_DEFINITIONS } from "./tools.ts";
import { hoursNote, nightToolNote, receptionHours } from "./hours.ts";
import {
  BOOKING_TOOL_DEFINITIONS,
  BOOKING_TOOL_NAMES,
  type BookingContext,
  type BookingRepo,
  runBookingTool,
  unlocksGuestInfo,
} from "./booking.ts";

import {
  type MediaAttachment,
  type MediaContext,
  type MediaRepo,
  MEDIA_TOOL_DEFINITIONS,
  MEDIA_TOOL_NAMES,
  runMediaTool,
} from "./media.ts";
import {
  DOCUMENT_TOOL_DEFINITIONS,
  DOCUMENT_TOOL_NAMES,
  type DocumentContext,
  type DocumentRepo,
  runDocumentTool,
} from "./documents.ts";
import { REQUEST_TOOL_DEFINITIONS, REQUEST_TOOL_NAMES, type RequestRepo, runRequestTool } from "./requests.ts";
import {
  HANDOVER_TOOL_DEFINITIONS,
  HANDOVER_TOOL_NAMES,
  type HandoverRepo,
  handleWebsitePoll,
  type PollResult,
  runHandoverTool,
} from "./handover.ts";

const ALL_TOOLS = [
  ...TOOL_DEFINITIONS,
  ...BOOKING_TOOL_DEFINITIONS,
  ...MEDIA_TOOL_DEFINITIONS,
  ...DOCUMENT_TOOL_DEFINITIONS,
  ...REQUEST_TOOL_DEFINITIONS,
  ...HANDOVER_TOOL_DEFINITIONS,
];

// ---------------------------------------------------------------------------
// Limits
// ---------------------------------------------------------------------------

export const MAX_MESSAGE_CHARS = 1000;
export const MAX_GUEST_MESSAGES_PER_HOUR = 20;
export const MAX_NEW_CHATS_PER_HOUR = 60;
/** How many recent messages are sent to the AI (keeps cost low). */
export const HISTORY_LIMIT = 10;
/** Most times the AI may ask for a room tool in one reply (keeps cost low). */
export const MAX_TOOL_ROUNDS = 3;
const HOUR_MS = 60 * 60 * 1000;
/** Nepal is UTC+5:45 all year (no daylight saving). */
const NEPAL_OFFSET_MS = (5 * 60 + 45) * 60 * 1000;

// ---------------------------------------------------------------------------
// Fixed replies (written by us, never by the AI)
// ---------------------------------------------------------------------------

export const REPLIES = {
  off: `Sorry, our online assistant is not available right now. Please message reception on WhatsApp: ${RECEPTION_WHATSAPP}.`,
  paused: `Sorry, our online assistant is taking a short break. Please message reception on WhatsApp: ${RECEPTION_WHATSAPP}.`,
  error: `Sorry, I'm having trouble answering right now. Please try again in a moment, or message reception on WhatsApp: ${RECEPTION_WHATSAPP}.`,
  tooMany: `You've sent a lot of messages in a short time. Please wait a little, or message reception on WhatsApp: ${RECEPTION_WHATSAPP}.`,
  busy: `Our chat is very busy right now. Please try again later, or message reception on WhatsApp: ${RECEPTION_WHATSAPP}.`,
  human: "Thank you. A receptionist will reply to you here soon.",
} as const;

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface AiSettings {
  enabled: boolean;
  model: string;
  monthly_budget_usd: number;
  /** Reception hours, Nepal time, like "08:00:00" (Step 15). Missing = 08:00 to 22:00. */
  reception_opens?: string;
  reception_closes?: string;
  /** The separate WhatsApp switch (Step 16). Missing = off. */
  whatsapp_enabled?: boolean;
}

export interface Conversation {
  id: string;
  mode: "ai" | "human" | "closed";
  /** Set once the guest passed the booking check (Step 6). */
  verified_booking_id?: string | null;
}

export interface StoredMessage {
  sender: "guest" | "assistant" | "staff" | "system";
  content: string;
}

export interface ChatRepo extends RoomRepo, BookingRepo, MediaRepo, DocumentRepo, RequestRepo, HandoverRepo {
  getSettings(): Promise<AiSettings | null>;
  findWebsiteConversation(tokenHash: string): Promise<Conversation | null>;
  createWebsiteConversation(tokenHash: string): Promise<Conversation>;
  countNewConversationsSince(sinceIso: string): Promise<number>;
  countGuestMessagesSince(conversationId: string, sinceIso: string): Promise<number>;
  /** Sum of ai_usage.cost_usd since the given time. */
  spentUsdSince(sinceIso: string): Promise<number>;
  saveMessage(conversationId: string, sender: StoredMessage["sender"], content: string): Promise<void>;
  /** The newest `limit` messages of a chat, oldest first. */
  recentMessages(conversationId: string, limit: number): Promise<StoredMessage[]>;
  saveUsage(row: {
    conversation_id: string;
    model: string;
    input_tokens: number;
    cached_input_tokens: number;
    output_tokens: number;
    cost_usd: number;
  }): Promise<void>;
  touchConversation(conversationId: string): Promise<void>;
  /** AI Knowledge items that are Public and switched On, in display order. */
  publicKnowledge(): Promise<KnowledgeItem[]>;
}

export interface ChatDeps {
  repo: ChatRepo;
  ai: AiClient;
  now?: () => Date;
  /** Makes a new secret chat token (tests pass a fixed one). */
  newToken?: () => string;
  /** Told about each saved website message, to alert staff phones
   *  (../guest_alerts.ts). The answer never waits for it. */
  onGuestMessage?: (conversationId: string, message: string) => void;
}

export type ChatStatus = "ok" | "off" | "paused" | "error" | "limited" | "busy" | "human" | "invalid";

export interface ChatResult {
  status: ChatStatus;
  /** The text to show the guest. null when reception has taken over and the message was just saved. */
  reply: string | null;
  /** Only set when a new chat was started: the browser keeps it for the next messages. */
  token?: string;
  /** Plain words for the website when the request itself was wrong. */
  error?: string;
  /** A room video (Step 8) and/or PDF links (Step 10) chosen by the server, shown under the reply. */
  media?: MediaAttachment[];
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;

export function isValidToken(token: unknown): token is string {
  return typeof token === "string" && TOKEN_RE.test(token);
}

/** 32 random bytes, base64url (43 characters). */
export function generateToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** Only this hash is stored, never the token itself. */
export async function hashToken(token: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

/** The start of the current month in Nepal time, as an ISO timestamp (UTC). */
export function nepalMonthStartIso(now: Date): string {
  const nepal = new Date(now.getTime() + NEPAL_OFFSET_MS);
  const startNepalWallClock = Date.UTC(nepal.getUTCFullYear(), nepal.getUTCMonth(), 1);
  return new Date(startNepalWallClock - NEPAL_OFFSET_MS).toISOString();
}

const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
function weekdayOf(isoDate: string): string {
  return WEEKDAYS[new Date(`${isoDate}T00:00:00Z`).getUTCDay()];
}

/** The system note with today's Nepal date, sent after the guest's message. */
export function todayNote(isoDate: string): string {
  return `Today's date in Nepal is ${isoDate} (${weekdayOf(isoDate)}). This comes from the apartment's server and is correct.`;
}

/** Marks reception's replies in the history the AI sees after a hand back. */
export const STAFF_PREFIX = "[Reply from reception staff] ";

/** At night, adds the "reception is closed" note to a successful tool result (Step 15). */
export function withNightNote(r: { content: string; isError: boolean }, note: string | null) {
  if (!note || r.isError) return r;
  try {
    const body = JSON.parse(r.content);
    if (body && typeof body === "object" && !Array.isArray(body)) {
      return { ...r, content: JSON.stringify({ ...body, night_mode: note }) };
    }
  } catch {
    // Not JSON: leave it as it is.
  }
  return r;
}

/** Turns stored messages into the AI's user/assistant turns. */
export function toChatTurns(messages: StoredMessage[]): ChatTurn[] {
  const turns: ChatTurn[] = [];
  for (const m of messages) {
    // System notes are never sent. Reception's replies (Step 13) are sent as
    // the apartment's side of the chat, marked, so the AI knows what was said.
    if (m.sender !== "guest" && m.sender !== "assistant" && m.sender !== "staff") continue;
    const role = m.sender === "guest" ? "user" : "assistant";
    const content = m.sender === "staff" ? STAFF_PREFIX + m.content : m.content;
    const last = turns[turns.length - 1];
    // Two turns in a row from the same side are joined into one.
    if (last && last.role === role && typeof last.content === "string") last.content += "\n\n" + content;
    else turns.push({ role, content });
  }
  // The conversation sent to the AI must start with the guest.
  while (turns.length > 0 && turns[0].role !== "user") turns.shift();
  return turns;
}

// ---------------------------------------------------------------------------
// Main flow
// ---------------------------------------------------------------------------

export async function handleWebsiteMessage(
  input: { token?: unknown; message?: unknown },
  deps: ChatDeps,
): Promise<ChatResult> {
  const now = deps.now ?? (() => new Date());
  const { repo } = deps;

  // 1. Check the message.
  const message = typeof input.message === "string" ? input.message.trim() : "";
  if (message.length === 0) return { status: "invalid", reply: null, error: "Please type a message." };
  if (message.length > MAX_MESSAGE_CHARS) {
    return { status: "invalid", reply: null, error: `Please keep your message under ${MAX_MESSAGE_CHARS} characters.` };
  }
  if (input.token !== undefined && input.token !== null && !isValidToken(input.token)) {
    return { status: "invalid", reply: null, error: "Invalid chat. Please refresh the page." };
  }

  // Database requests that don't need each other's answers run together
  // everywhere below, so the guest waits once instead of once per request.
  const [settings, found] = await Promise.all([
    repo.getSettings(),
    isValidToken(input.token) ? hashToken(input.token).then((h) => repo.findWebsiteConversation(h)) : null,
  ]);

  // 2. Is the AI switched ON (and set to a model we know the price of)?
  if (!settings || !settings.enabled) return { status: "off", reply: REPLIES.off };
  if (!isKnownModel(settings.model)) {
    console.error("assistant: ai_settings.model has no known price:", settings.model);
    return { status: "off", reply: REPLIES.off };
  }

  const hourAgo = new Date(now().getTime() - HOUR_MS).toISOString();

  // 3. Find the guest's chat, or start a new one.
  let conversation: Conversation | null = found;
  let newToken: string | undefined;
  if (!conversation) {
    if ((await repo.countNewConversationsSince(hourAgo)) >= MAX_NEW_CHATS_PER_HOUR) {
      return { status: "busy", reply: REPLIES.busy };
    }
    newToken = (deps.newToken ?? generateToken)();
    conversation = await repo.createWebsiteConversation(await hashToken(newToken));
  }
  const withToken = (r: ChatResult): ChatResult => (newToken ? { ...r, token: newToken } : r);

  const saveGuestMessage = async (conversationId: string) => {
    await repo.saveMessage(conversationId, "guest", message);
    deps.onGuestMessage?.(conversationId, message);
  };

  // 4. Reception has taken over (or the chat is closed): save and stay quiet.
  // The chat shows as "Needs reception" until a receptionist answers (Step 13).
  if (conversation.mode !== "ai") {
    await saveGuestMessage(conversation.id);
    await repo.touchConversation(conversation.id);
    if (conversation.mode === "human") {
      await repo.markNeedsHuman(conversation.id).catch((err) =>
        console.error("assistant: could not mark the chat:", err instanceof Error ? err.message : err)
      );
    }
    return withToken({ status: "human", reply: REPLIES.human });
  }

  // 5. Messages per chat per hour.
  const [guestMessages, spent] = await Promise.all([
    repo.countGuestMessagesSince(conversation.id, hourAgo),
    repo.spentUsdSince(nepalMonthStartIso(now())),
  ]);
  if (guestMessages >= MAX_GUEST_MESSAGES_PER_HOUR) {
    return withToken({ status: "limited", reply: REPLIES.tooMany });
  }

  // 6. Monthly budget.
  if (spent >= settings.monthly_budget_usd) {
    await saveGuestMessage(conversation.id);
    await repo.touchConversation(conversation.id);
    return withToken({ status: "paused", reply: REPLIES.paused });
  }

  // 7. Save the guest message, then ask the AI with only the recent history.
  await saveGuestMessage(conversation.id);
  const [context] = await Promise.all([
    loadReplyContext(conversation, repo),
    repo.touchConversation(conversation.id),
  ]);
  const out = await generateReply(conversation, message, settings, deps, "website", context);
  if (!out.reply) return withToken({ status: "error", reply: REPLIES.error });
  return withToken({
    status: "ok",
    reply: out.reply,
    ...(out.media.length > 0 ? { media: out.media } : {}),
  });
}

/** Where the guest is writing from. */
export type Channel = "website" | "whatsapp";

/** Extra words for the AI when the chat is on WhatsApp (Step 16). */
export const WHATSAPP_NOTE =
  "This chat is on WhatsApp. Keep replies short. Plain text only: for bold use *single asterisks*, never markdown. " +
  "Room videos and PDFs you choose are sent as separate WhatsApp messages right after your reply.";

/** What the AI needs to know before it answers. */
export interface ReplyContext {
  recent: StoredMessage[];
  knowledge: KnowledgeItem[];
}

/** Loads the recent messages and the apartment information together. Call it
 *  after the newest guest message is saved. */
export async function loadReplyContext(conversation: Conversation, repo: ChatRepo): Promise<ReplyContext> {
  const [recent, knowledge] = await Promise.all([
    repo.recentMessages(conversation.id, HISTORY_LIMIT),
    loadKnowledge(conversation.verified_booking_id ?? null, repo),
  ]);
  return { recent, knowledge };
}

// The apartment information. If it can't be loaded, answer with the
// basic rules only (the AI then sends questions to reception).
// A guest who passed the booking check (Step 6) with an active booking also
// gets the "Guests only" items.
async function loadKnowledge(verifiedBookingId: string | null, repo: ChatRepo): Promise<KnowledgeItem[]> {
  const noted = (err: unknown): KnowledgeItem[] => {
    console.error("assistant: could not load AI Knowledge:", err instanceof Error ? err.message : err);
    return [];
  };
  const guestsOnly = async (): Promise<KnowledgeItem[]> => {
    if (!verifiedBookingId) return [];
    const booking = await repo.bookingSummary(verifiedBookingId);
    return unlocksGuestInfo(booking?.booking_status) ? await repo.guestsOnlyKnowledge() : [];
  };
  const [everyone, guests] = await Promise.all([repo.publicKnowledge().catch(noted), guestsOnly().catch(noted)]);
  return [...everyone, ...guests];
}

/**
 * Asks the AI for a reply to a chat whose newest guest message is already
 * saved (website and WhatsApp share this). Saves the tokens and cost, and
 * the reply. Returns reply null if the AI failed: the caller then sends a
 * fixed message. Never makes anything up.
 */
export async function generateReply(
  conversation: Conversation,
  message: string,
  settings: AiSettings,
  deps: ChatDeps,
  channel: Channel,
  context: ReplyContext,
  options: {
    /** Saves the reply (WhatsApp also keeps its delivery status). */
    save?: (reply: string) => Promise<void>;
    /** Asked when the reply is ready. If false, a newer message is being
     *  answered instead, so this reply is dropped. */
    stillWanted?: () => Promise<boolean>;
  } = {},
): Promise<{ reply: string | null; media: MediaAttachment[]; superseded?: boolean }> {
  const now = deps.now ?? (() => new Date());
  const { repo, ai } = deps;
  const history = toChatTurns(context.recent);
  if (history.length === 0) history.push({ role: "user", content: message });

  const bookingCtx: BookingContext = {
    conversationId: conversation.id,
    verifiedBookingId: conversation.verified_booking_id ?? null,
  };
  const mediaCtx: MediaContext = { attachments: [] };
  const docCtx: DocumentContext = { attachments: [] };
  const { prompt, skipped } = buildSystemPrompt(context.knowledge);
  if (skipped > 0) console.warn(`assistant: ${skipped} AI Knowledge item(s) left out (size limit)`);

  // Today's date goes in a short system note after the guest's message (not
  // in the cached instructions), so "tomorrow" and "next Friday" work.
  const today = nepalToday(now());
  // Night mode (Step 15): the AI is told whether reception is open right now.
  const hours = receptionHours(now(), settings.reception_opens, settings.reception_closes);
  const messages: ChatTurn[] = [
    ...history,
    {
      role: "system",
      content: `${todayNote(today)}\n${hoursNote(hours)}${channel === "whatsapp" ? `\n${WHATSAPP_NOTE}` : ""}`,
    },
  ];

  // Ask the AI. If it asks for a room tool, run it and ask again, at most
  // MAX_TOOL_ROUNDS times. Tokens from every call are added up and saved
  // once, even if the reply turns out unusable (it was still billed).
  let replyText: string | null = null;
  const used = { input: 0, cached: 0, output: 0, cost: 0, calls: 0 };
  // The guest must hear about a request that was made for them.
  let requestMade = false;
  try {
    for (let round = 0; round <= MAX_TOOL_ROUNDS; round++) {
      const result = await ai.reply({ model: settings.model, system: prompt, messages, tools: ALL_TOOLS });
      used.calls++;
      used.input += result.usage.input_tokens;
      used.cached += result.usage.cache_read_input_tokens ?? 0;
      used.output += result.usage.output_tokens;
      used.cost += costUsd(settings.model, result.usage) ?? 0;

      if (result.stopReason === "tool_use") {
        if (round === MAX_TOOL_ROUNDS) break; // too many tool calls: give the fixed reply
        const toolResults: ContentBlock[] = [];
        for (const block of result.content) {
          if (block?.type !== "tool_use") continue;
          const name = String(block.name);
          const r = BOOKING_TOOL_NAMES.has(name)
            ? await runBookingTool(name, block.input, repo, bookingCtx, now())
            : MEDIA_TOOL_NAMES.has(name)
            ? await runMediaTool(name, block.input, repo, mediaCtx)
            : DOCUMENT_TOOL_NAMES.has(name)
            ? await runDocumentTool(name, block.input, repo, bookingCtx, docCtx)
            : REQUEST_TOOL_NAMES.has(name)
            ? withNightNote(await runRequestTool(name, block.input, repo, bookingCtx, now()), nightToolNote(hours))
            : HANDOVER_TOOL_NAMES.has(name)
            ? withNightNote(await runHandoverTool(name, block.input, repo, conversation.id), nightToolNote(hours))
            : await runTool(name, block.input, repo, now());
          if (name === "create_service_request" && !r.isError) requestMade = true;
          toolResults.push({ type: "tool_result", tool_use_id: block.id, content: r.content, is_error: r.isError });
        }
        if (toolResults.length === 0) break;
        // Send the AI's full answer back unchanged, then the tool results.
        messages.push({ role: "assistant", content: result.content });
        messages.push({ role: "user", content: toolResults });
        continue;
      }

      // A refusal, a cut-off reply or an empty reply is never shown as an answer.
      if (result.text && result.stopReason === "end_turn") replyText = result.text.slice(0, 8000);
      break;
    }
  } catch (err) {
    console.error("assistant: AI call failed:", err instanceof Error ? err.message : err);
  }

  const saveUsage = async () => {
    if (used.calls === 0) return;
    await repo.saveUsage({
      conversation_id: conversation.id,
      model: settings.model,
      input_tokens: used.input,
      cached_input_tokens: used.cached,
      output_tokens: used.output,
      cost_usd: Math.round(used.cost * 1_000_000) / 1_000_000,
    });
  };

  // The guest still gets the answer if only its cost could not be saved.
  const usageSaved = saveUsage().catch((err) => console.error("assistant:", err instanceof Error ? err.message : err));

  if (options.stillWanted && !requestMade && !(await options.stillWanted())) {
    await usageSaved;
    return { reply: null, media: [], superseded: true };
  }
  if (!replyText) {
    await usageSaved;
    return { reply: null, media: [] };
  }

  await Promise.all([
    usageSaved,
    options.save ? options.save(replyText) : repo.saveMessage(conversation.id, "assistant", replyText),
    repo.touchConversation(conversation.id),
  ]);
  return { reply: replyText, media: [...mediaCtx.attachments, ...docCtx.attachments] };
}

/** The website chat asks for new reception replies (Step 13). No AI call. */
export async function pollWebsiteChat(
  input: { token?: unknown; after?: unknown },
  repo: ChatRepo,
): Promise<PollResult> {
  if (!isValidToken(input.token)) return { status: "invalid", error: "Invalid chat." };
  return await handleWebsitePoll(input, {
    findConversation: async (token) => repo.findWebsiteConversation(await hashToken(token)),
    repo,
  });
}
