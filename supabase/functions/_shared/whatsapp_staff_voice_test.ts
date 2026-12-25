// Tests for reception's voice messages (chat upgrade, Phase 6).
import { assert, assertEquals } from "jsr:@std/assert@1";
import type { AudioRecord } from "./whatsapp_audio.ts";
import { MAX_VOICE_NOTE_BYTES, readStaffVoice, sendStaffVoice, type StaffVoice } from "./whatsapp_staff_voice.ts";

function ogg(seconds: number, channels = 1, size = 200) {
  const bytes = new Uint8Array(size);
  const text = (at: number, s: string) => bytes.set(new TextEncoder().encode(s), at);
  text(0, "OggS");
  text(28, "OpusHead");
  bytes[36] = 1;
  bytes[37] = channels;
  text(size - 80, "OggS");
  new DataView(bytes.buffer).setBigInt64(size - 74, BigInt(48_000 * seconds), true);
  return bytes;
}
const mp4 = (size = 100) => {
  const bytes = new Uint8Array(size);
  bytes.set(new TextEncoder().encode("ftyp"), 4);
  return bytes;
};

Deno.test("the file is checked by what is in it", () => {
  const read = (b: Uint8Array<ArrayBuffer>) => {
    const r = readStaffVoice(b);
    return "error" in r ? r.error : [r.type, r.voiceNote, r.seconds];
  };
  assertEquals(read(ogg(7)), ["audio/ogg", true, 7]);
  assertEquals(read(mp4()), ["audio/mp4", false, null]);
  assert(String(read(ogg(7, 2))).includes("can't use")); // two channels
  assert(String(read(ogg(200, 1, MAX_VOICE_NOTE_BYTES + 1))).includes("too long"));
  assert(String(read(mp4(5 * 1024 * 1024 + 1))).includes("too long"));
  assertEquals(read(new TextEncoder().encode("<html>not audio</html>")), "This is not a voice recording.");
  assertEquals(read(new Uint8Array()), "This is not a voice recording.");
});

async function send(voice: StaffVoice, fail: { store?: boolean; upload?: boolean; send?: boolean } = {}) {
  const log: string[] = [];
  const saved: AudioRecord[] = [];
  const error = { code: 0, message: "WhatsApp said no", retryable: false };
  const result = await sendStaffVoice("977", voice, { conversationId: "chat-1", messageId: "m1" }, {
    store: (path) => (fail.store ? Promise.reject(new Error("down")) : Promise.resolve(void log.push(`store ${path.split("/")[0]}`))),
    saveAudio: (_id, r) => Promise.resolve(void saved.push(r)),
    upload: (_b, type) => Promise.resolve(fail.upload ? { ok: false, error } : (log.push(`upload ${type}`), { ok: true, mediaId: "MEDIA" })),
    send: (to, id, note) => Promise.resolve(fail.send ? { ok: false, error } : (log.push(`send ${to} ${id} ${note}`), { ok: true, messageId: "wamid.1" })),
  });
  return { result, log: log.sort(), saved };
}

Deno.test("it is kept with the chat and sent as a voice note", async () => {
  const voice = readStaffVoice(ogg(7)) as StaffVoice;
  const r = await send(voice);
  assertEquals(r.result, { ok: true, messageId: "wamid.1" });
  assertEquals(r.log, ["send 977 MEDIA true", "store chat-1", "upload audio/ogg"]);
  assert(r.saved[0].audio_status === "ready" && r.saved[0].audio_seconds === 7);
  assertEquals((await send(readStaffVoice(mp4()) as StaffVoice)).log[0], "send 977 MEDIA false");
});

Deno.test("a problem is reported in plain words, and nothing is sent without its recording", async () => {
  const voice = readStaffVoice(ogg(7)) as StaffVoice;
  for (const fail of [{ upload: true }, { send: true }]) assertEquals((await send(voice, fail)).result, { ok: false, error: "WhatsApp said no" });
  const lost = await send(voice, { store: true });
  assert(!lost.result.ok && lost.result.error.includes("could not be saved"));
  assert(!lost.log.some((l) => l.startsWith("send")));
});
