import { describe, expect, it } from "vitest";
import { dayLabel, listTime } from "@/components/chats/chat-time";
import { chatName, lastMessageText, matchesSearch, phoneToCall, type ChatRow } from "@/components/chats/types";

const chat = (over: Partial<ChatRow> = {}): ChatRow => ({
  id: "3f2a0000-0000-4000-8000-000000000000",
  channel: "website",
  whatsapp_phone: null,
  mode: "ai",
  needs_human: false,
  last_message_at: "2026-12-25T10:00:00Z",
  handler: null,
  booking: null,
  last: { sender: "assistant", content: "Hi,\nwelcome!", audio_status: null, delivery_status: null },
  ...over,
});

describe("AI Chats", () => {
  it("shows short times in Nepal", () => {
    const today = "2026-12-25";
    expect(listTime("2026-12-25T16:04:00Z", today)).toBe("21:49");
    // 18:30 UTC is already the next day in Nepal.
    expect(listTime("2026-12-24T18:30:00Z", today)).toBe("00:15");
    expect(listTime("2026-12-24T10:00:00Z", today)).toBe("Yesterday");
    expect(listTime("2026-12-21T10:00:00Z", today)).toBe("Monday");
    expect(listTime("2026-12-15T10:00:00Z", today)).toBe("15 Dec");
    expect(listTime("2025-12-15T10:00:00Z", today)).toBe("15 Dec 2025");
    expect([dayLabel("2026-12-25T01:00:00Z", today), dayLabel("2026-12-24T01:00:00Z", today)]).toEqual(["Today", "Yesterday"]);
    expect(dayLabel("2026-12-21T01:00:00Z", today)).toBe("21 Dec 2026");
  });

  it("names every chat", () => {
    expect(chatName(chat())).toBe("Visitor 3F2A");
    expect(chatName(chat({ channel: "whatsapp", whatsapp_phone: "9779800000001" }))).toBe("+9779800000001");
    expect(chatName(chat({ booking: { booking_number: "JK-1", guests: { full_name: "Maya Rai", phone: null } } }))).toBe("Maya Rai");
    expect(chatName(chat({ booking: { booking_number: "JK-1", guests: null } }))).toBe("JK-1");
  });

  it("knows which number to call", () => {
    const booked = (phone: string | null) => phoneToCall(chat({ booking: { booking_number: "JK-1", guests: { full_name: "Maya Rai", phone } } }));
    expect(phoneToCall(chat())).toBeNull();
    expect(phoneToCall(chat({ channel: "whatsapp", whatsapp_phone: "9779800000001" }))).toBe("+9779800000001");
    expect(["9800000001", "+977 980-0000001", "977 9800000001", "00977 9800000001", "09800000001"].map(booked)).toEqual(Array(5).fill("+9779800000001"));
    expect(booked("+44 7700 900123")).toBe("+447700900123");
    expect([booked(null), booked("none"), booked("123")]).toEqual([null, null, null]);
  });

  it("shows and searches the newest message", () => {
    expect(lastMessageText(chat().last)).toBe("AI: Hi, welcome!");
    expect(lastMessageText({ sender: "guest", content: "(x)", audio_status: "ready", delivery_status: null })).toBe("Voice message");
    expect(lastMessageText(null)).toBe("No messages yet");
    const guest = chat({ channel: "whatsapp", whatsapp_phone: "9779800000001", booking: { booking_number: "JK-1", guests: { full_name: "Maya Rai", phone: null } } });
    expect(["maya", " +97798", "jk-1", "WELCOME", ""].every((s) => matchesSearch(guest, s))).toBe(true);
    expect(matchesSearch(guest, "nobody")).toBe(false);
  });
});
