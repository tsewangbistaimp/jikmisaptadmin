// Tests for reception's WhatsApp replies from the AI Chats page (Step 16).
import { assertEquals } from "jsr:@std/assert@1";
import { handleStaffWhatsAppReply, type StaffChatInfo, type StaffReplyRepo } from "./whatsapp_staff_reply.ts";

const NOW = new Date("2026-12-13T09:30:00Z");
const ID = "11111111-2222-3333-4444-555555555555";

function setup(opts: { chat?: StaffChatInfo | null; lastGuest?: string | null; saveError?: string; sendError?: string } = {}) {
  const saved: string[] = [];
  const notes: string[] = [];
  const sent: string[] = [];
  const repo: StaffReplyRepo = {
    chatInfo: () =>
      Promise.resolve(opts.chat === undefined ? { channel: "whatsapp", whatsapp_phone: "9779812345678", mode: "human" } : opts.chat),
    lastGuestMessageAt: () => Promise.resolve(opts.lastGuest === undefined ? "2026-12-13T08:00:00Z" : opts.lastGuest),
    saveStaffReply: (_id, text) => {
      if (opts.saveError) return Promise.resolve({ ok: false, error: opts.saveError });
      saved.push(text);
      return Promise.resolve({ ok: true });
    },
    addNote: (_id, note) => {
      notes.push(note);
      return Promise.resolve();
    },
  };
  const send = (to: string, body: string) => {
    sent.push(`${to}:${body}`);
    return Promise.resolve(opts.sendError ? { ok: false as const, error: opts.sendError } : { ok: true as const });
  };
  return { repo, send, saved, notes, sent };
}

Deno.test("a reply is saved and sent on WhatsApp", async () => {
  const s = setup();
  const r = await handleStaffWhatsAppReply({ conversation_id: ID, text: " Taxi at 9 " }, s.repo, s.send, NOW);
  assertEquals(r, { status: 200 });
  assertEquals(s.saved, ["Taxi at 9"]);
  assertEquals(s.sent, ["9779812345678:Taxi at 9"]);
});

Deno.test("bad input is refused before anything is saved", async () => {
  const s = setup();
  assertEquals((await handleStaffWhatsAppReply({ conversation_id: "x", text: "hi" }, s.repo, s.send, NOW)).status, 400);
  assertEquals((await handleStaffWhatsAppReply({ conversation_id: ID, text: "  " }, s.repo, s.send, NOW)).status, 400);
  assertEquals((await handleStaffWhatsAppReply({ conversation_id: ID, text: "a".repeat(2001) }, s.repo, s.send, NOW)).status, 400);
  assertEquals(s.saved.length + s.sent.length, 0);
});

Deno.test("not found (or not staff), website chat, or not taken over", async () => {
  for (
    const [chat, status] of [
      [null, 404],
      [{ channel: "website", whatsapp_phone: null, mode: "human" }, 400],
      [{ channel: "whatsapp", whatsapp_phone: "977", mode: "ai" }, 409],
    ] as const
  ) {
    const s = setup({ chat: chat as StaffChatInfo | null });
    assertEquals((await handleStaffWhatsAppReply({ conversation_id: ID, text: "hi" }, s.repo, s.send, NOW)).status, status);
    assertEquals(s.sent.length, 0);
  }
});

Deno.test("more than 24 hours after the guest's last message: refused", async () => {
  const s = setup({ lastGuest: "2026-12-12T09:00:00Z" });
  const r = await handleStaffWhatsAppReply({ conversation_id: ID, text: "hi" }, s.repo, s.send, NOW);
  assertEquals(r.status, 409);
  assertEquals(s.saved.length + s.sent.length, 0);
});

Deno.test("the database refuses (not staff): nothing is sent", async () => {
  const s = setup({ saveError: "Only staff can reply" });
  const r = await handleStaffWhatsAppReply({ conversation_id: ID, text: "hi" }, s.repo, s.send, NOW);
  assertEquals(r.status, 403);
  assertEquals(s.sent.length, 0);
});

Deno.test("WhatsApp refuses: a note is added and staff see why", async () => {
  const s = setup({ sendError: "Number not on WhatsApp" });
  const r = await handleStaffWhatsAppReply({ conversation_id: ID, text: "hi" }, s.repo, s.send, NOW);
  assertEquals(r.status, 502);
  assertEquals(s.notes, ["Not delivered on WhatsApp: Number not on WhatsApp"]);
});
