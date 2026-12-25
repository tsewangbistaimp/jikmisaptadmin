// Guests' voice messages (chat upgrade, Phase 4). WhatsApp only sends us an
// id; the recording itself must be fetched from Meta, which keeps it for 7
// days. whatsapp-webhook runs this in the background after the message is
// saved: fetch it, put it in the private "chat-audio" bucket, and mark the
// chat message "ready" so staff can play it on the AI Chats page.

import type { MediaResult } from "./whatsapp.ts";

/** Same as the bucket's limit. A normal voice message is far smaller. */
export const MAX_AUDIO_BYTES = 5 * 1024 * 1024;

/** The kinds of audio WhatsApp sends, with a file ending for each. */
const AUDIO_TYPES: Record<string, string> = {
  "audio/ogg": "ogg",
  "audio/mpeg": "mp3",
  "audio/mp4": "m4a",
  "audio/aac": "aac",
  "audio/amr": "amr",
};

export type AudioRecord =
  | { audio_status: "ready"; audio_path: string; audio_type: string; audio_seconds: number | null }
  | { audio_status: "failed" };

export interface AudioDeps {
  download(mediaId: string, maxBytes: number): Promise<MediaResult>;
  /** Puts the file in the private bucket. Throws if that fails. */
  upload(path: string, bytes: Uint8Array, type: string): Promise<void>;
  /** Saves the result on the chat message. */
  save(record: AudioRecord): Promise<void>;
  wait?(ms: number): Promise<unknown>;
}

/** Pauses before the second and third try. */
const RETRY_WAITS_MS = [2_000, 6_000];

/** The length of an Ogg Opus recording (WhatsApp's voice messages), or null.
 *  The last page says how many samples were played, always 48,000 a second. */
export function oggOpusSeconds(bytes: Uint8Array): number | null {
  const isPage = (i: number) => bytes[i] === 0x4f && bytes[i + 1] === 0x67 && bytes[i + 2] === 0x67 && bytes[i + 3] === 0x53;
  if (!isPage(0) || !new TextDecoder("latin1").decode(bytes.subarray(0, 64)).includes("OpusHead")) return null;
  for (let i = bytes.length - 14; i >= 0; i--) {
    if (!isPage(i)) continue;
    const samples = new DataView(bytes.buffer, bytes.byteOffset + i + 6, 8).getBigInt64(0, true);
    return samples > 0n ? Math.max(1, Math.round(Number(samples) / 48_000)) : null;
  }
  return null;
}

/** Fetches one recording and keeps it with its chat. Never throws for a
 *  recording that can't be fetched: staff then see "could not be saved". */
export async function keepGuestAudio(mediaId: string | undefined, conversationId: string, deps: AudioDeps): Promise<void> {
  const wait = deps.wait ?? ((ms) => new Promise((done) => setTimeout(done, ms)));
  for (let attempt = 0; mediaId; attempt++) {
    let problem: string;
    let retry = true;
    const media = await deps.download(mediaId, MAX_AUDIO_BYTES);
    if (media.ok) {
      const type = media.type.split(";")[0].trim().toLowerCase();
      const ending = AUDIO_TYPES[type];
      if (!ending) {
        console.error("whatsapp-audio: not a kind of audio we keep");
        break;
      }
      const path = `${conversationId}/${crypto.randomUUID()}.${ending}`;
      try {
        await deps.upload(path, media.bytes, type);
        await deps.save({
          audio_status: "ready",
          audio_path: path,
          audio_type: type,
          audio_seconds: type === "audio/ogg" ? oggOpusSeconds(media.bytes) : null,
        });
        return;
      } catch (err) {
        problem = err instanceof Error ? err.message : "could not save the file";
      }
    } else {
      problem = media.error.message;
      retry = media.error.retryable;
    }
    console.error(`whatsapp-audio: try ${attempt + 1} failed:`, problem);
    if (!retry || attempt >= RETRY_WAITS_MS.length) break;
    await wait(RETRY_WAITS_MS[attempt]);
  }
  await deps.save({ audio_status: "failed" });
}
