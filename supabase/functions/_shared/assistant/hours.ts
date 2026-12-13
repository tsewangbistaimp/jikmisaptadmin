// Reception hours and night mode (AI assistant, Step 15).
//
// The hours come from ai_settings (reception_opens / reception_closes, Nepal
// time; default 08:00 to 22:00, editable on the AI Settings page). Outside
// them the AI still answers questions, but tells guests honestly that
// reception will reply after opening time.

/** Nepal is UTC+5:45 all year (no daylight saving). */
const NEPAL_OFFSET_MS = (5 * 60 + 45) * 60 * 1000;

export const DEFAULT_OPENS = "08:00";
export const DEFAULT_CLOSES = "22:00";

export interface ReceptionHours {
  open: boolean;
  /** "08:00" */
  opens: string;
  /** "22:00" */
  closes: string;
}

/** "08:00:00" or "8:00" -> minutes after midnight; null if not a time. */
function toMinutes(t: unknown): number | null {
  if (typeof t !== "string") return null;
  const m = /^(\d{1,2}):(\d{2})(?::\d{2})?$/.exec(t.trim());
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  return h <= 23 && min <= 59 ? h * 60 + min : null;
}

const fmt = (mins: number) => `${String(Math.floor(mins / 60)).padStart(2, "0")}:${String(mins % 60).padStart(2, "0")}`;

/** Is reception open right now, in Nepal time? Bad or missing hours fall back to 08:00 to 22:00. */
export function receptionHours(now: Date, opensRaw?: unknown, closesRaw?: unknown): ReceptionHours {
  let opens = toMinutes(opensRaw) ?? toMinutes(DEFAULT_OPENS)!;
  let closes = toMinutes(closesRaw) ?? toMinutes(DEFAULT_CLOSES)!;
  if (opens >= closes) {
    opens = toMinutes(DEFAULT_OPENS)!;
    closes = toMinutes(DEFAULT_CLOSES)!;
  }
  const nepal = new Date(now.getTime() + NEPAL_OFFSET_MS);
  const nowMins = nepal.getUTCHours() * 60 + nepal.getUTCMinutes();
  return { open: nowMins >= opens && nowMins < closes, opens: fmt(opens), closes: fmt(closes) };
}

/** One line for the AI's system note. */
export function hoursNote(h: ReceptionHours): string {
  return h.open
    ? `Reception is open now (${h.opens} to ${h.closes} Nepal time).`
    : `Reception is CLOSED now (open ${h.opens} to ${h.closes} Nepal time). Night mode: keep answering questions, ` +
      `but if the guest wants a person or makes a request, say reception will reply after ${h.opens}. ` +
      "For anything urgent, give the reception WhatsApp number.";
}

/** Added to tool results (request_human, create_service_request) at night. */
export function nightToolNote(h: ReceptionHours): string | null {
  return h.open
    ? null
    : `Reception is closed now. Tell the guest reception will see this after ${h.opens} (Nepal time), ` +
      "and give the reception WhatsApp number if it is urgent.";
}
