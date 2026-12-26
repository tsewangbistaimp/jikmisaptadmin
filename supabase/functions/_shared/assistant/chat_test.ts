// Tests for Jikmis Assistant's core flow, with a fake database and a fake AI.
// No real AI is called and nothing costs money.
// Run with:  npx deno test --node-modules-dir=none supabase/functions/_shared/assistant/
import { assert, assertEquals, assertMatch } from "jsr:@std/assert@1";
import type { AiClient, AiReply, ChatTurn, ToolDefinition } from "./anthropic.ts";
import {
  type AiSettings,
  type ChatRepo,
  type Conversation,
  generateToken,
  handleWebsiteMessage,
  hashToken,
  isValidToken,
  MAX_GUEST_MESSAGES_PER_HOUR,
  MAX_MESSAGE_CHARS,
  MAX_NEW_CHATS_PER_HOUR,
  MAX_TOOL_ROUNDS,
  nepalMonthStartIso,
  REPLIES,
  type StoredMessage,
  pollWebsiteChat,
  toChatTurns,
  todayNote,
  withNightNote,
} from "./chat.ts";
import { BASE_PROMPT, type KnowledgeItem } from "./prompt.ts";

const TOKEN = "A".repeat(43);
const NOW = new Date("2026-12-13T09:30:00Z");

function fakeRepo(opts: {
  settings?: AiSettings | null;
  spent?: number;
  newChats?: number;
  guestMessages?: number;
  mode?: Conversation["mode"];
  existingHash?: string;
  verifiedBookingId?: string;
  knowledge?: KnowledgeItem[] | Error;
} = {}) {
  const messages: (StoredMessage & { conversation_id: string })[] = [];
  const usage: { cost_usd: number; input_tokens: number; output_tokens: number }[] = [];
  const created: string[] = [];
  const needsHuman: string[] = [];
  const repo: ChatRepo = {
    getSettings: () =>
      Promise.resolve(
        opts.settings === undefined ? { enabled: true, model: "claude-haiku-5-5", monthly_budget_usd: 10 } : opts.settings,
      ),
    findWebsiteConversation: (hash) =>
      Promise.resolve(
        hash === opts.existingHash
          ? { id: "c-existing", mode: opts.mode ?? "ai", verified_booking_id: opts.verifiedBookingId ?? null }
          : null,
      ),
    createWebsiteConversation: (hash) => {
      created.push(hash);
      return Promise.resolve({ id: `c-new-${created.length}`, mode: "ai" });
    },
    countNewConversationsSince: () => Promise.resolve(opts.newChats ?? 0),
    countGuestMessagesSince: () => Promise.resolve(opts.guestMessages ?? 0),
    spentUsdSince: () => Promise.resolve(opts.spent ?? 0),
    saveMessage: (conversation_id, sender, content) => {
      messages.push({ conversation_id, sender, content });
      return Promise.resolve();
    },
    recentMessages: (conversationId, limit) =>
      Promise.resolve(messages.filter((m) => m.conversation_id === conversationId).slice(-limit)),
    saveUsage: (row) => {
      usage.push(row);
      return Promise.resolve();
    },
    touchConversation: () => Promise.resolve(),
    publicKnowledge: () =>
      opts.knowledge instanceof Error ? Promise.reject(opts.knowledge) : Promise.resolve(opts.knowledge ?? []),
    listRooms: () =>
      Promise.resolve([{ id: "r1", room_number: "101", room_type: "Double Studio", price: 3500, status: "available" }]),
    isRoomFree: () => Promise.resolve(true),
    stayPrice: () => Promise.resolve({ nights: 3, pricing_method: "daily", total_amount: 10500 }),
    findBookingForCheck: () => Promise.resolve({ id: "b-12", phone: "9801234567" }),
    bookingSummary: (id) => Promise.resolve(id === "b-12" ? BOOKING : null),
    countFailedChecksSince: () => Promise.resolve(0),
    recordFailedCheck: () => Promise.resolve(),
    setVerifiedBooking: () => Promise.resolve(),
    guestsOnlyKnowledge: () => Promise.resolve([{ title: "Wi-Fi password", category: "wifi", content: "jikmis2026" }]),
    roomVideos: () =>
      Promise.resolve([{ title: "Room 101 tour", file_url: "https://x.supabase.co/v/101.mp4", room_number: "101", room_type: "Double Studio" }]),
    activeDocuments: () =>
      Promise.resolve([{
        title: "House rules",
        description: null,
        visibility: "public" as const,
        storage_bucket: "documents-public" as const,
        storage_path: "a.pdf",
      }]),
    documentLink: (d: { storage_path: string }) => Promise.resolve(`https://x.supabase.co/d/${d.storage_path}`),
    createServiceRequest: () => Promise.resolve(1),
    countAiRequestsSince: () => Promise.resolve(0),
    requestsForBooking: () => Promise.resolve([]),
    markNeedsHuman: (id: string) => {
      needsHuman.push(id);
      return Promise.resolve();
    },
    staffMessagesSince: (_id: string, after: string | null) =>
      Promise.resolve(
        [
          { content: "Hello from reception", created_at: "2026-12-13T09:00:00.000Z" },
          { content: "Your taxi is booked", created_at: "2026-12-13T09:05:00.000Z" },
        ].filter((m) => !after || m.created_at > after),
      ),
  };
  return { repo, messages, usage, created, needsHuman };
}

