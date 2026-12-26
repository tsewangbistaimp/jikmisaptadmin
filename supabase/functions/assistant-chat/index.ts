// Supabase Edge Function: assistant-chat
//
// Jikmis Assistant, the AI guest assistant (AI assistant, Step 2).
// The website chat button (Step 5) will call this with:
//   { "message": "Namaste!", "token": "<secret chat token, after the first reply>" }
// and gets back:
//   { "status": "ok", "reply": "...", "token": "<only on the first message>" }
// Every few seconds the chat also asks for new replies from reception (Step 13):
//   { "action": "poll", "token": "...", "after": "<time of the last reply it has>" }
// and gets back { "status": "ok", "mode": "ai" | "human", "messages": [{ "text", "at" }] }.
//
// Anyone can call it (guests aren't logged in), so the rules live in
// ../_shared/assistant/chat.ts: AI must be ON in ai_settings, monthly budget,
// message length and per-hour limits. The AI never touches the database;
// this function saves everything with the service-role key.
//
// Deploy:  npx supabase functions deploy assistant-chat --no-verify-jwt
// Secrets (Supabase Dashboard -> Edge Functions -> Secrets, or
//          npx supabase secrets set ANTHROPIC_API_KEY=...):
//   ANTHROPIC_API_KEY   the Claude API key (never put it in code)
//   VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY   for alerts on staff phones
//                       (../_shared/guest_alerts.ts)
// SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are provided automatically.

import { createClient } from "npm:@supabase/supabase-js@2";
import { createAnthropicClient } from "../_shared/assistant/anthropic.ts";
import { handleWebsiteMessage, pollWebsiteChat, REPLIES } from "../_shared/assistant/chat.ts";
import { supabaseChatRepo } from "../_shared/assistant/repo.ts";
import { alertDeps, alertStaff } from "../_shared/guest_alerts.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

// Guest messages are short; refuse anything bigger before reading it.
const MAX_BODY_BYTES = 8 * 1024;

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }
  if (req.method !== "POST") {
    return json({ error: "Method not allowed" }, 405);
  }

  try {
    const supabaseUrl = Deno.env.get("SUPABASE_URL");
    const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    const apiKey = Deno.env.get("ANTHROPIC_API_KEY")?.trim();
    if (!supabaseUrl || !serviceRoleKey || !apiKey) {
      console.error("assistant-chat: missing ANTHROPIC_API_KEY or Supabase secrets");
      return json({ status: "off", reply: REPLIES.off }, 200);
    }

    const length = Number(req.headers.get("content-length") ?? "0");
    if (length > MAX_BODY_BYTES) return json({ error: "Message too long" }, 413);

    let body: { message?: unknown; token?: unknown; action?: unknown; after?: unknown };
    try {
      const raw = await req.text();
      if (raw.length > MAX_BODY_BYTES) return json({ error: "Message too long" }, 413);
      body = JSON.parse(raw);
    } catch {
      return json({ error: "Invalid request" }, 400);
    }
    if (!body || typeof body !== "object") return json({ error: "Invalid request" }, 400);

    const db = createClient(supabaseUrl, serviceRoleKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    // Reception replies (Step 13): no AI call.
    if (body.action === "poll") {
      const polled = await pollWebsiteChat({ token: body.token, after: body.after }, supabaseChatRepo(db));
      return json(polled, polled.status === "invalid" ? 400 : 200);
    }

    const result = await handleWebsiteMessage(
      { message: body.message, token: body.token },
      {
        repo: supabaseChatRepo(db),
        ai: createAnthropicClient(apiKey),
        onGuestMessage: (chatId, message) => inBackground(alertStaff(chatId, message, alertDeps(db))),
      },
    );

    if (result.status === "invalid") return json({ status: "invalid", error: result.error }, 400);
    return json(result, 200);
  } catch (err) {
    console.error("assistant-chat:", err instanceof Error ? err.message : err);
    return json({ status: "error", reply: REPLIES.error }, 500);
  }
});

/** Lets the work finish after the guest got the answer. alertStaff never throws. */
function inBackground(work: Promise<void>): void {
  // deno-lint-ignore no-explicit-any
  (globalThis as any).EdgeRuntime?.waitUntil(work);
}

function json(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}
