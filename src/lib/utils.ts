import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";
import { FunctionsHttpError } from "@supabase/supabase-js";
import { NEPAL_TIME_ZONE, addDaysISO, addMonthsISO, daysBetweenISO, isCalendarDay } from "@/lib/nepal-time";

export { todayISO, addDaysISO } from "@/lib/nepal-time";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

/**
 * supabase-js's functions.invoke() discards the response body on non-2xx
 * status codes and only gives you a generic "Edge Function returned a
 * non-2xx status code" message. Our edge functions always return a JSON
 * body like { error: "..." } describing what went wrong — this pulls that
 * real message out of the raw Response so we can show it to the user.
 */
export async function getFunctionErrorMessage(error: unknown, fallback = "Something went wrong"): Promise<string> {
  if (error instanceof FunctionsHttpError) {
    try {
      const body = await error.context.json();
      const message = typeof body?.error === "string" ? body.error.trim() : "";
      // An empty message or "{}" tells the user nothing, so use the fallback.
      if (message && message !== "{}") return message;
    } catch {
      // response wasn't JSON — fall through to generic message
    }
  }
  if (error instanceof Error && error.message && error.message !== "{}") return error.message;
  return fallback;
}

export function formatCurrency(amount: number) {
  return new Intl.NumberFormat("en-NP", {
    style: "currency",
    currency: "NPR",
    maximumFractionDigits: 0,
  }).format(amount || 0);
}

/** Like formatCurrency, but keeps the paisa when there are any. Use it for
 *  anything a guest must pay, so the amount shown is the amount owed. */
export function formatExact(amount: number) {
  const paisa = Math.round((Number(amount) || 0) * 100);
  const digits = paisa % 100 === 0 ? 0 : 2;
  return new Intl.NumberFormat("en-NP", {
    style: "currency",
    currency: "NPR",
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  }).format(paisa / 100);
}

/** A calendar day is shown as it is. A moment is shown as its day in Nepal. */
export function formatDate(date: string | Date) {
  const plainDay = typeof date === "string" && isCalendarDay(date);
  const d = typeof date === "string" ? new Date(date) : date;
  return new Intl.DateTimeFormat("en-GB", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    timeZone: plainDay ? "UTC" : NEPAL_TIME_ZONE,
  }).format(d);
}

/** Date and time in Nepal. */
export function formatDateTime(date: string | Date) {
  const d = typeof date === "string" ? new Date(date) : date;
  return new Intl.DateTimeFormat("en-GB", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: NEPAL_TIME_ZONE,
  }).format(d);
}

export function nightsBetween(checkIn: string, checkOut: string) {
  if (!checkIn || !checkOut) return 0;
  return Math.max(daysBetweenISO(checkIn, checkOut), 0) || 0;
}

/** "1 night" or "3 nights". The two words never split over two lines. */
export function nightsText(nights: number) {
  return `${nights}\u00a0${nights === 1 ? "night" : "nights"}`;
}

export function relativeTime(date: string | Date) {
  const d = typeof date === "string" ? new Date(date) : date;
  const seconds = Math.floor((Date.now() - d.getTime()) / 1000);
  if (seconds < 60) return "just now";
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} hour${hours === 1 ? "" : "s"} ago`;
  const days = Math.floor(hours / 24);
  if (days < 30) return `${days} day${days === 1 ? "" : "s"} ago`;
  return formatDate(d);
}

/** Advance a YYYY-MM-DD date by one recurrence interval, returning YYYY-MM-DD. */
export function advanceDate(dateISO: string, interval: "weekly" | "monthly" | "yearly") {
  if (interval === "weekly") return addDaysISO(dateISO, 7);
  return addMonthsISO(dateISO, interval === "monthly" ? 1 : 12);
}

export function initials(name: string) {
  return name
    .split(" ")
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase())
    .join("");
}
