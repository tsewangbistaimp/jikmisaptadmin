// Tests for the timing line in the logs, and for reading a busy month's AI cost.
// Run with:  npx deno test --node-modules-dir=none supabase/functions/_shared/assistant/
import { assertEquals, assertRejects } from "jsr:@std/assert@1";
import type { SupabaseClient } from "npm:@supabase/supabase-js@2";
import type { AiClient } from "./anthropic.ts";
import { supabaseChatRepo } from "./repo.ts";
import { timeAi, timingLine } from "./timing.ts";

Deno.test("the AI's time is added up over every call, also when one fails", async () => {
  let now = 0;
  let fail = false;
  const ai = {
    reply: () => {
      now += 1500;
      return fail ? Promise.reject(new Error("down")) : Promise.resolve({});
    },
  } as unknown as AiClient;
  const timer = timeAi(ai, () => now);
  const ask = () => timer.ai.reply({ model: "m", system: "s", messages: [] });
  await ask();
  fail = true;
  await assertRejects(ask);
  assertEquals(timer.spent(), { ms: 3000, calls: 2 });
});

Deno.test("the timing line splits an answer into its parts", () => {
  assertEquals(
    timingLine({
      status: "ok",
      sentAt: 1000,
      startedMs: 1_000_900,
      answeredMs: 1_003_800,
      finishedMs: 1_004_200,
      ai: { ms: 2300, calls: 2 },
      region: "ap-south-1",
    }),
    "whatsapp-ai timing: ok total=4.2s arrive=0.9s database=0.6s ai=2.3s (2 calls) send=0.4s region=ap-south-1",
  );
});

Deno.test("the month's AI cost counts every page, not just the first 1,000 rows", async () => {
  for (const total of [0, 999, 1000, 2500]) {
    const query = {
      select: () => query,
      gte: () => query,
      order: () => query,
      range: (from: number, to: number) =>
        Promise.resolve({
          data: Array.from({ length: Math.max(0, Math.min(total, to + 1) - from) }, () => ({ cost_usd: "0.01" })),
          error: null,
        }),
    };
    const repo = supabaseChatRepo({ from: () => query } as unknown as SupabaseClient);
    assertEquals(Math.round((await repo.spentUsdSince("2026-12-01")) * 100), total);
  }
});