const BOOKING = {
  booking_number: "JK-00012",
  guest_name: "Pema",
  room_number: "101",
  room_type: "Single Studio",
  check_in: "2026-12-20",
  check_out: "2026-12-23",
  nights: 3,
  guest_count: 1,
  booking_status: "confirmed",
  payment_status: "partial",
  total_amount: 4500,
  advance_paid: 2000,
  remaining_balance: 2500,
};

function fakeAi(reply: Partial<AiReply> | Error = {}) {
  const calls: { model: string; system: string; messages: ChatTurn[]; tools?: ToolDefinition[] }[] = [];
  const ai: AiClient = {
    reply: (opts) => {
      calls.push(opts);
      if (reply instanceof Error) return Promise.reject(reply);
      return Promise.resolve({
        text: "Namaste! How can I help you?",
        stopReason: "end_turn",
        usage: { input_tokens: 1000, output_tokens: 100 },
        content: [{ type: "text", text: "Namaste! How can I help you?" }],
        ...reply,
      });
    },
  };
  return { ai, calls };
}

const deps = (repo: ChatRepo, ai: AiClient) => ({ repo, ai, now: () => NOW, newToken: () => TOKEN });

Deno.test("a first message starts a chat, gets the AI reply and a token", async () => {
  const db = fakeRepo();
  const { ai, calls } = fakeAi();
  const r = await handleWebsiteMessage({ message: "  Hello  " }, deps(db.repo, ai));
  assertEquals(r.status, "ok");
  assertEquals(r.reply, "Namaste! How can I help you?");
  assertEquals(r.token, TOKEN);
  assertEquals(db.created, [await hashToken(TOKEN)]); // only the hash is stored
  assertEquals(db.messages.map((m) => [m.sender, m.content]), [["guest", "Hello"], ["assistant", "Namaste! How can I help you?"]]);
  assertEquals(calls.length, 1);
  assertEquals(calls[0].model, "claude-haiku-5-5");
  assertEquals(calls[0].messages, [
    { role: "user", content: "Hello" },
    {
      role: "system",
      content: "Today's date in Nepal is 2026-12-13 (Sunday). This comes from the apartment's server and is correct.\n" +
        "Reception is open now (08:00 to 22:00 Nepal time).",
    },
  ]);
  assertEquals(calls[0].tools?.map((t) => t.name), ["list_rooms", "check_availability", "verify_booking", "my_booking", "find_room_video", "find_document", "search_documents", "create_service_request", "my_requests", "request_human"]);
});

Deno.test("usage and cost are saved for every AI reply", async () => {
  const db = fakeRepo();
  const { ai } = fakeAi({ usage: { input_tokens: 50_000, output_tokens: 1_000_000 } });
  await handleWebsiteMessage({ message: "Hi" }, deps(db.repo, ai));
  assertEquals(db.usage.length, 1);
  assertEquals(db.usage[0].cost_usd, 0.505); // 50k in at $0.10/M + 1M out at $0.50/M (Haiku 5.5)
});

