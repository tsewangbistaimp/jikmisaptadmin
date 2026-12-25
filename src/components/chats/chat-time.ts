import { daysBetweenISO, formatCalendarDay, NEPAL_TIME_ZONE, nepalDay, todayISO } from "@/lib/nepal-time";

// Short times for the AI Chats page, always in Nepal time.

const clockFormat = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: NEPAL_TIME_ZONE });

/** 21:49 */
export const chatClock = (moment: string) => clockFormat.format(new Date(moment));

/** The line between two days of messages: Today, Yesterday or 15 Dec 2026. */
export function dayLabel(moment: string, today = todayISO()): string {
  const day = nepalDay(moment);
  const ago = daysBetweenISO(day, today);
  if (ago === 0) return "Today";
  if (ago === 1) return "Yesterday";
  return formatCalendarDay(day, { day: "numeric", month: "short", year: "numeric" });
}

/** In the chat list: 21:49 today, then Yesterday, Monday, 15 Dec, 15 Dec 2025. */
export function listTime(moment: string, today = todayISO()): string {
  const day = nepalDay(moment);
  const ago = daysBetweenISO(day, today);
  if (ago <= 0) return chatClock(moment);
  if (ago === 1) return "Yesterday";
  if (ago < 7) return formatCalendarDay(day, { weekday: "long" });
  return formatCalendarDay(day, { day: "numeric", month: "short", ...(day.slice(0, 4) !== today.slice(0, 4) && { year: "numeric" }) });
}
