// Tests for the WhatsApp webhook rules, with fake Meta reports signed the
// same way Meta signs them. No database is used.
// Run with:  npx deno test --node-modules-dir=none supabase/functions/_shared/whatsapp_webhook_test.ts
import { assert, assertEquals } from "jsr:@std/assert@1";
import {
  type DeliveryStatus,
  handleWebhookPost,
  parseIncomingMessages,
  parseStatusUpdates,
  planStatusUpdate,
  type StatusPatch,
  verifySubscription,
  type WebhookRepo,
} from "./whatsapp_webhook.ts";

const SECRET = "test-app-secret";

async function sign(body: string, secret = SECRET): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", key, enc.encode(body)));
  return "sha256=" + Array.from(sig, (b) => b.toString(16).padStart(2, "0")).join("");
}

function statusPayload(statuses: unknown[], extra: Record<string, unknown> = {}) {
  return {
    object: "whatsapp_business_account",
    entry: [{ id: "WABA", changes: [{ field: "messages", value: { messaging_product: "whatsapp", statuses, ...extra } }] }],
  };
}

/** A fake notification_log that applies the same "only move forward" filter. */
function fakeRepo(initial: Record<string, DeliveryStatus | null>) {
  const rows: Record<string, { delivery_status: DeliveryStatus | null } & Omit<Partial<StatusPatch>, "delivery_status">> = {};
  for (const [id, s] of Object.entries(initial)) rows[id] = { delivery_status: s };
  const repo: WebhookRepo = {
    applyStatus(messageId, patch, allowedFrom) {
      const row = rows[messageId];
      if (row && allowedFrom.includes(row.delivery_status)) Object.assign(row, patch);
      return Promise.resolve();
    },
  };
  return { repo, rows };
}

// ---- GET handshake ----------------------------------------------------------

Deno.test("the handshake answers only with the right verify token", () => {
  const ok = new URLSearchParams({ "hub.mode": "subscribe", "hub.verify_token": "my-token", "hub.challenge": "12345" });
  assertEquals(verifySubscription(ok, "my-token"), "12345");
  assertEquals(verifySubscription(ok, "other-token"), null);
  assertEquals(verifySubscription(ok, undefined), null);
  assertEquals(verifySubscription(new URLSearchParams({ ...Object.fromEntries(ok), "hub.mode": "unsubscribe" }), "my-token"), null);
  assertEquals(verifySubscription(new URLSearchParams({ "hub.mode": "subscribe", "hub.verify_token": "my-token" }), "my-token"), null);
});

// ---- Reading reports ----------------------------------------------------------

Deno.test("delivery reports are read; guest messages and junk are ignored", () => {
  const payload = statusPayload(
    [
      { id: "wamid.A", status: "delivered", timestamp: "1765618200", recipient_id: "9779812345678" },
      { id: "wamid.B", status: "failed", timestamp: "1765618200", errors: [{ code: 131026, title: "Message undeliverable" }] },
      { id: "wamid.C", status: "deleted", timestamp: "1765618200" },
      { status: "read" },
    ],
    { messages: [{ from: "9779812345678", text: { body: "hello" } }] },
  );
  assertEquals(parseStatusUpdates(payload), [
    { messageId: "wamid.A", status: "delivered", at: "2025-12-13T09:30:00.000Z" },
    { messageId: "wamid.B", status: "failed", at: "2025-12-13T09:30:00.000Z", errorCode: 131026 },
  ]);
  assertEquals(parseStatusUpdates({ object: "page", entry: [] }), []);
  assertEquals(parseStatusUpdates(null), []);
  assertEquals(parseStatusUpdates({ object: "whatsapp_business_account", entry: [{ changes: [{ field: "account_update", value: {} }] }] }), []);
});

Deno.test("failed reports get a plain-language reason", () => {
  const plan = planStatusUpdate({ messageId: "x", status: "failed", at: "2026-12-13T09:30:00.000Z", errorCode: 131026 });
  assertEquals(plan.patch.status, "failed");
  assertEquals(plan.patch.delivery_status, "failed");
  assert(plan.patch.failure_reason!.includes("cannot receive WhatsApp"));
  assertEquals(plan.allowedFrom.includes("read"), false);
});

// ---- POST handling ------------------------------------------------------------

Deno.test("a correctly signed report updates the matching message", async () => {
  const db = fakeRepo({ "wamid.A": "sent" });
  const body = JSON.stringify(statusPayload([{ id: "wamid.A", status: "delivered", timestamp: "1765618200" }]));
  const result = await handleWebhookPost(body, await sign(body), SECRET, db.repo);
  assertEquals(result, { status: 200, applied: 1 });
  assertEquals(db.rows["wamid.A"].delivery_status, "delivered");
  assertEquals(db.rows["wamid.A"].delivered_at, "2025-12-13T09:30:00.000Z");
});