Deno.test("an existing chat continues without a new token", async () => {
  const db = fakeRepo({ existingHash: await hashToken(TOKEN) });
  const { ai } = fakeAi();
  const r = await handleWebsiteMessage({ message: "Hi again", token: TOKEN }, deps(db.repo, ai));
  assertEquals(r.status, "ok");
  assertEquals(r.token, undefined);
  assertEquals(db.created.length, 0);
  assertEquals(db.messages[0].conversation_id, "c-existing");
});

Deno.test("AI switched OFF: polite reply, no AI call, nothing saved", async () => {
  const db = fakeRepo({ settings: { enabled: false, model: "claude-haiku-5-5", monthly_budget_usd: 10 } });
  const { ai, calls } = fakeAi();
  const r = await handleWebsiteMessage({ message: "Hello" }, deps(db.repo, ai));
  assertEquals(r.status, "off");
  assertEquals(r.reply, REPLIES.off);
  assertEquals(calls.length, 0);
  assertEquals(db.messages.length, 0);
});

Deno.test("missing settings row counts as OFF", async () => {
  const db = fakeRepo({ settings: null });
  const { ai, calls } = fakeAi();
  assertEquals((await handleWebsiteMessage({ message: "Hello" }, deps(db.repo, ai))).status, "off");
  assertEquals(calls.length, 0);
});

Deno.test("a model with no known price is refused (budget can't be measured)", async () => {
  const db = fakeRepo({ settings: { enabled: true, model: "some-unknown-model", monthly_budget_usd: 10 } });
  const { ai, calls } = fakeAi();
  assertEquals((await handleWebsiteMessage({ message: "Hello" }, deps(db.repo, ai))).status, "off");
  assertEquals(calls.length, 0);
});

Deno.test("budget reached: pauses, saves the message for reception, no AI call", async () => {
  const db = fakeRepo({ spent: 10 });
  const { ai, calls } = fakeAi();
  const r = await handleWebsiteMessage({ message: "Room price?" }, deps(db.repo, ai));
  assertEquals(r.status, "paused");
  assertEquals(r.reply, REPLIES.paused);
  assertEquals(calls.length, 0);
  assertEquals(db.messages.map((m) => m.sender), ["guest"]);
});

Deno.test("just under the budget still answers", async () => {
  const db = fakeRepo({ spent: 9.99 });
  const { ai } = fakeAi();
  assertEquals((await handleWebsiteMessage({ message: "Hi" }, deps(db.repo, ai))).status, "ok");
});

Deno.test("too many messages in one chat per hour are limited", async () => {
  const db = fakeRepo({ existingHash: await hashToken(TOKEN), guestMessages: MAX_GUEST_MESSAGES_PER_HOUR });
  const { ai, calls } = fakeAi();
  const r = await handleWebsiteMessage({ message: "Hi", token: TOKEN }, deps(db.repo, ai));
  assertEquals(r.status, "limited");
  assertEquals(calls.length, 0);
});

Deno.test("too many new chats per hour: busy, no chat created", async () => {
  const db = fakeRepo({ newChats: MAX_NEW_CHATS_PER_HOUR });
  const { ai, calls } = fakeAi();
  const r = await handleWebsiteMessage({ message: "Hi" }, deps(db.repo, ai));
  assertEquals(r.status, "busy");
  assertEquals(db.created.length, 0);
  assertEquals(calls.length, 0);
});

Deno.test("reception has taken over: message saved, AI stays quiet", async () => {
  const db = fakeRepo({ existingHash: await hashToken(TOKEN), mode: "human" });
  const { ai, calls } = fakeAi();
  const r = await handleWebsiteMessage({ message: "Hello?", token: TOKEN }, deps(db.repo, ai));
  assertEquals(r.status, "human");
  assertEquals(calls.length, 0);
  assertEquals(db.messages.map((m) => m.sender), ["guest"]);
  // The chat shows as waiting for reception.
  assertEquals(db.needsHuman, ["c-existing"]);
});

