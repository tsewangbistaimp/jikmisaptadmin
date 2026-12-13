import { assert, assertEquals } from "jsr:@std/assert@1";
import {
  type BookingContext,
  type BookingRepo,
  type BookingSummary,
  FAILED_CHECK_NOTE,
  MAX_FAILED_CHECKS_PER_HOUR,
  normalizeBookingCode,
  phonesMatch,
  runBookingTool,
  unlocksGuestInfo,
} from "./booking.ts";

const NOW = new Date("2026-12-13T06:00:00Z");

const SUMMARY: BookingSummary = {
  booking_number: "JK-00012",
  guest_name: "Pema Sherpa",
  room_number: "101",
  room_type: "Single Studio",
  check_in: "2026-12-20",
  check_out: "2026-12-23",
  nights: 3,
  guest_count: 1,
  booking_status: "confirmed",
  payment_status: "partial",
  total_amount: 4500,
  advance_paid: 2000,
  remaining_balance: 2500,
};

function fakeRepo(opts: { failed?: number; status?: string; throws?: boolean } = {}) {
  const failedNotes: string[] = [];
  const verified: string[] = [];
  const summaryCalls: string[] = [];
  const repo: BookingRepo = {
    findBookingForCheck: (code) => {
      if (opts.throws) return Promise.reject(new Error("db down"));
      if (code === "JK-00012") return Promise.resolve({ id: "b-12", phone: "9801234567" });
      if (code === "JK-00013") return Promise.resolve({ id: "b-13", phone: "+977 9812345678" });
      return Promise.resolve(null);
    },
    bookingSummary: (id) => {
      summaryCalls.push(id);
      return Promise.resolve(
        id === "b-12" ? { ...SUMMARY, booking_status: opts.status ?? "confirmed" } : { ...SUMMARY, booking_number: "JK-00013" },
      );
    },
    countFailedChecksSince: () => Promise.resolve((opts.failed ?? 0) + failedNotes.length),
    recordFailedCheck: (conversationId) => {
      failedNotes.push(conversationId);
      return Promise.resolve();
    },
    setVerifiedBooking: (_c, bookingId) => {
      verified.push(bookingId);
      return Promise.resolve();
    },
    guestsOnlyKnowledge: () =>
      Promise.resolve([{ title: "Wi-Fi password", category: "wifi", content: "jikmis2026" }]),
  };
  return { repo, failedNotes, verified, summaryCalls };
}

const ctx = (verifiedBookingId: string | null = null): BookingContext => ({ conversationId: "c1", verifiedBookingId });

Deno.test("normalizeBookingCode accepts common ways of writing the code", () => {
  assertEquals(normalizeBookingCode("JK-00012"), "JK-00012");
  assertEquals(normalizeBookingCode("jk 12"), "JK-00012");
  assertEquals(normalizeBookingCode(" jk00012 "), "JK-00012");
  assertEquals(normalizeBookingCode("JK-123456"), "JK-123456");
  assertEquals(normalizeBookingCode("12"), null);
  assertEquals(normalizeBookingCode("AB-00012"), null);
  assertEquals(normalizeBookingCode(12), null);
});

Deno.test("phonesMatch compares the last 10 digits", () => {
  assert(phonesMatch("+977 980-1234567", "9801234567"));
  assert(phonesMatch("9801234567", "9779801234567"));
  assert(!phonesMatch("9801234568", "9801234567"));
  assert(!phonesMatch("123", "123"));
  assert(!phonesMatch("9801234567", null));
});

Deno.test("verify_booking: right code + phone verifies, saves it and shares guests-only info", async () => {
  const db = fakeRepo();
  const c = ctx();
  const r = await runBookingTool("verify_booking", { booking_code: "jk 12", phone: "+977 9801234567" }, db.repo, c, NOW);
  assertEquals(r.isError, false);
  const body = JSON.parse(r.content);
  assertEquals(body.verified, true);
  assertEquals(body.guest_information[0].content, "jikmis2026");
  assertEquals(c.verifiedBookingId, "b-12");
  assertEquals(db.verified, ["b-12"]);
  assertEquals(db.failedNotes.length, 0);
  // The phone number is never sent back to the AI.
  assert(!r.content.includes("9801234567"));
});

Deno.test("verify_booking: a checked-out or cancelled booking gets no guests-only info", async () => {
  for (const status of ["checked_out", "cancelled", "pending_approval"]) {
    const db = fakeRepo({ status });
    const r = await runBookingTool("verify_booking", { booking_code: "JK-00012", phone: "9801234567" }, db.repo, ctx(), NOW);
    const body = JSON.parse(r.content);
    assertEquals(body.verified, true);
    assertEquals(body.guest_information, undefined);
  }
});

Deno.test("verify_booking: wrong phone or unknown code fails the same way and is counted", async () => {
  const db = fakeRepo();
  const c = ctx();
  const a = await runBookingTool("verify_booking", { booking_code: "JK-00012", phone: "9800000000" }, db.repo, c, NOW);
  const b = await runBookingTool("verify_booking", { booking_code: "JK-99999", phone: "9801234567" }, db.repo, c, NOW);
  const bad = await runBookingTool("verify_booking", { booking_code: "hello", phone: "9801234567" }, db.repo, c, NOW);
  assertEquals(a.content, b.content);
  assertEquals(a.content, bad.content);
  assertEquals(JSON.parse(a.content).verified, false);
  assertEquals(c.verifiedBookingId, null);
  assertEquals(db.failedNotes.length, 3);
  assertEquals(db.verified.length, 0);
});

Deno.test("verify_booking: after 5 wrong tries in an hour, checks are blocked (even a right one)", async () => {
  const db = fakeRepo({ failed: MAX_FAILED_CHECKS_PER_HOUR });
  const c = ctx();
  const r = await runBookingTool("verify_booking", { booking_code: "JK-00012", phone: "9801234567" }, db.repo, c, NOW);
  assertEquals(r.isError, true);
  assert(r.content.includes("blocked for one hour"));
  assertEquals(c.verifiedBookingId, null);
  assertEquals(db.verified.length, 0);
});

Deno.test("my_booking: refused before verification", async () => {
  const db = fakeRepo();
  const r = await runBookingTool("my_booking", {}, db.repo, ctx(), NOW);
  assertEquals(r.isError, true);
  assertEquals(db.summaryCalls.length, 0);
});

Deno.test("my_booking: only ever reads the booking verified in this chat", async () => {
  const db = fakeRepo();
  // Even if the AI passes another booking, only the verified one is read.
  const r = await runBookingTool("my_booking", { booking_id: "b-13", booking_code: "JK-00013" }, db.repo, ctx("b-12"), NOW);
  assertEquals(r.isError, false);
  assertEquals(db.summaryCalls, ["b-12"]);
  const body = JSON.parse(r.content);
  assertEquals(body.booking_number, "JK-00012");
  assertEquals(body.remaining_balance, 2500);
});

Deno.test("booking tools: a database error is never a guess", async () => {
  const db = fakeRepo({ throws: true });
  const r = await runBookingTool("verify_booking", { booking_code: "JK-00012", phone: "9801234567" }, db.repo, ctx(), NOW);
  assertEquals(r.isError, true);
  assert(r.content.includes("Do not guess"));
});

Deno.test("unlocksGuestInfo only for confirmed or checked-in bookings", () => {
  assert(unlocksGuestInfo("confirmed"));
  assert(unlocksGuestInfo("checked_in"));
  assert(!unlocksGuestInfo("checked_out"));
  assert(!unlocksGuestInfo(undefined));
  assertEquals(FAILED_CHECK_NOTE, "booking_check_failed");
});
