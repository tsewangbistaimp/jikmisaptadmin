// Guest service requests for Jikmis Assistant (AI assistant, Step 12).
//
// Two tools:
//   create_service_request  adds a request (towels, cleaning, repair, taxi...)
//                           to the Service Requests page (Step 11)
//   my_requests             tells the guest the status of their requests
//
// Both only work in a chat that passed the booking check (Step 6) AND whose
// booking is confirmed or checked in. The room and booking come from the
// verified booking, never from what the guest or the AI says.
// At most MAX_REQUESTS_PER_DAY new requests per booking in 24 hours.

import type { ToolDefinition } from "./anthropic.ts";
import type { ToolResult } from "./tools.ts";
import { type BookingContext, type BookingRepo, unlocksGuestInfo } from "./booking.ts";

export const REQUEST_CATEGORIES = ["cleaning", "towels_linen", "maintenance", "taxi", "food", "laundry", "other"] as const;
export type RequestCategory = typeof REQUEST_CATEGORIES[number];

export interface NewServiceRequest {
  booking_id: string;
  conversation_id: string;
  category: RequestCategory;
  title: string;
  details: string | null;
  priority: "normal" | "urgent";
}

export interface GuestRequest {
  request_no: number;
  title: string;
  status: string;
  created_at: string;
}

export interface RequestRepo {
  /** Saves an AI request (source 'ai'); the repo fills in the booking's room. Returns its number. */
  createServiceRequest(row: NewServiceRequest): Promise<number>;
  /** How many AI requests this booking made since the given time. */
  countAiRequestsSince(bookingId: string, sinceIso: string): Promise<number>;
  /** This booking's newest requests (any source), newest first. */
  requestsForBooking(bookingId: string, limit: number): Promise<GuestRequest[]>;
}

export const MAX_REQUESTS_PER_DAY = 5;
const DAY_MS = 24 * 60 * 60 * 1000;

export const REQUEST_TOOL_DEFINITIONS: ToolDefinition[] = [
  {
    name: "create_service_request",
    description:
      "Sends a staying guest's request to reception (e.g. towels, cleaning, a repair, a taxi, food, laundry). Only " +
      "for a guest who passed verify_booking. Write a short title in English and any details (time, number of " +
      "items). Use priority 'urgent' only for safety problems, a water leak, no power, or being locked out. " +
      "Never promise a time: say reception will take care of it.",
    input_schema: {
      type: "object",
      properties: {
        category: { type: "string", enum: [...REQUEST_CATEGORIES] },
        title: { type: "string", description: "Short summary, e.g. 'Two extra towels'" },
        details: { type: "string", description: "Optional details, e.g. 'Taxi to airport at 6 am, 2 bags'" },
        priority: { type: "string", enum: ["normal", "urgent"] },
      },
      required: ["category", "title"],
      additionalProperties: false,
    },
  },
  {
    name: "my_requests",
    description: "Shows the status of the verified guest's recent service requests.",
    input_schema: { type: "object", properties: {}, additionalProperties: false },
  },
];

export const REQUEST_TOOL_NAMES = new Set(REQUEST_TOOL_DEFINITIONS.map((t) => t.name));

const ok = (data: unknown): ToolResult => ({ content: JSON.stringify(data), isError: false });
const fail = (message: string): ToolResult => ({ content: message, isError: true });

const STATUS_WORDS: Record<string, string> = {
  new: "received, waiting for staff",
  assigned: "a staff member has it",
  in_progress: "being done now",
  pending: "on hold",
  completed: "done",
  cancelled: "cancelled",
  escalated: "passed to the manager",
};

/** Plain text only, no control characters, trimmed to a length. */
function cleanText(v: unknown, max: number): string {
  if (typeof v !== "string") return "";
  // deno-lint-ignore no-control-regex
  return v.replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
}

/** Runs the request tools. Never throws: problems come back as an error result. */
export async function runRequestTool(
  name: string,
  input: unknown,
  repo: RequestRepo & BookingRepo,
  bookingCtx: BookingContext,
  now: Date,
): Promise<ToolResult> {
  try {
    if (!REQUEST_TOOL_NAMES.has(name)) return fail(`Unknown tool "${name}".`);

    if (!bookingCtx.verifiedBookingId) {
      return fail(
        "Requests are only for staying guests. Ask for the booking code and phone number (verify_booking) first.",
      );
    }
    const booking = await repo.bookingSummary(bookingCtx.verifiedBookingId);
    if (!booking || !unlocksGuestInfo(booking.booking_status)) {
      return fail("This booking is not a current stay, so a request can't be added. Tell the guest to contact reception.");
    }

    if (name === "my_requests") {
      const list = await repo.requestsForBooking(bookingCtx.verifiedBookingId, 5);
      return ok({
        requests: list.map((r) => ({
          number: `SR-${r.request_no}`,
          title: r.title,
          status: STATUS_WORDS[r.status] ?? r.status,
        })),
        note: list.length === 0 ? "This guest has no requests yet." : "Newest first.",
      });
    }

    // create_service_request
    const args = (input ?? {}) as { category?: unknown; title?: unknown; details?: unknown; priority?: unknown };
    const category = REQUEST_CATEGORIES.includes(args.category as RequestCategory)
      ? (args.category as RequestCategory)
      : "other";
    const title = cleanText(args.title, 200);
    if (!title) return fail("Ask the guest what they need, then try again.");
    const details = cleanText(args.details, 1000) || null;
    const priority = args.priority === "urgent" ? "urgent" : "normal";

    const since = new Date(now.getTime() - DAY_MS).toISOString();
    if ((await repo.countAiRequestsSince(bookingCtx.verifiedBookingId, since)) >= MAX_REQUESTS_PER_DAY) {
      return ok({
        created: false,
        note: "This guest has made many requests today. Ask them to contact reception directly for more.",
      });
    }

    const requestNo = await repo.createServiceRequest({
      booking_id: bookingCtx.verifiedBookingId,
      conversation_id: bookingCtx.conversationId,
      category,
      title,
      details,
      priority,
    });
    return ok({
      created: true,
      number: `SR-${requestNo}`,
      room: booking.room_number,
      note: "Tell the guest the request number and that reception will take care of it. Do not promise a time.",
    });
  } catch (err) {
    console.error(`assistant: tool ${name} failed:`, err instanceof Error ? err.message : err);
    return fail("The request could not be saved. Do not say it was sent: tell the guest to contact reception.");
  }
}