Deno.test("AI failure: fixed reception message, nothing invented, no assistant message saved", async () => {
  const db = fakeRepo();
  const { ai } = fakeAi(new Error("Claude API error 529"));
  const r = await handleWebsiteMessage({ message: "Hi" }, deps(db.repo, ai));
  assertEquals(r.status, "error");
  assertEquals(r.reply, REPLIES.error);
  assertEquals(db.messages.map((m) => m.sender), ["guest"]);
  assertEquals(db.usage.length, 0);
});

Deno.test("refused, cut-off or empty AI replies are not shown, but their cost is recorded", async () => {
  for (const bad of [
    { stopReason: "refusal" },
    { stopReason: "max_tokens" },
    { text: null },
  ]) {
    const db = fakeRepo();
    const { ai } = fakeAi(bad);
    const r = await handleWebsiteMessage({ message: "Hi" }, deps(db.repo, ai));
    assertEquals(r.status, "error", JSON.stringify(bad));
    assertEquals(r.reply, REPLIES.error);
    assertEquals(db.usage.length, 1);
    assertEquals(db.messages.map((m) => m.sender), ["guest"]);
  }
});

Deno.test("empty, too long, or badly formed input is rejected before anything else", async () => {
  const db = fakeRepo();
  const { ai, calls } = fakeAi();
  for (const input of [
    { message: "   " },
    { message: 42 },
    { message: "x".repeat(MAX_MESSAGE_CHARS + 1) },
    { message: "Hi", token: "not-a-token" },
  ]) {
    const r = await handleWebsiteMessage(input, deps(db.repo, ai));
    assertEquals(r.status, "invalid");
    assert(r.error);
  }
  assertEquals(calls.length, 0);
  assertEquals(db.messages.length, 0);
});

Deno.test("only the last few messages are sent, starting with the guest", () => {
  const stored: StoredMessage[] = [
    { sender: "assistant", content: "earlier reply" },
    { sender: "system", content: "note" },
    { sender: "guest", content: "q1" },
    { sender: "staff", content: "staff note" },
    { sender: "assistant", content: "a1" },
    { sender: "guest", content: "q2" },
  ];
  // Reception's reply is marked, and joined with the AI reply that follows it.
  assertEquals(toChatTurns(stored), [
    { role: "user", content: "q1" },
    { role: "assistant", content: "[Reply from reception staff] staff note\n\na1" },
    { role: "user", content: "q2" },
  ]);
});

Deno.test("month start is midnight on the 1st in Nepal time", () => {
  assertEquals(nepalMonthStartIso(new Date("2026-12-13T09:30:00Z")), "2026-11-30T18:15:00.000Z");
  // 1 Jan 03:00 Nepal time is 31 Dec 21:15 UTC: still January in Nepal.
  assertEquals(nepalMonthStartIso(new Date("2026-12-31T21:15:00Z")), "2026-12-31T18:15:00.000Z");
});

Deno.test("generated tokens are valid and random", () => {
  const a = generateToken();
  const b = generateToken();
  assert(isValidToken(a) && isValidToken(b));
  assert(a !== b);
  assertMatch(a, /^[A-Za-z0-9_-]{43}$/);
});

Deno.test("the AI Knowledge items are sent with the rules", async () => {
  const db = fakeRepo({
    knowledge: [{ title: "Check-in time", category: "check_in_out", content: "Check-in is from 2 PM." }],
  });
  const { ai, calls } = fakeAi();
  await handleWebsiteMessage({ message: "What time is check-in?" }, deps(db.repo, ai));
  assert(calls[0].system.startsWith(BASE_PROMPT));
  assert(calls[0].system.includes("Check-in is from 2 PM."));
});

Deno.test("if AI Knowledge can't be loaded, the AI still answers with its basic rules", async () => {
  const db = fakeRepo({ knowledge: new Error("database down") });
  const { ai, calls } = fakeAi();
  const r = await handleWebsiteMessage({ message: "Hi" }, deps(db.repo, ai));
  assertEquals(r.status, "ok");
  assert(calls[0].system.startsWith(BASE_PROMPT));
  assert(calls[0].system.includes("(No information has been added yet.)"));
});

