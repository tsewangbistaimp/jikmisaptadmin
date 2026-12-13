// Tests for Jikmis Assistant on WhatsApp (Step 16), with a fake database,
// a fake AI and a fake WhatsApp. Nothing real is called.
import { assert, assertEquals } from "jsr:@std/assert@1";
import type { AiClient, ChatTurn } from "./anthropic.ts";
import type { AiSettings, Conversation, StoredMessage } from "./chat.ts";
import { MAX_GUEST_MESSAGES_PER_HOUR, WHATSAPP_NOTE } from "./chat.ts";
import {
  deliverWhatsAppReply,
  handleWhatsAppMessage,
  type IncomingWhatsApp,
  isWhatsAppVideo,
  pdfFilename,
  type WhatsAppChatRepo,
  WHATSAPP_REPLIES,
  type WhatsAppSender,
} from "./whatsapp_chat.ts";

const NOW = new Date("2026-12-13T09:30:00Z");
const NOW_S = NOW.getTime() / 1000;
const ON: AiSettings = { enabled: true, model: "claude-haiku-5-5", monthly_budget_usd: 10, whatsapp_enabled: true };

function fakeRepo(opts: {
  settings?: AiSettings | null;
  existing?: Conversation["mode"];
  spent?: number;
  guestMessages?: number;
  newChats?: number;
} = {}) {
  const messages: (StoredMessage & { conversation_id: string; wa?: string })[] = [];
  const created: string[] = [];
  const needsHuman: string[] = [];
  const usage: unknown[] = [];
  const repo: WhatsAppChatRepo = {
    getSettings: () => Promise.resolve(opts.settings === undefined ? ON : opts.settings),
    findWhatsAppConversation: (phone) =>
      Promise.resolve(
        opts.existing ? { id: "wa-1", mode: opts.existing } : created.includes(phone) ? { id: "wa-new", mode: "ai" } : null,
      ),
    createWhatsAppConversation: (phone) => {
      created.push(phone);
      return Promise.resolve({ id: "wa-new", mode: "ai" });
    },
    countNewWhatsAppConversationsSince: () => Promise.resolve(opts.newChats ?? 0),
    saveWhatsAppGuestMessage: (conversation_id, content, wa) => {
      if (messages.some((m) => m.wa === wa)) return Promise.resolve(false);
      messages.push({ conversation_id, sender: "guest", content, wa });
      return Promise.resolve(true);
    },
    findWebsiteConversation: () => Promise.resolve(null),
    createWebsiteConversation: () => Promise.reject(new Error("not used")),
    countNewConversationsSince: () => Promise.resolve(0),
    countGuestMessagesSince: () => Promise.resolve(opts.guestMessages ?? 1),
    spentUsdSince: () => Promise.resolve(opts.spent ?? 0),
    saveMessage: (conversation_id, sender, content) => {
      messages.push({ conversation_id, sender, content });
      return Promise.resolve();
    },
    recentMessages: (id, limit) => Promise.resolve(messages.filter((m) => m.conversation_id === id).slice(-limit)),
    saveUsage: (row) => {
      usage.push(row);
      return Promise.resolve();
    },
    touchConversation: () => Promise.resolve(),
    publicKnowledge: () => Promise.resolve([]),
    listRooms: () => Promise.resolve([]),
    isRoomFree: () => Promise.resolve(true),
    stayPrice: () => Promise.resolve({ nights: 1, pricing_method: "daily", total_amount: 1 }),
    findBookingForCheck: () => Promise.resolve(null),
    bookingSummary: () => Promise.resolve(null),
    countFailedChecksSince: () => Promise.resolve(0),
    recordFailedCheck: () => Promise.resolve(),
    setVerifiedBooking: () => Promise.resolve(),
    guestsOnlyKnowledge: () => Promise.resolve([]),
    roomVideos: () =>
      Promise.resolve([{ title: "Room 101 tour", file_url: "https://x.supabase.co/v/101.mp4", room_number: "101", room_type: "Double" }]),
    activeDocuments: () => Promise.resolve([]),
    documentLink: () => Promise.resolve(null),
    createServiceRequest: () => Promise.resolve(1),
    countAiRequestsSince: () => Promise.resolve(0),
    requestsForBooking: () => Promise.resolve([]),
    markNeedsHuman: (id) => {
      needsHuman.push(id);
      return Promise.resolve();
    },
    staffMessagesSince: () => Promise.resolve([]),
  };
  return { repo, messages, created, needsHuman, usage };
}

