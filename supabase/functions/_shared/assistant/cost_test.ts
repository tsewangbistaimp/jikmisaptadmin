// Tests for the AI cost math. Run with:
//   npx deno test --node-modules-dir=none supabase/functions/_shared/assistant/
import { assertEquals } from "jsr:@std/assert@1";
import { costUsd, isKnownModel } from "./cost.ts";

Deno.test("Haiku 5.5: $0.10 per million in, $0.50 per million out", () => {
  assertEquals(costUsd("claude-haiku-5-5", { input_tokens: 100_000, output_tokens: 0 }), 0.01);
  assertEquals(costUsd("claude-haiku-5-5", { input_tokens: 0, output_tokens: 1_000_000 }), 0.5);
});

Deno.test("a typical chat reply costs a tiny fraction of a cent", () => {
  // 4,000 tokens in, 200 out = $0.0004 + $0.0001
  assertEquals(costUsd("claude-haiku-5-5", { input_tokens: 4000, output_tokens: 200 }), 0.0005);
});

Deno.test("cached instructions are charged at the cache prices", () => {
  assertEquals(
    costUsd("claude-haiku-5-5", {
      input_tokens: 0,
      output_tokens: 0,
      cache_read_input_tokens: 50_000,
      cache_creation_input_tokens: 50_000,
    }),
    0.00675, // 50k x $0.01 read + 50k x $0.125 write, per million
  );
});

Deno.test("prompts over 100k tokens use Haiku 5.5's higher prices", () => {
  assertEquals(costUsd("claude-haiku-5-5", { input_tokens: 200_000, output_tokens: 0 }), 0.1); // 0.2M x $0.50
});

Deno.test("Haiku 4.5 is priced too", () => {
  assertEquals(costUsd("claude-haiku-4-5", { input_tokens: 1_000_000, output_tokens: 1_000_000 }), 6);
});

Deno.test("an unknown model has no price", () => {
  assertEquals(costUsd("made-up-model", { input_tokens: 1, output_tokens: 1 }), null);
  assertEquals(isKnownModel("made-up-model"), false);
  assertEquals(isKnownModel("claude-haiku-5-5"), true);
});
