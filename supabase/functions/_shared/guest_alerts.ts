// Phone alerts, Step 3: tells staff phones that a guest wrote.
//
// Used by assistant-chat (website) and whatsapp-webhook (WhatsApp), after the
// guest's message is saved. It runs next to the AI's answer and never stops or
// slows it: a problem here is only written to the log, without names, numbers
// or message text.
//
// Every phone or computer where active staff pressed "Turn on alerts"
// (public.push_subscriptions, Step 2) gets one alert. The text is locked with
// that phone's own keys, so Apple or Google can't read it. An alert opens the
// guest's chat, and a newer message of the same guest replaces the older one.
//
// Secrets: VAPID_PUBLIC_KEY and VAPID_PRIVATE_KEY. The public one must be the
// same as VAPID_PUBLIC_KEY in src/lib/push-alerts.ts.

import type { SupabaseClient } from "npm:@supabase/supabase-js@2";
// @ts-types="npm:@types/web-push@3.6.4"
import webpush from "npm:web-push@3.6.7";
import { UNREADABLE_PREFIX } from "./assistant/whatsapp_chat.ts";

const SITE = "https://jikmisaptadmin.tsewangbista.com";
/** The alert services keep an alert this long for a phone that is off. */
const KEEP_SECONDS = 24 * 60 * 60;
const MAX_BODY_CHARS = 140;
const SEND_TIMEOUT_MS = 10_000;
/** Apple asks not to make a new signature more than once an hour. */
const SIGNATURE_REUSE_MS = 6 * 60 * 60 * 1000;
const SIGNATURE_VALID_SECONDS = 12 * 60 * 60;

export interface AlertPhone {
  endpoint: string;
  p256dh: string;
  auth: string;
}

export interface AlertChat {
  id: string;
  channel: "website" | "whatsapp";
  phone: string | null;
  /** Only for guests who showed their booking. */
  guestName: string | null;
}

export interface AlertKeys {
  publicKey: string;
  privateKey: string;
}

export interface AlertDeps {
  keys: AlertKeys | null;
  /** Phones of active staff with alerts on. */
  phones(): Promise<AlertPhone[]>;
  chat(id: string): Promise<AlertChat | null>;
  /** The phone turned alerts off or removed the app. */
  forget(endpoint: string): Promise<void>;
  fetch?: typeof fetch;
  wait?: (ms: number) => Promise<unknown>;
  now?: () => number;
}

/** What public/push-worker.js shows. */
export function alertContent(chat: AlertChat, message: string) {
  const name = chat.guestName ?? (chat.phone ? `+${chat.phone}` : `Visitor ${chat.id.slice(0, 4).toUpperCase()}`);
  // "(The guest sent a photo that the assistant can't read.)" -> "Sent a photo"
  const unreadable = message.startsWith(UNREADABLE_PREFIX)
    ? message.slice(UNREADABLE_PREFIX.length).split(" that ")[0]
    : null;
  const text = unreadable ? `Sent a ${unreadable}` : message.replace(/\s+/g, " ").trim();
  const letters = [...text];
  return {
    title: `${name} · ${chat.channel === "whatsapp" ? "WhatsApp" : "Website"}`,
    body: letters.length > MAX_BODY_CHARS ? `${letters.slice(0, MAX_BODY_CHARS - 1).join("")}…` : text,
    url: `/ai-chats?chat=${chat.id}`,
    tag: `chat-${chat.id}`,
  };
}

const signatures = new Map<string, { header: string; madeAt: number }>();

/** Proves to the alert service that we sent it. Made once per service. */
function signature(service: string, keys: AlertKeys, now: number): string {
  const id = `${service} ${keys.publicKey}`;
  const made = signatures.get(id);
  if (made && now - made.madeAt < SIGNATURE_REUSE_MS) return made.header;
  const { Authorization: header } = webpush.getVapidHeaders(
    service,
    SITE,
    keys.publicKey,
    keys.privateKey,
    "aes128gcm",
    Math.floor(now / 1000) + SIGNATURE_VALID_SECONDS,
  );
  signatures.set(id, { header, madeAt: now });
  return header;
}

