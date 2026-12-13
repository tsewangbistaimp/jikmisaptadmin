// Room videos for Jikmis Assistant (AI assistant, Step 8).
//
// The AI can ask for ONE tool, find_room_video. This file picks the video
// itself from the Media page: only videos that are switched On AND linked to
// a room (Step 7). The AI never sees or writes the video link: the chosen
// video is attached to the reply by the server, and the website chat plays it.
//
// Rules (so a guest never gets a wrong room's video):
//   - room number given  -> that room's video, or "no video" (never another room's)
//   - room type given    -> if only one room of that type has a video (or they
//                           all share the same video), show it; otherwise the
//                           AI must ask which room
//   - nothing given      -> the AI must ask which room

import type { ToolDefinition } from "./anthropic.ts";
import type { ToolResult } from "./tools.ts";

/** An On video linked to a room, from media_items joined with rooms. */
export interface RoomVideo {
  title: string;
  file_url: string;
  room_number: string;
  room_type: string;
}

/** What the website shows under the AI's reply: a room video (Step 8) or a PDF link (Step 10). */
export interface MediaAttachment {
  type: "video" | "document";
  url: string;
  title: string;
}

export interface MediaRepo {
  /** Videos that are switched On and linked to a room, in Media page order. */
  roomVideos(): Promise<RoomVideo[]>;
}

/** Videos chosen during this reply (at most MAX_VIDEOS_PER_REPLY). */
export interface MediaContext {
  attachments: MediaAttachment[];
}

export const MAX_VIDEOS_PER_REPLY = 1;

export const MEDIA_TOOL_DEFINITIONS: ToolDefinition[] = [
  {
    name: "find_room_video",
    description:
      "Shows the guest a video of a room. Use it when a guest wants to see a room. Give room_number if the guest " +
      "named one, otherwise room_type (e.g. 'double'). The video is shown to the guest under your reply by the " +
      "system: never write a link yourself. If the result says to ask which room, ask the guest.",
    input_schema: {
      type: "object",
      properties: {
        room_number: { type: "string", description: "The room number, e.g. 101" },
        room_type: { type: "string", description: "A word from the room type, e.g. 'single', 'double', 'family'" },
      },
      additionalProperties: false,
    },
  },
];

export const MEDIA_TOOL_NAMES = new Set(MEDIA_TOOL_DEFINITIONS.map((t) => t.name));

const ok = (data: unknown): ToolResult => ({ content: JSON.stringify(data), isError: false });
const fail = (message: string): ToolResult => ({ content: message, isError: true });

const clean = (v: unknown) => (typeof v === "string" ? v.trim().toLowerCase() : "");

/** Only real web links are ever attached. */
function isSafeUrl(url: string): boolean {
  try {
    return new URL(url).protocol === "https:";
  } catch {
    return false;
  }
}

function attach(ctx: MediaContext, v: RoomVideo): boolean {
  if (ctx.attachments.some((a) => a.url === v.file_url)) return true;
  if (ctx.attachments.length >= MAX_VIDEOS_PER_REPLY) return false;
  ctx.attachments.push({ type: "video", url: v.file_url, title: v.title });
  return true;
}

const SHOWN_NOTE = "The video will be shown to the guest under your reply. Do not write any link.";

/** Runs find_room_video. Never throws: problems come back as an error result. */
export async function runMediaTool(
  name: string,
  input: unknown,
  repo: MediaRepo,
  ctx: MediaContext,
): Promise<ToolResult> {
  try {
    if (name !== "find_room_video") return fail(`Unknown tool "${name}".`);

    const args = (input ?? {}) as { room_number?: unknown; room_type?: unknown };
    const number = clean(args.room_number);
    const type = clean(args.room_type);
    if (!number && !type) return fail("Ask the guest which room or room type they want to see.");

    const videos = (await repo.roomVideos()).filter((v) => isSafeUrl(v.file_url));

    if (number) {
      const match = videos.filter((v) => v.room_number.trim().toLowerCase() === number);
      if (match.length === 0) {
        return ok({
          shown: false,
          note: `There is no video for room ${args.room_number}. Say so, and offer photos on the website or reception. ` +
            "Never show another room's video instead.",
        });
      }
      if (!attach(ctx, match[0])) return ok({ shown: false, note: "Only one video can be shown per reply." });
      return ok({ shown: true, room_number: match[0].room_number, room_type: match[0].room_type, note: SHOWN_NOTE });
    }

    const match = videos.filter((v) => v.room_type.toLowerCase().includes(type));
    if (match.length === 0) {
      return ok({
        shown: false,
        note: `There is no video for "${args.room_type}" rooms. Say so, and offer photos on the website or reception.`,
      });
    }
    const rooms = [...new Set(match.map((v) => v.room_number))];
    const urls = new Set(match.map((v) => v.file_url));
    if (rooms.length > 1 && urls.size > 1) {
      return ok({
        shown: false,
        ask_which_room: true,
        rooms_with_video: rooms,
        note: "More than one room of this type has its own video. Ask the guest which room they want to see.",
      });
    }
    if (!attach(ctx, match[0])) return ok({ shown: false, note: "Only one video can be shown per reply." });
    return ok({ shown: true, room_type: match[0].room_type, rooms, note: SHOWN_NOTE });
  } catch (err) {
    console.error(`assistant: tool ${name} failed:`, err instanceof Error ? err.message : err);
    return fail("The videos could not be loaded. Do not guess: say reception can share one.");
  }
}