/** A fake AI that plays back a list of replies, one per call, and keeps a copy of what it was sent. */
function scriptedAi(replies: Partial<AiReply>[]) {
  const sent: ChatTurn[][] = [];
  const ai: AiClient = {
    reply: (opts) => {
      sent.push(structuredClone(opts.messages));
      const r = replies[Math.min(sent.length - 1, replies.length - 1)];
      return Promise.resolve({
        text: null,
        stopReason: "end_turn",
        usage: { input_tokens: 1000, output_tokens: 100 },
        content: [],
        ...r,
      });
    },
  };
  return { ai, sent };
}

const toolCall = (id: string, name: string, input: unknown) => ({
  stopReason: "tool_use",
  content: [
    { type: "thinking", thinking: "", signature: "sig" },
    { type: "tool_use", id, name, input },
  ],
});

Deno.test("a room tool is run, its result sent back with the AI's full answer, and the final reply shown", async () => {
  const db = fakeRepo();
  const { ai, sent } = scriptedAi([
    toolCall("tu1", "check_availability", { check_in: "2026-12-20", check_out: "2026-12-23" }),
    { text: "Room 101 is free, 3 nights Rs 10,500.", content: [{ type: "text", text: "Room 101 is free, 3 nights Rs 10,500." }] },
  ]);
  const r = await handleWebsiteMessage({ message: "Dec 20-23 room cha?" }, deps(db.repo, ai));
  assertEquals(r.status, "ok");
  assertEquals(r.reply, "Room 101 is free, 3 nights Rs 10,500.");
  assertEquals(sent.length, 2);
  const second = sent[1];
  // [guest, date note, assistant (thinking + tool_use, unchanged), user (tool_result)]
  assertEquals(second[2].role, "assistant");
  assertEquals((second[2].content as { type: string }[]).map((b) => b.type), ["thinking", "tool_use"]);
  const result = (second[3].content as { type: string; tool_use_id: string; content: string; is_error: boolean }[])[0];
  assertEquals(result.type, "tool_result");
  assertEquals(result.tool_use_id, "tu1");
  assertEquals(result.is_error, false);
  assertEquals(JSON.parse(result.content).free_rooms[0].total_price_npr, 10500);
  // Tokens from both calls are saved together, once.
  assertEquals(db.usage.length, 1);
  assertEquals(db.usage[0].input_tokens, 2000);
  // Only the final text is saved as the assistant message.
  assertEquals(db.messages.map((m) => m.sender), ["guest", "assistant"]);
});

Deno.test("too many tool calls in one reply: fixed reception message, cost still saved", async () => {
  const db = fakeRepo();
  const { ai, sent } = scriptedAi([toolCall("tu", "list_rooms", {})]);
  const r = await handleWebsiteMessage({ message: "rooms?" }, deps(db.repo, ai));
  assertEquals(r.status, "error");
  assertEquals(r.reply, REPLIES.error);
  assertEquals(sent.length, MAX_TOOL_ROUNDS + 1);
  assertEquals(db.usage.length, 1);
  assertEquals(db.usage[0].input_tokens, 1000 * (MAX_TOOL_ROUNDS + 1));
});

Deno.test("a bad tool request goes back to the AI as an error, not to the database", async () => {
  const db = fakeRepo();
  const { ai, sent } = scriptedAi([
    toolCall("tu1", "check_availability", { check_in: "2020-01-01", check_out: "2020-01-02" }),
    { text: "Those dates have passed. Which dates would you like?", content: [] },
  ]);
  const r = await handleWebsiteMessage({ message: "Jan 1 2020?" }, deps(db.repo, ai));
  assertEquals(r.status, "ok");
  const result = (sent[1][3].content as { is_error: boolean; content: string }[])[0];
  assertEquals(result.is_error, true);
  assert(result.content.includes("past"));
});

Deno.test("todayNote: gives the Nepal date, weekday, and says it is correct", () => {
  assertEquals(
    todayNote("2026-12-13"),
    "Today's date in Nepal is 2026-12-13 (Sunday). This comes from the apartment's server and is correct.",
  );
});