async function sendTo(phone: AlertPhone, payload: string, topic: string, keys: AlertKeys, deps: AlertDeps): Promise<void> {
  const send = deps.fetch ?? fetch;
  const wait = deps.wait ?? ((ms: number) => new Promise((done) => setTimeout(done, ms)));
  const { cipherText } = webpush.encrypt(phone.p256dh, phone.auth, payload, "aes128gcm");
  const authorization = signature(new URL(phone.endpoint).origin, keys, (deps.now ?? Date.now)());
  for (let attempt = 1;; attempt++) {
    let status = 0; // 0: no answer
    try {
      const res = await send(phone.endpoint, {
        method: "POST",
        headers: {
          Authorization: authorization,
          "Content-Encoding": "aes128gcm",
          "Content-Type": "application/octet-stream",
          TTL: String(KEEP_SECONDS),
          Urgency: "high",
          Topic: topic,
        },
        body: new Uint8Array(cipherText),
        redirect: "manual",
        signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
      });
      status = res.status;
      await res.body?.cancel();
    } catch {
      // Tried once more below.
    }
    if (status >= 200 && status < 300) return;
    if (status === 404 || status === 410) return await deps.forget(phone.endpoint);
    const short = status === 0 || status === 429 || status >= 500;
    if (!short || attempt === 2) throw new Error(`alert not accepted (${status || "no answer"})`);
    await wait(1000);
  }
}

/** Alerts all staff phones about one saved guest message. Never throws. */
export async function alertStaff(chatId: string, message: string, deps: AlertDeps): Promise<void> {
  try {
    if (!deps.keys) throw new Error("missing VAPID_PUBLIC_KEY or VAPID_PRIVATE_KEY");
    const { keys } = deps;
    const [phones, chat] = await Promise.all([deps.phones(), deps.chat(chatId)]);
    if (phones.length === 0 || !chat) return;
    const payload = JSON.stringify(alertContent(chat, message));
    // While a phone is off, only the newest alert of each chat is kept for it.
    const topic = chatId.replaceAll("-", "");
    const results = await Promise.allSettled(phones.map((p) => sendTo(p, payload, topic, keys, deps)));
    for (const r of results) {
      if (r.status === "rejected") console.error("guest-alerts:", r.reason instanceof Error ? r.reason.message : "failed");
    }
  } catch (err) {
    console.error("guest-alerts:", err instanceof Error ? err.message : "failed");
  }
}

// deno-lint-ignore no-explicit-any
const one = (v: any) => (Array.isArray(v) ? v[0] : v) ?? null;

/** The real database and secrets. db must use the service-role key. */
export function alertDeps(db: SupabaseClient): AlertDeps {
  const publicKey = Deno.env.get("VAPID_PUBLIC_KEY")?.trim();
  const privateKey = Deno.env.get("VAPID_PRIVATE_KEY")?.trim();
  return {
    keys: publicKey && privateKey ? { publicKey, privateKey } : null,
    async phones() {
      const { data, error } = await db
        .from("push_subscriptions")
        .select("endpoint, p256dh, auth, staff:profiles!inner(status)")
        .eq("staff.status", "active");
      if (error) throw new Error("could not load the staff phones");
      return (data ?? []) as unknown as AlertPhone[];
    },
    async chat(id) {
      const { data, error } = await db
        .from("ai_conversations")
        .select("id, channel, whatsapp_phone, booking:bookings!ai_conversations_verified_booking_id_fkey(guests(full_name))")
        .eq("id", id)
        .maybeSingle();
      if (error) throw new Error("could not load the chat");
      if (!data) return null;
      return {
        id: data.id,
        channel: data.channel,
        phone: data.whatsapp_phone,
        guestName: one(one(data.booking)?.guests)?.full_name ?? null,
      };
    },
    async forget(endpoint) {
      const { error } = await db.from("push_subscriptions").delete().eq("endpoint", endpoint);
      if (error) throw new Error("could not remove an old phone");
    },
  };
}
