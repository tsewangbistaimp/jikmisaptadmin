// How long each part of an answer took, for the Supabase logs.
//
// One line per guest message, so slow answers can be explained with real
// numbers. Only seconds and counts are written: never a phone number, a name
// or any text from the chat.

import type { AiClient } from "./anthropic.ts";

export interface AiTimer {
  ai: AiClient;
  /** Time spent waiting for the AI so far, and how many times it was asked. */
  spent(): { ms: number; calls: number };
}

/** The same AI client, with a stopwatch. */
export function timeAi(ai: AiClient, clock: () => number = Date.now): AiTimer {
  let ms = 0;
  let calls = 0;
  return {
    ai: {
      async reply(opts) {
        const start = clock();
        calls++;
        try {
          return await ai.reply(opts);
        } finally {
          ms += clock() - start;
        }
      },
    },
    spent: () => ({ ms, calls }),
  };
}

const seconds = (ms: number) => (Math.max(0, ms) / 1000).toFixed(1);

/**
 * For example:
 * whatsapp-ai timing: ok total=4.2s arrive=0.9s database=0.6s ai=2.3s (2 calls) send=0.4s region=ap-south-1
 *   arrive    from the guest pressing send until we started (WhatsApp only gives whole seconds)
 *   database  everything that is not the AI or sending
 */
export function timingLine(t: {
  status: string;
  /** When the guest sent it (Unix seconds, from Meta). */
  sentAt?: number;
  startedMs: number;
  answeredMs: number;
  finishedMs: number;
  ai: { ms: number; calls: number };
  region?: string;
}): string {
  const arrive = t.sentAt ? Math.max(0, t.startedMs - t.sentAt * 1000) : 0;
  return `whatsapp-ai timing: ${t.status} total=${seconds(arrive + t.finishedMs - t.startedMs)}s` +
    ` arrive=${seconds(arrive)}s database=${seconds(t.answeredMs - t.startedMs - t.ai.ms)}s` +
    ` ai=${seconds(t.ai.ms)}s (${t.ai.calls} calls) send=${seconds(t.finishedMs - t.answeredMs)}s` +
    ` region=${t.region || "unknown"}`;
}