Deno.test("an unsigned or wrongly signed report is refused and changes nothing", async () => {
  const db = fakeRepo({ "wamid.A": "sent" });
  const body = JSON.stringify(statusPayload([{ id: "wamid.A", status: "read", timestamp: "1765618200" }]));
  assertEquals((await handleWebhookPost(body, null, SECRET, db.repo)).status, 401);
  assertEquals((await handleWebhookPost(body, await sign(body, "wrong-secret"), SECRET, db.repo)).status, 401);
  const tampered = body.replace("read", "failed");
  assertEquals((await handleWebhookPost(tampered, await sign(body), SECRET, db.repo)).status, 401);
  assertEquals(db.rows["wamid.A"].delivery_status, "sent");
});

Deno.test("status never goes backwards: a late 'delivered' can't undo 'read'", async () => {
  const db = fakeRepo({ "wamid.A": "sent" });
  for (const status of ["read", "delivered", "sent"]) {
    const body = JSON.stringify(statusPayload([{ id: "wamid.A", status, timestamp: "1765618200" }]));
    await handleWebhookPost(body, await sign(body), SECRET, db.repo);
  }
  assertEquals(db.rows["wamid.A"].delivery_status, "read");
});

Deno.test("a 'failed' report marks the message failed, but never after it was read", async () => {
  const db = fakeRepo({ "wamid.A": "sent", "wamid.B": "read" });
  const body = JSON.stringify(statusPayload([
    { id: "wamid.A", status: "failed", timestamp: "1765618200", errors: [{ code: 131026 }] },
    { id: "wamid.B", status: "failed", timestamp: "1765618200", errors: [{ code: 131026 }] },
  ]));
  await handleWebhookPost(body, await sign(body), SECRET, db.repo);
  assertEquals(db.rows["wamid.A"].status, "failed");
  assertEquals(db.rows["wamid.A"].delivery_status, "failed");
  assertEquals(db.rows["wamid.B"].delivery_status, "read");
});

Deno.test("a report for an unknown message changes nothing", async () => {
  const db = fakeRepo({ "wamid.A": "sent" });
  const body = JSON.stringify(statusPayload([{ id: "wamid.OTHER", status: "read", timestamp: "1765618200" }]));
  assertEquals((await handleWebhookPost(body, await sign(body), SECRET, db.repo)).status, 200);
  assertEquals(db.rows["wamid.A"].delivery_status, "sent");
  assertEquals(db.rows["wamid.OTHER"], undefined);
});

Deno.test("a signed body that isn't JSON gets 400; a failing save still answers 200", async () => {
  assertEquals((await handleWebhookPost("not json", await sign("not json"), SECRET, fakeRepo({}).repo)).status, 400);
  const broken: WebhookRepo = { applyStatus: () => Promise.reject(new Error("db down")) };
  const body = JSON.stringify(statusPayload([{ id: "wamid.A", status: "read", timestamp: "1765618200" }]));
  assertEquals(await handleWebhookPost(body, await sign(body), SECRET, broken), { status: 200, applied: 0 });
});

// ---- Guest messages (AI assistant, Step 16) ----------------------------------------

function messagePayload(messages: unknown[], phoneNumberId = "PHONE-1") {
  return {
    object: "whatsapp_business_account",
    entry: [{
      id: "WABA",
      changes: [{
        field: "messages",
        value: { messaging_product: "whatsapp", metadata: { phone_number_id: phoneNumberId }, messages },
      }],
    }],
  };
}

Deno.test("guest messages to our number are read; others are skipped", () => {
  const payload = messagePayload([
    { from: "9779812345678", id: "wamid.1", timestamp: "1765618200", type: "text", text: { body: "Hello" } },
    { from: "9779812345678", id: "wamid.2", timestamp: "1765618200", type: "image", image: { id: "M" } },
    { from: "9779812345678", id: "wamid.6", timestamp: "1765618200", type: "audio", audio: { id: "A1", voice: true } },
    { from: "9779812345678", id: "wamid.3", type: "reaction", reaction: { emoji: "👍" } },
    { from: "9779812345678", id: "wamid.4", type: "unsupported" },
    { id: "wamid.5", type: "text", text: { body: "no sender" } },
  ]);
  assertEquals(parseIncomingMessages(payload, "PHONE-1"), [
    { from: "9779812345678", messageId: "wamid.1", type: "text", text: "Hello", timestamp: 1765618200 },
    { from: "9779812345678", messageId: "wamid.2", type: "image", timestamp: 1765618200 },
    { from: "9779812345678", messageId: "wamid.6", type: "audio", audioId: "A1", timestamp: 1765618200 },
  ]);
  assertEquals(parseIncomingMessages(payload, "OTHER"), []);
  assertEquals(parseIncomingMessages(payload, ""), []);
  assertEquals(parseIncomingMessages(statusPayload([{ id: "x", status: "sent" }]), "PHONE-1"), []);
});

Deno.test("guest messages are only passed on after the signature check", async () => {
  const body = JSON.stringify(messagePayload([{ from: "977", id: "wamid.1", type: "text", text: { body: "Hi" } }]));
  const seen: unknown[] = [];
  const db = fakeRepo({});
  assertEquals((await handleWebhookPost(body, null, SECRET, db.repo, (p) => seen.push(p))).status, 401);
  assertEquals(seen.length, 0);
  assertEquals((await handleWebhookPost(body, await sign(body), SECRET, db.repo, (p) => seen.push(p))).status, 200);
  assertEquals(seen.length, 1);
});
