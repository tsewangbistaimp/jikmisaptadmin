// Reception's voice messages (chat upgrade, Phase 6). Used by
// supabase/functions/whatsapp-staff-reply. The rules for who may send, and
// when, are the same as for typed replies (whatsapp_staff_reply.ts).
//
// Real voice note: Ogg with Opus, one channel, up to 512 KB (bigger files lose
// the play button). Anything else we accept is sent as an audio file.
// https://developers.facebook.com/documentation/business-messaging/whatsapp/messages/audio-messages.md

import { type AudioRecord, MAX_AUDIO_BYTES, oggOpusSeconds } from "./whatsapp_audio.ts";
import type { SendOutcome } from "./whatsapp_delivery.ts";
import type { SendResult, UploadResult } from "./whatsapp.ts";

/** Saved as the message's text. The AI reads it if it gets the chat back. */
export const STAFF_VOICE_TEXT = "(Reception sent a voice message)";
export const MAX_VOICE_NOTE_BYTES = 512 * 1024;

export interface StaffVoice {
  bytes: Uint8Array<ArrayBuffer>;
  type: "audio/ogg" | "audio/mp4";
  /** false: WhatsApp shows it as an audio file. */
  voiceNote: boolean;
  seconds: number | null;
}

/** Checks what the file really is, whatever the browser says it is. */
export function readStaffVoice(bytes: Uint8Array<ArrayBuffer>): StaffVoice | { error: string } {
  const text = (from: number, to: number) => new TextDecoder("latin1").decode(bytes.subarray(from, to));
  if (text(0, 4) === "OggS") {
    const seconds = oggOpusSeconds(bytes);
    // After "OpusHead" come the version and then the number of channels.
    const head = text(0, 64).indexOf("OpusHead");
    if (seconds === null || bytes[head + 9] !== 1) return { error: "WhatsApp can't use this recording. Please record it again in Chrome." };
    if (bytes.length > MAX_VOICE_NOTE_BYTES) return { error: "The recording is too long. Please keep it under 2 minutes." };
    return { bytes, type: "audio/ogg", voiceNote: true, seconds };
  }
  if (text(4, 8) === "ftyp") {
    if (bytes.length > MAX_AUDIO_BYTES) return { error: "The recording is too long. Please keep it under 2 minutes." };
    return { bytes, type: "audio/mp4", voiceNote: false, seconds: null };
  }
  return { error: "This is not a voice recording." };
}

/** Keeps the recording with the chat, then sends it. Never throws. */
export async function sendStaffVoice(
  to: string,
  voice: StaffVoice,
  chat: { conversationId: string; messageId: string },
  deps: {
    store(path: string, bytes: Uint8Array, type: string): Promise<void>;
    saveAudio(messageId: string, record: AudioRecord): Promise<void>;
    upload(bytes: Uint8Array, type: string, filename: string): Promise<UploadResult>;
    send(to: string, mediaId: string, voiceNote: boolean): Promise<SendResult>;
  },
): Promise<SendOutcome> {
  try {
    const name = `${crypto.randomUUID()}.${voice.type === "audio/ogg" ? "ogg" : "m4a"}`;
    const path = `${chat.conversationId}/${name}`;
    const [uploaded] = await Promise.all([
      deps.upload(voice.bytes, voice.type, name),
      deps.store(path, voice.bytes, voice.type).then(() =>
        deps.saveAudio(chat.messageId, {
          audio_status: "ready",
          audio_path: path,
          audio_type: voice.type,
          audio_seconds: voice.seconds,
        })
      ),
    ]);
    if (!uploaded.ok) return { ok: false, error: uploaded.error.message };
    const sent = await deps.send(to, uploaded.mediaId, voice.voiceNote);
    return sent.ok ? { ok: true, messageId: sent.messageId } : { ok: false, error: sent.error.message };
  } catch (err) {
    console.error("whatsapp-staff-voice:", err instanceof Error ? err.message : typeof err);
    return { ok: false, error: "The recording could not be saved. Please try again." };
  }
}