Deno.test("guests-only info is in the instructions only for a verified chat", async () => {
  const plain = fakeRepo({ existingHash: await hashToken(TOKEN) });
  const a = fakeAi();
  await handleWebsiteMessage({ message: "wifi?", token: TOKEN }, deps(plain.repo, a.ai));
  assert(!a.calls[0].system.includes("jikmis2026"));

  const verified = fakeRepo({ existingHash: await hashToken(TOKEN), verifiedBookingId: "b-12" });
  const b = fakeAi();
  await handleWebsiteMessage({ message: "wifi?", token: TOKEN }, deps(verified.repo, b.ai));
  assert(b.calls[0].system.includes("jikmis2026"));
});

Deno.test("the AI is offered the booking tools", async () => {
  const db = fakeRepo();
  const { ai, calls } = fakeAi();
  await handleWebsiteMessage({ message: "hi" }, deps(db.repo, ai));
  const names = (calls[0].tools ?? []).map((t) => t.name);
  assert(names.includes("verify_booking"));
  assert(names.includes("my_booking"));
});

Deno.test("a room video chosen by the tool is attached to the reply", async () => {
  const db = fakeRepo();
  let n = 0;
  const ai: AiClient = {
    reply: () => {
      n++;
      return Promise.resolve(
        n === 1
          ? {
            text: "",
            stopReason: "tool_use",
            usage: { input_tokens: 10, output_tokens: 5 },
            content: [{ type: "tool_use", id: "t1", name: "find_room_video", input: { room_number: "101" } }],
          }
          : {
            text: "Here is a video of room 101.",
            stopReason: "end_turn",
            usage: { input_tokens: 10, output_tokens: 5 },
            content: [{ type: "text", text: "Here is a video of room 101." }],
          },
      );
    },
  };
  const r = await handleWebsiteMessage({ message: "show me room 101" }, deps(db.repo, ai));
  assertEquals(r.status, "ok");
  assertEquals(r.media, [{ type: "video", url: "https://x.supabase.co/v/101.mp4", title: "Room 101 tour" }]);
});

Deno.test("no media field when no video was chosen", async () => {
  const db = fakeRepo();
  const { ai } = fakeAi();
  const r = await handleWebsiteMessage({ message: "hi" }, deps(db.repo, ai));
  assertEquals(r.media, undefined);
});

Deno.test("find_document: the chosen PDF link is attached by the server", async () => {
  const db = fakeRepo();
  let n = 0;
  const ai: AiClient = {
    reply: () => {
      n++;
      return Promise.resolve(
        n === 1
          ? {
            text: "",
            stopReason: "tool_use",
            usage: { input_tokens: 10, output_tokens: 5 },
            content: [{ type: "tool_use", id: "t1", name: "find_document", input: { about: "house rules" } }],
          }
          : {
            text: "Here are our house rules.",
            stopReason: "end_turn",
            usage: { input_tokens: 10, output_tokens: 5 },
            content: [{ type: "text", text: "Here are our house rules." }],
          },
      );
    },
  };
  const r = await handleWebsiteMessage({ message: "house rules please" }, deps(db.repo, ai));
  assertEquals(r.status, "ok");
  assertEquals(r.media, [{ type: "document", url: "https://x.supabase.co/d/a.pdf", title: "House rules" }]);
});

Deno.test("request_human: the chat is marked as needing reception", async () => {
  const db = fakeRepo();
  let n = 0;
  const ai: AiClient = {
    reply: () => {
      n++;
      return Promise.resolve(
        n === 1
          ? {
            text: "",
            stopReason: "tool_use",
            usage: { input_tokens: 10, output_tokens: 5 },
            content: [{ type: "tool_use", id: "t1", name: "request_human", input: { reason: "wants a person" } }],
          }
          : {
            text: "A receptionist will reply here soon.",
            stopReason: "end_turn",
            usage: { input_tokens: 10, output_tokens: 5 },
            content: [{ type: "text", text: "A receptionist will reply here soon." }],
          },
      );
    },
  };
  const r = await handleWebsiteMessage({ message: "I want to talk to a person" }, deps(db.repo, ai));
  assertEquals(r.status, "ok");
  assertEquals(db.needsHuman, ["c-new-1"]);
});

