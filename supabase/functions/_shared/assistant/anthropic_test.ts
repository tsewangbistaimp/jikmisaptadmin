// Tests for the Claude API call, using a fake fetch. Nothing is sent.
// Run with:  npx deno test --node-modules-dir=none supabase/functions/_shared/assistant/
import { assertEquals, assertRejects } from "jsr:@std/assert@1";
import { createAnthropicClient } from "./anthropic.ts";

function fakeFetch(status: number, body: unknown) {
  const seen: { url: string; init: RequestInit }[] = [];
  const fn = ((url: string, init: RequestInit) => {
    seen.push({ url, init });
    return Promise.resolve(new Response(JSON.stringify(body), { status }));
  }) as unknown as typeof fetch;
  return { fn, seen };
}

Deno.test("sends the key in a header, the model, low effort, and no temperature", async () => {
  const f = fakeFetch(200, {
    content: [{ type: "text", text: "Hi!" }],
    stop_reason: "end_turn",
    usage: { input_tokens: 10, output_tokens: 2 },
  });
  await createAnthropicClient("sk-test", f.fn).reply({
    model: "claude-haiku-5-5",
    system: "rules",
    messages: [{ role: "user", content: "Hello" }],
  });
  assertEquals(f.seen[0].url, "https://api.anthropic.com/v1/messages");
  const headers = f.seen[0].init.headers as Record<string, string>;
  assertEquals(headers["x-api-key"], "sk-test");
  assertEquals(headers["anthropic-version"], "2023-06-01");
  const body = JSON.parse(String(f.seen[0].init.body));
  assertEquals(body.model, "claude-haiku-5-5");
  assertEquals(body.output_config, { effort: "low" });
  assertEquals(body.messages, [{ role: "user", content: "Hello" }]);
  assertEquals(body.system[0].cache_control, { type: "ephemeral" });
  assertEquals("temperature" in body, false);
});

Deno.test("reads text blocks by type, skipping thinking blocks", async () => {
  const f = fakeFetch(200, {
    content: [
      { type: "thinking", thinking: "", signature: "x" },
      { type: "text", text: "Namaste! " },
      { type: "text", text: "How can I help?" },
    ],
    stop_reason: "end_turn",
    usage: { input_tokens: 100, output_tokens: 20, cache_read_input_tokens: 50 },
  });
  const r = await createAnthropicClient("k", f.fn).reply({ model: "m", system: "s", messages: [] });
  assertEquals(r.text, "Namaste! How can I help?");
  assertEquals(r.stopReason, "end_turn");
  assertEquals(r.usage, { input_tokens: 100, output_tokens: 20, cache_read_input_tokens: 50, cache_creation_input_tokens: 0 });
});

Deno.test("no text at all gives null, not an empty answer", async () => {
  const f = fakeFetch(200, { content: [{ type: "thinking", thinking: "" }], stop_reason: "max_tokens", usage: {} });
  const r = await createAnthropicClient("k", f.fn).reply({ model: "m", system: "s", messages: [] });
  assertEquals(r.text, null);
  assertEquals(r.stopReason, "max_tokens");
});

Deno.test("an API error throws (the caller shows the fixed reception message)", async () => {
  const f = fakeFetch(401, { type: "error", error: { type: "authentication_error" } });
  await assertRejects(
    () => createAnthropicClient("bad", f.fn).reply({ model: "m", system: "s", messages: [] }),
    Error,
    "Claude API error 401",
  );
});

Deno.test("tools are sent when given, and the full content comes back for the tool loop", async () => {
  const f = fakeFetch(200, {
    content: [{ type: "tool_use", id: "tu1", name: "list_rooms", input: {} }],
    stop_reason: "tool_use",
    usage: { input_tokens: 10, output_tokens: 5 },
  });
  const r = await createAnthropicClient("k", f.fn).reply({
    model: "m",
    system: "s",
    messages: [{ role: "user", content: "rooms?" }],
    tools: [{ name: "list_rooms", description: "d", input_schema: { type: "object", properties: {} } }],
  });
  const body = JSON.parse(String(f.seen[0].init.body));
  assertEquals(body.tools[0].name, "list_rooms");
  assertEquals(r.stopReason, "tool_use");
  assertEquals(r.text, null);
  assertEquals(r.content, [{ type: "tool_use", id: "tu1", name: "list_rooms", input: {} }]);
});

Deno.test("no tools field is sent when there are no tools", async () => {
  const f = fakeFetch(200, { content: [], stop_reason: "end_turn", usage: {} });
  await createAnthropicClient("k", f.fn).reply({ model: "m", system: "s", messages: [] });
  assertEquals("tools" in JSON.parse(String(f.seen[0].init.body)), false);
});