function fakeAi(fail = false) {
  const calls: { messages: ChatTurn[] }[] = [];
  const ai: AiClient = {
    reply: (o) => {
      calls.push({ messages: [...o.messages] });
      if (fail) return Promise.reject(new Error("down"));
      return Promise.resolve({
        text: "Namaste! How can I help?",
        stopReason: "end_turn",
        usage: { input_tokens: 100, output_tokens: 10 },
        content: [{ type: "text", text: "Namaste! How can I help?" }],
      });
    },
  };
  return { ai, calls };
}

const msg = (over: Partial<IncomingWhatsApp> = {}): IncomingWhatsApp => ({
  from: "9779812345678",
  messageId: "wamid.1",
  type: "text",
  text: "Hello",
  timestamp: NOW_S - 5,
  ...over,
});

const run = (m: IncomingWhatsApp, repo: WhatsAppChatRepo, ai: AiClient) =>
  handleWhatsAppMessage(m, { repo, ai, now: () => NOW });

Deno.test("WhatsApp AI off: nothing is saved, nothing is answered", async () => {
  for (const settings of [null, { ...ON, whatsapp_enabled: false }, { ...ON, whatsapp_enabled: undefined }]) {
    const db = fakeRepo({ settings });
    const { ai, calls } = fakeAi();
    const r = await run(msg(), db.repo, ai);
    assertEquals(r, { status: "ignored", reply: null, media: [] });
    assertEquals(db.messages.length, 0);
    assertEquals(db.created.length, 0);
    assertEquals(calls.length, 0);
  }
});

Deno.test("a new guest gets a chat and an AI reply, told it is WhatsApp", async () => {
  const db = fakeRepo();
  const { ai, calls } = fakeAi();
  const r = await run(msg(), db.repo, ai);
  assertEquals(r.status, "ok");
  assertEquals(r.reply, "Namaste! How can I help?");
  assertEquals(db.created, ["9779812345678"]);
  assertEquals(db.messages.map((m) => m.sender), ["guest", "assistant"]);
  assertEquals(db.usage.length, 1);
  const note = calls[0].messages.at(-1)!;
  assertEquals(note.role, "system");
  assert(String(note.content).includes(WHATSAPP_NOTE));
});

Deno.test("the same WhatsApp message sent twice is answered once", async () => {
  const db = fakeRepo();
  const { ai, calls } = fakeAi();
  await run(msg(), db.repo, ai);
  const again = await run(msg(), db.repo, ai);
  assertEquals(again.status, "duplicate");
  assertEquals(again.reply, null);
  assertEquals(calls.length, 1);
});

Deno.test("reception has the chat: saved, marked, no reply", async () => {
  const db = fakeRepo({ existing: "human" });
  const { ai, calls } = fakeAi();
  const r = await run(msg(), db.repo, ai);
  assertEquals(r.status, "human");
  assertEquals(r.reply, null);
  assertEquals(db.needsHuman, ["wa-1"]);
  assertEquals(db.messages.length, 1);
  assertEquals(calls.length, 0);
});

Deno.test("an old message (late retry from Meta) is not answered by the AI", async () => {
  const db = fakeRepo();
  const { ai, calls } = fakeAi();
  const r = await run(msg({ timestamp: NOW_S - 20 * 60 }), db.repo, ai);
  assertEquals(r.status, "stale");
  assertEquals(r.reply, null);
  assertEquals(db.needsHuman.length, 1);
  assertEquals(calls.length, 0);
});

Deno.test("a photo or voice note gets the fixed text-only reply", async () => {
  const db = fakeRepo();
  const { ai, calls } = fakeAi();
  const r = await run(msg({ type: "audio", text: undefined }), db.repo, ai);
  assertEquals(r.status, "unsupported");
  assertEquals(r.reply, WHATSAPP_REPLIES.unsupported);
  assert(db.messages[0].content.includes("voice message"));
  assertEquals(calls.length, 0);
});

