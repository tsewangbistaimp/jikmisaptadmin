// Reception takes over a chat (AI assistant, Step 13).
//
//   request_human        AI tool: the guest wants a real person. The chat is
//                        marked "Needs reception" on the AI Chats page; the AI
//                        keeps answering until reception presses Take over.
//   handleWebsitePoll()  the website chat asks every few seconds for new
//                        replies from reception (no AI call, no cost).
//
// Staff take over, hand back and reply through database functions
// (migration 20261213090000_chat_handover.sql), never through this code.

import type { ToolDefinition } from "./anthropic.ts";
import type { ToolResult } from "./tools.ts";

export interface StaffReply {
  content: string;
  created_at: string;
}

export interface HandoverRepo {
  /** Marks the chat "Needs reception" (keeps the first time it was asked). */
  markNeedsHuman(conversationId: string): Promise<void>;
  /** Reception's replies after the given time (all if null), oldest first. */
  staffMessagesSince(conversationId: string, afterIso: string | null, limit: number): Promise<StaffReply[]>;
}

export const HANDOVER_TOOL_DEFINITIONS: ToolDefinition[] = [
  {
    name: "request_human",
    description:
      "Asks reception to join this chat. Use it when the guest asks for a real person or staff, is upset, or needs " +
      "something you can't do (changing or cancelling a booking, payment problems, complaints, emergencies).",
    input_schema: {
      type: "object",
      properties: {
        reason: { type: "string", description: "A few words on why, e.g. 'wants to change booking dates'" },
      },
      additionalProperties: false,
    },
  },
];

export const HANDOVER_TOOL_NAMES = new Set(HANDOVER_TOOL_DEFINITIONS.map((t) => t.name));

/** Runs request_human. Never throws. */
export async function runHandoverTool(
  name: string,
  _input: unknown,
  repo: HandoverRepo,
  conversationId: string,
): Promise<ToolResult> {
  if (!HANDOVER_TOOL_NAMES.has(name)) return { content: `Unknown tool "${name}".`, isError: true };
  try {
    await repo.markNeedsHuman(conversationId);
    return {
      content: JSON.stringify({
        requested: true,
        note: "Reception has been asked to join this chat. Tell the guest a receptionist will reply here as soon as " +
          "possible (reception hours are 8 AM to 10 PM), and give the reception WhatsApp number in case it is urgent. " +
          "Do not promise a time.",
      }),
      isError: false,
    };
  } catch (err) {
    console.error("assistant: request_human failed:", err instanceof Error ? err.message : err);
    return {
      content: "Reception could not be notified. Give the guest the reception WhatsApp number instead.",
      isError: true,
    };
  }
}

export const MAX_POLL_MESSAGES = 20;

export interface PollResult {
  status: "ok" | "invalid";
  /** "ai" or "human" (reception has the chat). */
  mode?: string;
  messages?: { text: string; at: string }[];
  error?: string;
}

/** Only a real date-time from the browser is used. */
function cleanAfter(v: unknown): string | null {
  if (typeof v !== "string" || v.length > 40) return null;
  const t = Date.parse(v);
  return Number.isNaN(t) ? null : new Date(t).toISOString();
}

/**
 * New reception replies for a website chat. The chat is found from its secret
 * token (same as a message), so nobody can read another guest's chat.
 */
export async function handleWebsitePoll(
  input: { token?: unknown; after?: unknown },
  deps: {
    findConversation: (token: string) => Promise<{ id: string; mode: string } | null>;
    repo: HandoverRepo;
  },
): Promise<PollResult> {
  if (typeof input.token !== "string") return { status: "invalid", error: "Invalid chat." };
  const conversation = await deps.findConversation(input.token);
  if (!conversation) return { status: "invalid", error: "Invalid chat." };
  const replies = await deps.repo.staffMessagesSince(conversation.id, cleanAfter(input.after), MAX_POLL_MESSAGES);
  return {
    status: "ok",
    mode: conversation.mode,
    messages: replies.map((r) => ({ text: r.content, at: r.created_at })),
  };
}
