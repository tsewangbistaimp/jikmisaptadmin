// Tests for alerts on staff phones (phone alerts, Step 3).
import { assert, assertEquals } from "jsr:@std/assert@1";
import { Buffer } from "node:buffer";
import { createECDH, randomBytes } from "node:crypto";
import ece from "npm:http_ece@1.2.0";
import webpush from "npm:web-push@3.6.7";
import { alertContent, type AlertChat, type AlertDeps, type AlertPhone, alertStaff } from "./guest_alerts.ts";

const CHAT = "5c53aaaa-1111-4222-8333-444455556666";
const website: AlertChat = { id: CHAT, channel: "website", phone: null, guestName: null };
const keys = webpush.generateVAPIDKeys();

function newPhone(endpoint: string) {
  const ecdh = createECDH("prime256v1");
  ecdh.generateKeys();
  const secret = randomBytes(16);
  const phone: AlertPhone = { endpoint, p256dh: ecdh.getPublicKey("base64url"), auth: secret.toString("base64url") };
  const open = (body: Uint8Array) =>
    JSON.parse(ece.decrypt(Buffer.from(body), { version: "aes128gcm", privateKey: ecdh, authSecret: secret }).toString());
  return { phone, open };
}

async function run(phones: AlertPhone[], answers: (number | "down")[], extra: Partial<AlertDeps> = {}) {
  const sent: { url: string; headers: Headers; body: Uint8Array }[] = [];
  const forgotten: string[] = [];
  const errors: string[] = [];
  const log = console.error;
  console.error = (...a: unknown[]) => void errors.push(a.join(" "));
  try {
    await alertStaff(CHAT, "Is a room free?", {
      keys,
      phones: () => Promise.resolve(phones),
      chat: () => Promise.resolve(website),
      forget: (e) => Promise.resolve(void forgotten.push(e)),
      wait: () => Promise.resolve(),
      fetch: ((url: string, init: RequestInit) => {
        sent.push({ url, headers: new Headers(init.headers), body: init.body as Uint8Array });
        const a = answers.shift() ?? 201;
        return a === "down" ? Promise.reject(new Error("down")) : Promise.resolve(new Response(null, { status: a }));
      }) as typeof fetch,
      ...extra,
    });
  } finally {
    console.error = log;
  }
  return { sent, forgotten, errors };
}

Deno.test("the alert shows who wrote, where, and the message", () => {
  assertEquals(alertContent(website, " Is a\nroom free? "), {
    title: "Visitor 5C53 · Website",
    body: "Is a room free?",
    url: `/ai-chats?chat=${CHAT}`,
    tag: `chat-${CHAT}`,
  });
  const whatsapp: AlertChat = { ...website, channel: "whatsapp", phone: "9779811111101" };
  assertEquals(alertContent(whatsapp, "Hi").title, "+9779811111101 · WhatsApp");
  assertEquals(alertContent({ ...whatsapp, guestName: "Pema Sherpa" }, "Hi").title, "Pema Sherpa · WhatsApp");
  assertEquals(
    alertContent(whatsapp, "(The guest sent a voice message that the assistant can't read.)").body,
    "Sent a voice message",
  );
  assertEquals([...alertContent(website, "🙏".repeat(500)).body].length, 140);
});

Deno.test("each phone gets an alert that only it can open", async () => {
  const a = newPhone("https://web.push.apple.com/a");
  const b = newPhone("https://fcm.googleapis.com/fcm/send/b");
  const r = await run([a.phone, b.phone], []);
  assertEquals(r.sent.map((s) => s.url), [a.phone.endpoint, b.phone.endpoint]);
  assertEquals(a.open(r.sent[0].body).body, "Is a room free?");
  assertEquals(b.open(r.sent[1].body).url, `/ai-chats?chat=${CHAT}`);
  let opened = true;
  try {
    a.open(r.sent[1].body);
  } catch {
    opened = false;
  }
  assert(!opened);
  const h = r.sent[0].headers;
  assertEquals([h.get("urgency"), h.get("ttl"), h.get("content-encoding")], ["high", "86400", "aes128gcm"]);
  assert(/^[A-Za-z0-9_-]{1,32}$/.test(h.get("topic")!));
  assertEquals(r.errors, []);
});

Deno.test("the signature is real, is for that service, and is used again", async () => {
  const a = newPhone("https://web.push.apple.com/a");
  const first = (await run([a.phone], [])).sent[0].headers.get("authorization")!;
  const [, jwt, k] = first.match(/^vapid t=(.+), k=(.+)$/)!;
  assertEquals(k, keys.publicKey);
  const [head, claims, sig] = jwt.split(".");
  const pub = await crypto.subtle.importKey(
    "raw", Buffer.from(k, "base64url"), { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"],
  );
  assert(await crypto.subtle.verify(
    { name: "ECDSA", hash: "SHA-256" }, pub, Buffer.from(sig, "base64url"), new TextEncoder().encode(`${head}.${claims}`),
  ));
  const c = JSON.parse(Buffer.from(claims, "base64url").toString());
  assertEquals([c.aud, c.sub], ["https://web.push.apple.com", "https://jikmisaptadmin.tsewangbista.com"]);
  assert(c.exp > Date.now() / 1000 && c.exp < Date.now() / 1000 + 86400);
  assertEquals((await run([a.phone], [])).sent[0].headers.get("authorization"), first);
});

Deno.test("a phone that is gone is forgotten, the others still get theirs", async () => {
  const phones = ["a", "b", "c"].map((n) => newPhone(`https://web.push.apple.com/${n}`).phone);
  const r = await run(phones, [410, 201, 404]);
  assertEquals(r.forgotten, [phones[0].endpoint, phones[2].endpoint]);
  assertEquals([r.sent.length, r.errors.length], [3, 0]);
});

Deno.test("a short problem is tried once more, a refusal is not", async () => {
  const { phone } = newPhone("https://web.push.apple.com/a");
  assertEquals((await run([phone], [503, 201])).errors, []);
  assertEquals((await run([phone], ["down", 201])).sent.length, 2);
  assertEquals((await run([phone], [500, 500, 201])).sent.length, 2);
  const refused = await run([phone], [403]);
  assertEquals([refused.sent.length, refused.forgotten.length, refused.errors], [1, 0, ["guest-alerts: alert not accepted (403)"]]);
});

Deno.test("nothing here can stop the chat, and the log has no guest details", async () => {
  const { phone } = newPhone("https://web.push.apple.com/a");
  for (
    const extra of [
      { keys: null },
      { phones: () => Promise.reject(new Error("could not load the staff phones")) },
      { phones: () => Promise.resolve([{ ...phone, p256dh: "broken" }]) },
    ] as Partial<AlertDeps>[]
  ) {
    const r = await run([phone], [], extra);
    assertEquals([r.sent.length, r.errors.length], [0, 1]);
    assert(!r.errors[0].includes("room free"));
  }
  assertEquals((await run([], [])).sent.length, 0);
});