Deno.test("main AI switch off: fixed reply, reception asked", async () => {
  const db = fakeRepo({ settings: { ...ON, enabled: false } });
  const { ai, calls } = fakeAi();
  const r = await run(msg(), db.repo, ai);
  assertEquals(r.reply, WHATSAPP_REPLIES.off);
  assertEquals(db.needsHuman.length, 1);
  assertEquals(calls.length, 0);
});

Deno.test("budget used up: fixed reply, reception asked, no AI call", async () => {
  const db = fakeRepo({ spent: 10 });
  const { ai, calls } = fakeAi();
  const r = await run(msg(), db.repo, ai);
  assertEquals(r.reply, WHATSAPP_REPLIES.paused);
  assertEquals(db.needsHuman.length, 1);
  assertEquals(calls.length, 0);
});

Deno.test("too many messages in an hour: no reply at all", async () => {
  const db = fakeRepo({ guestMessages: MAX_GUEST_MESSAGES_PER_HOUR + 1 });
  const { ai, calls } = fakeAi();
  const r = await run(msg(), db.repo, ai);
  assertEquals(r.status, "limited");
  assertEquals(r.reply, null);
  assertEquals(calls.length, 0);
});

Deno.test("the AI fails: fixed reply, reception asked, nothing made up", async () => {
  const db = fakeRepo();
  const { ai } = fakeAi(true);
  const r = await run(msg(), db.repo, ai);
  assertEquals(r.reply, WHATSAPP_REPLIES.error);
  assertEquals(db.needsHuman.length, 1);
});

Deno.test("bad numbers and empty texts are ignored", async () => {
  const db = fakeRepo();
  const { ai } = fakeAi();
  assertEquals((await run(msg({ from: "+97798" }), db.repo, ai)).status, "ignored");
  assertEquals((await run(msg({ text: "   " }), db.repo, ai)).status, "ignored");
  assertEquals(db.messages.length, 0);
});

function fakeSender(fail: { video?: boolean; doc?: boolean } = {}) {
  const sent: string[] = [];
  const sender: WhatsAppSender = {
    sendText: (to, body) => {
      sent.push(`text:${to}:${body}`);
      return Promise.resolve({ ok: true });
    },
    sendVideoLink: (_to, link) => {
      sent.push(`video:${link}`);
      return Promise.resolve(fail.video ? { ok: false, error: "too big" } : { ok: true });
    },
    sendDocumentLink: (_to, link, filename) => {
      sent.push(`doc:${link}:${filename}`);
      return Promise.resolve(fail.doc ? { ok: false, error: "no" } : { ok: true });
    },
  };
  return { sender, sent };
}

Deno.test("reply, video and PDF are sent as WhatsApp messages", async () => {
  const { sender, sent } = fakeSender();
  const failed = await deliverWhatsAppReply("977", {
    status: "ok",
    reply: "Here you go",
    media: [
      { type: "video", url: "https://x.co/v/101.mp4", title: "Room 101" },
      { type: "document", url: "https://x.co/d/a.pdf?token=1", title: "House rules" },
    ],
  }, sender);
  assertEquals(failed, 0);
  assertEquals(sent, ["text:977:Here you go", "video:https://x.co/v/101.mp4", "doc:https://x.co/d/a.pdf?token=1:House rules.pdf"]);
});

Deno.test("a video WhatsApp can't play, or a refused file, is sent as a link", async () => {
  const { sender, sent } = fakeSender({ doc: true });
  await deliverWhatsAppReply("977", {
    status: "ok",
    reply: null,
    media: [
      { type: "video", url: "https://x.co/v/101.webm", title: "Room 101" },
      { type: "document", url: "https://x.co/d/a.pdf", title: "Rules" },
    ],
  }, sender);
  assertEquals(sent, [
    "text:977:Room 101: https://x.co/v/101.webm",
    "doc:https://x.co/d/a.pdf:Rules.pdf",
    "text:977:Rules: https://x.co/d/a.pdf",
  ]);
});

Deno.test("helpers: PDF names and playable videos", () => {
  assertEquals(pdfFilename("House rules / 2026"), "House rules  2026.pdf");
  assertEquals(pdfFilename("menu.pdf"), "menu.pdf");
  assertEquals(pdfFilename("***"), "document.pdf");
  assert(isWhatsAppVideo("https://x.co/a/b.MP4"));
  assert(!isWhatsAppVideo("https://x.co/a/b.mov"));
  assert(!isWhatsAppVideo("not a url"));
});
