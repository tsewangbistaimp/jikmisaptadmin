// Tests for keeping guests' voice messages (chat upgrade, Phase 4).
import { assert, assertEquals } from "jsr:@std/assert@1";
import { type AudioRecord, keepGuestAudio, oggOpusSeconds } from "./whatsapp_audio.ts";
import type { MediaResult } from "./whatsapp.ts";

/** A first page with OpusHead, and a last page that ends at `samples`. */
function fakeOgg(samples: number): Uint8Array {
  const bytes = new Uint8Array(200);
  const text = (at: number, s: string) => bytes.set(new TextEncoder().encode(s), at);
  text(0, "OggS");
  text(28, "OpusHead");
  text(120, "OggS");
  new DataView(bytes.buffer).setBigInt64(126, BigInt(samples), true);
  return bytes;
}

const ok = (type = "audio/ogg; codecs=opus"): MediaResult => ({ ok: true, bytes: fakeOgg(48_000 * 7), type });
const no = (retryable: boolean): MediaResult => ({ ok: false, error: { code: 0, message: "no", retryable } });

async function keep(downloads: MediaResult[], opts: { id?: string; uploadFails?: number } = {}) {
  const saved: AudioRecord[] = [];
  const uploads: string[] = [];
  const waits: number[] = [];
  let failsLeft = opts.uploadFails ?? 0;
  await keepGuestAudio("id" in opts ? opts.id : "MEDIA-1", "chat-1", {
    download: () => Promise.resolve(downloads.shift()!),
    upload: (path, _bytes, type) => {
      if (failsLeft-- > 0) return Promise.reject(new Error("down"));
      uploads.push(`${path} ${type}`);
      return Promise.resolve();
    },
    save: (r) => Promise.resolve(void saved.push(r)),
    wait: (ms) => Promise.resolve(waits.push(ms)),
  });
  return { saved, uploads, waits, left: downloads.length };
}

Deno.test("a recording is kept in its chat's folder, with its length", async () => {
  const r = await keep([ok()]);
  const [record] = r.saved;
  assert(record.audio_status === "ready");
  assert(/^chat-1\/[0-9a-f-]{36}\.ogg$/.test(record.audio_path));
  assertEquals([record.audio_type, record.audio_seconds], ["audio/ogg", 7]);
  assertEquals(r.uploads, [`${record.audio_path} audio/ogg`]);
});

Deno.test("a short problem is tried again, at most three times", async () => {
  const back = await keep([no(true), ok("audio/mpeg")]);
  assertEquals(back.saved[0].audio_status, "ready");
  assertEquals(back.waits.length, 1);
  assertEquals((await keep([ok(), ok()], { uploadFails: 1 })).saved[0].audio_status, "ready");
  const down = await keep([no(true), no(true), no(true), ok()]);
  assertEquals(down.saved, [{ audio_status: "failed" }]);
  assertEquals(down.left, 1);
});

Deno.test("no id, a refused file or another kind of file: marked as failed at once", async () => {
  for (const r of [await keep([], { id: undefined }), await keep([no(false)]), await keep([ok("text/html")])]) {
    assertEquals(r.saved, [{ audio_status: "failed" }]);
    assertEquals(r.uploads.length + r.waits.length, 0);
  }
});

Deno.test("the length is only read from a real Ogg Opus file", () => {
  assertEquals(oggOpusSeconds(fakeOgg(48_000 * 61.4)), 61);
  assertEquals(oggOpusSeconds(fakeOgg(100)), 1);
  assertEquals(oggOpusSeconds(fakeOgg(0)), null);
  assertEquals(oggOpusSeconds(new Uint8Array(5)), null);
  assertEquals(oggOpusSeconds(new TextEncoder().encode("not audio at all, just some text")), null);
});
