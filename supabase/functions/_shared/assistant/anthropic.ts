// Calls the Claude API for Jikmis Assistant (AI assistant, Steps 2 and 4).
//
// Uses plain fetch (no extra package), as agreed in Step 2. The API key is
// read from the ANTHROPIC_API_KEY secret by the Edge Function and never
// leaves the server.

import type { TokenUsage } from "./cost.ts";

/** A content block exactly as the API sends or expects it (text, tool_use, tool_result, thinking...). */
// deno-lint-ignore no-explicit-any
export type ContentBlock = Record<string, any>;

export interface ChatTurn {
  // "system" here is a mid-conversation system message (used for today's date).
  role: "user" | "assistant" | "system";
  content: string | ContentBlock[];
}

export interface ToolDefinition {
  name: string;
  description: string;
  input_schema: Record<string, unknown>;
}

export interface AiReply {
  /** The reply text, or null if the model produced no usable text. */
  text: string | null;
  stopReason: string | null;
  usage: TokenUsage;
  /** All content blocks of the response, to send back unchanged in a tool loop. */
  content: ContentBlock[];
}

/** What chat.ts needs from the AI. Tests pass a fake one. */
export interface AiClient {
  reply(opts: { model: string; system: string; messages: ChatTurn[]; tools?: ToolDefinition[] }): Promise<AiReply>;
}

const API_URL = "https://api.anthropic.com/v1/messages";
const API_VERSION = "2023-06-01";
// Room for adaptive thinking plus a short chat reply.
const MAX_TOKENS = 2048;
const TIMEOUT_MS = 30_000;

export function createAnthropicClient(apiKey: string, fetchFn: typeof fetch = fetch): AiClient {
  return {
    async reply({ model, system, messages, tools }) {
      const res = await fetchFn(API_URL, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-api-key": apiKey,
          "anthropic-version": API_VERSION,
        },
        body: JSON.stringify({
          model,
          max_tokens: MAX_TOKENS,
          // Short, friendly chat needs little thinking: low effort keeps cost
          // and waiting time down. No temperature/top_p (rejected by newer models).
          output_config: { effort: "low" },
          // The instructions never change per request, so the provider can cache them.
          system: [{ type: "text", text: system, cache_control: { type: "ephemeral" } }],
          ...(tools && tools.length > 0 ? { tools } : {}),
          messages,
        }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });

      if (!res.ok) {
        // Don't log the body: it could echo parts of the guest's message.
        throw new Error(`Claude API error ${res.status}`);
      }

      // deno-lint-ignore no-explicit-any
      const data = (await res.json()) as any;
      const content: ContentBlock[] = Array.isArray(data?.content) ? data.content : [];
      // Read blocks by type: the response can start with "thinking" blocks.
      const text = content
        .filter((b) => b?.type === "text")
        .map((b) => String(b.text ?? ""))
        .join("")
        .trim();
      const u = data?.usage ?? {};
      return {
        text: text.length > 0 ? text : null,
        stopReason: typeof data?.stop_reason === "string" ? data.stop_reason : null,
        usage: {
          input_tokens: Number(u.input_tokens) || 0,
          output_tokens: Number(u.output_tokens) || 0,
          cache_read_input_tokens: Number(u.cache_read_input_tokens) || 0,
          cache_creation_input_tokens: Number(u.cache_creation_input_tokens) || 0,
        },
        content,
      };
    },
  };
}
