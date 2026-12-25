// Shared by the parts of the AI Chats page.

export interface ChatRow {
  id: string;
  channel: "website" | "whatsapp";
  whatsapp_phone: string | null;
  mode: "ai" | "human" | "closed";
  needs_human: boolean;
  last_message_at: string;
  handler: { full_name: string } | null;
  booking: { booking_number: string; guests: { full_name: string; phone: string | null } | null } | null;
  /** The newest message, for the line under the name. */
  last: Pick<MessageRow, "sender" | "content" | "audio_status" | "delivery_status"> | null;
}

export interface MessageRow {
  id: string;
  sender: "guest" | "assistant" | "staff" | "system";
  content: string;
  created_at: string;
  author: { full_name: string } | null;
  /** Only for messages sent on WhatsApp since the ticks were added. */
  delivery_status: "sending" | "sent" | "delivered" | "read" | "failed" | null;
  delivery_error: string | null;
  /** Only for WhatsApp voice messages since recordings are kept. */
  audio_status: "saving" | "ready" | "failed" | null;
  audio_path: string | null;
  audio_seconds: number | null;
}

/** The name shown for a chat: the verified guest, else their number. Website
 *  visitors have no name, so a short code tells them apart. */
export function chatName(c: Pick<ChatRow, "id" | "channel" | "whatsapp_phone" | "booking">): string {
  if (c.booking?.guests?.full_name) return c.booking.guests.full_name;
  if (c.booking) return c.booking.booking_number;
  if (c.channel === "whatsapp" && c.whatsapp_phone) return `+${c.whatsapp_phone}`;
  return `Visitor ${c.id.slice(0, 4).toUpperCase()}`;
}

/** The guest's number, ready to dial, or null if we don't have one. Website
 *  visitors only have one after they show their booking to the AI. */
export function phoneToCall(c: Pick<ChatRow, "whatsapp_phone" | "booking">): string | null {
  if (c.whatsapp_phone) return `+${c.whatsapp_phone}`;
  const typed = c.booking?.guests?.phone?.trim() ?? "";
  const digits = typed.replace(/\D/g, "");
  if (digits.length < 7) return null;
  if (typed.startsWith("+")) return `+${digits}`;
  if (digits.startsWith("00")) return `+${digits.slice(2)}`;
  // Without a country code it is a number in Nepal.
  if (digits.startsWith("0")) return `+977${digits.slice(1)}`;
  if (digits.length === 10) return `+977${digits}`;
  return digits.length > 10 ? `+${digits}` : digits;
}

/** The newest message on one line, like "AI: Hi, welcome to…". */
export function lastMessageText(last: ChatRow["last"]): string {
  if (!last) return "No messages yet";
  const who = last.sender === "assistant" ? "AI: " : last.sender === "staff" ? "Staff: " : "";
  return who + (last.audio_status ? "Voice message" : last.content.replace(/\s+/g, " ").trim());
}

/** Search by name, phone number, booking number or the newest message. */
export function matchesSearch(c: ChatRow, search: string): boolean {
  const words = search.trim().toLowerCase();
  if (!words) return true;
  const text = [chatName(c), phoneToCall(c), c.booking?.booking_number, lastMessageText(c.last)];
  return text.some((t) => t?.toLowerCase().includes(words));
}
