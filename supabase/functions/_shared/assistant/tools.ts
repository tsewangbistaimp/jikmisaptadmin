// Live room tools for Jikmis Assistant (AI assistant, Step 4).
//
// The AI never touches the database. It can only ASK for one of these two
// tools by name; this file checks every request and answers it using the
// existing website functions:
//   - list_rooms          -> rooms table (number, type, nightly price)
//   - check_availability  -> is_room_range_available() + calculate_booking_price()
// No booking logic is copied here: availability and prices come only from
// those database functions, so they always match the website and admin panel.
// Rooms under maintenance are never offered (same rule as the website badges).

import type { ToolDefinition } from "./anthropic.ts";

export interface Room {
  id: string;
  room_number: string;
  room_type: string;
  price: number;
  status: string;
}

export interface StayPrice {
  nights: number;
  pricing_method: string; // "daily" or "monthly"
  total_amount: number;
}

/** What the tools need from the database. */
export interface RoomRepo {
  listRooms(): Promise<Room[]>;
  isRoomFree(roomId: string, checkIn: string, checkOut: string): Promise<boolean>;
  stayPrice(roomId: string, checkIn: string, checkOut: string): Promise<StayPrice>;
}

export interface ToolResult {
  content: string;
  isError: boolean;
}

export const MAX_DAYS_AHEAD = 365;
export const MAX_NIGHTS = 365;
const NEPAL_OFFSET_MS = (5 * 60 + 45) * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

export const TOOL_DEFINITIONS: ToolDefinition[] = [
  {
    name: "list_rooms",
    description:
      "Lists the apartment's rooms with room number, room type and current nightly price in Nepali rupees (NPR). " +
      "Use it when a guest asks what rooms or room types exist, or for the general nightly price. " +
      "It does not say whether a room is free on particular dates; use check_availability for that.",
    input_schema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "check_availability",
    description:
      "Checks which rooms are free for a stay and the live total price for each free room (in NPR, including the " +
      "monthly rate for long stays). Use it whenever a guest asks about free rooms, dates, or the cost of a stay. " +
      "Dates must be YYYY-MM-DD. check_out is the day the guest leaves. If the guest did not give both dates, ask them first.",
    input_schema: {
      type: "object",
      properties: {
        check_in: { type: "string", description: "Arrival date, YYYY-MM-DD" },
        check_out: { type: "string", description: "Departure date, YYYY-MM-DD (after check_in)" },
        room_type: {
          type: "string",
          description: "Optional. Only rooms whose type contains this word, e.g. 'single', 'double', 'family'.",
        },
      },
      required: ["check_in", "check_out"],
      additionalProperties: false,
    },
  },
];

/** Today's date in Nepal as YYYY-MM-DD. */
export function nepalToday(now: Date): string {
  return new Date(now.getTime() + NEPAL_OFFSET_MS).toISOString().slice(0, 10);
}

/** Parses a strict YYYY-MM-DD date; null if it isn't a real date. */
export function parseDate(value: unknown): Date | null {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const d = new Date(`${value}T00:00:00Z`);
  return !isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value ? d : null;
}

const ok = (data: unknown): ToolResult => ({ content: JSON.stringify(data), isError: false });
const fail = (message: string): ToolResult => ({ content: message, isError: true });

function bookableRooms(rooms: Room[]): Room[] {
  return rooms.filter((r) => r.status !== "maintenance");
}

/** Runs one tool the AI asked for. Never throws: problems come back as an error result. */
export async function runTool(name: string, input: unknown, repo: RoomRepo, now: Date): Promise<ToolResult> {
  try {
    if (name === "list_rooms") {
      const rooms = bookableRooms(await repo.listRooms());
      return ok({
        rooms: rooms.map((r) => ({
          room_number: r.room_number,
          room_type: r.room_type,
          nightly_price_npr: Number(r.price),
        })),
        note: "Nightly prices only. Long stays may use a monthly rate: use check_availability for the exact total.",
      });
    }

    if (name === "check_availability") {
      const args = (input ?? {}) as { check_in?: unknown; check_out?: unknown; room_type?: unknown };
      const checkIn = parseDate(args.check_in);
      const checkOut = parseDate(args.check_out);
      if (!checkIn || !checkOut) return fail("Dates must be real dates in YYYY-MM-DD format. Ask the guest for their dates.");

      const today = parseDate(nepalToday(now))!;
      if (checkIn < today) return fail("The check-in date is in the past. Ask the guest for new dates.");
      if (checkOut <= checkIn) return fail("The check-out date must be after the check-in date.");
      if ((checkIn.getTime() - today.getTime()) / DAY_MS > MAX_DAYS_AHEAD) {
        return fail("Dates more than one year ahead can't be checked. Suggest contacting reception.");
      }
      const nights = Math.round((checkOut.getTime() - checkIn.getTime()) / DAY_MS);
      if (nights > MAX_NIGHTS) return fail("Stays longer than one year can't be checked. Suggest contacting reception.");

      const ci = args.check_in as string;
      const co = args.check_out as string;
      let rooms = bookableRooms(await repo.listRooms());
      const wanted = typeof args.room_type === "string" ? args.room_type.trim().toLowerCase() : "";
      if (wanted) {
        const matching = rooms.filter((r) => r.room_type.toLowerCase().includes(wanted));
        if (matching.length === 0) {
          return ok({
            check_in: ci,
            check_out: co,
            free_rooms: [],
            note: `No room type matches "${wanted}". Room types we have: ${
              [...new Set(rooms.map((r) => r.room_type))].join(", ")
            }.`,
          });
        }
        rooms = matching;
      }

      const results = await Promise.all(
        rooms.map(async (room) => {
          if (!(await repo.isRoomFree(room.id, ci, co))) return null;
          const p = await repo.stayPrice(room.id, ci, co);
          return {
            room_number: room.room_number,
            room_type: room.room_type,
            nights: Number(p.nights),
            pricing: p.pricing_method === "monthly" ? "monthly rate" : "nightly rate",
            total_price_npr: Number(p.total_amount),
          };
        }),
      );
      const free = results.filter((r) => r !== null);
      return ok({
        check_in: ci,
        check_out: co,
        nights,
        free_rooms: free,
        note: "Live from the booking system. Not a booking: the guest books on the website or with reception, " +
          "and reception confirms. Add-ons, discounts and taxes are not included.",
      });
    }

    return fail(`Unknown tool "${name}".`);
  } catch (err) {
    console.error(`assistant: tool ${name} failed:`, err instanceof Error ? err.message : err);
    return fail("The booking system could not be reached. Do not guess: tell the guest to contact reception.");
  }
}