Deno.test("poll: returns reception replies after the given time, only with a valid chat token", async () => {
  const db = fakeRepo({ existingHash: await hashToken(TOKEN), mode: "human" });
  const all = await pollWebsiteChat({ token: TOKEN }, db.repo);
  assertEquals(all.status, "ok");
  assertEquals(all.mode, "human");
  assertEquals(all.messages?.length, 2);
  const newer = await pollWebsiteChat({ token: TOKEN, after: "2026-12-13T09:00:00.000Z" }, db.repo);
  assertEquals(newer.messages, [{ text: "Your taxi is booked", at: "2026-12-13T09:05:00.000Z" }]);
  // A bad "after" is ignored, not trusted.
  assertEquals((await pollWebsiteChat({ token: TOKEN, after: "not a date" }, db.repo)).messages?.length, 2);
  // Wrong or unknown token: nothing.
  assertEquals((await pollWebsiteChat({ token: "bad" }, db.repo)).status, "invalid");
  assertEquals((await pollWebsiteChat({ token: "B".repeat(43) }, db.repo)).status, "invalid");
});

Deno.test("night mode: AI is told reception is closed, and request_human gets the night note", async () => {
  const db = fakeRepo();
  const seen: unknown[] = [];
  let n = 0;
  const ai: AiClient = {
    reply: (opts) => {
      n++;
      seen.push(JSON.parse(JSON.stringify(opts.messages)));
      return Promise.resolve(
        n === 1
          ? {
            text: "",
            stopReason: "tool_use",
            usage: { input_tokens: 10, output_tokens: 5 },
            content: [{ type: "tool_use", id: "t1", name: "request_human", input: {} }],
          }
          : {
            text: "Reception will reply after 8 AM.",
            stopReason: "end_turn",
            usage: { input_tokens: 10, output_tokens: 5 },
            content: [{ type: "text", text: "Reception will reply after 8 AM." }],
          },
      );
    },
  };
  // 18:00 UTC = 23:45 in Nepal.
  const night = { repo: db.repo, ai, now: () => new Date("2026-12-13T18:00:00Z"), newToken: () => TOKEN };
  const r = await handleWebsiteMessage({ message: "I need a person" }, night);
  assertEquals(r.status, "ok");
  const first = seen[0] as { role: string; content: string }[];
  assert(first.at(-1)!.content.includes("Reception is CLOSED now"));
  const second = seen[1] as { role: string; content: unknown }[];
  const toolResult = (second.at(-1)!.content as { content: string }[])[0].content;
  assert(JSON.parse(toolResult).night_mode.includes("after 08:00"));
  // The chat is still marked for reception, to see in the morning.
  assertEquals(db.needsHuman, ["c-new-1"]);
});

Deno.test("withNightNote leaves errors and daytime results alone", () => {
  const ok = { content: JSON.stringify({ requested: true }), isError: false };
  assertEquals(withNightNote(ok, null), ok);
  const err = { content: "failed", isError: true };
  assertEquals(withNightNote(err, "closed"), err);
  assertEquals(JSON.parse(withNightNote(ok, "closed").content).night_mode, "closed");
});

Deno.test("staff phones hear about every saved message, and only those", async () => {
  const alerts: string[] = [];
  const send = (opts: Parameters<typeof fakeRepo>[0], message = "Hi") =>
    handleWebsiteMessage({ message, token: opts?.existingHash ? TOKEN : undefined }, {
      ...deps(fakeRepo(opts).repo, fakeAi().ai),
      onGuestMessage: (chat, text) => void alerts.push(`${chat}: ${text}`),
    });
  const existingHash = await hashToken(TOKEN);
  await send({}, " Hello ");
  await send({ existingHash, mode: "human" }, "Anyone?");
  await send({ spent: 10 }, "Paused");
  assertEquals(alerts.map((a) => a.split(": ")[1]), ["Hello", "Anyone?", "Paused"]);
  await send({ existingHash, guestMessages: MAX_GUEST_MESSAGES_PER_HOUR });
  await send({ settings: null });
  assertEquals(alerts.length, 3);
});
