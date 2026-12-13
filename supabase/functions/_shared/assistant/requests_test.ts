import { assert, assertEquals } from "jsr:@std/assert@1";
import { MAX_REQUESTS_PER_DAY, type NewServiceRequest, type RequestRepo, runRequestTool } from "./requests.ts";
import type { BookingContext, BookingRepo, BookingSummary } from "./booking.ts";

const NOW = new Date("2026-12-14T08:00:00Z");

function makeRepo(opts: { status?: string | null; countToday?: number; throws?: boolean } = {}) {
  const created: NewServiceRequest[] = [];
  const counted: { bookingId: string; since: string }[] = [];
  const repo = {
    bookingSummary: () =>
      Promise.resolve(
        opts.status === null ? null : ({ booking_status: opts.status ?? "checked_in", room_number: "102" } as unknown as BookingSummary),
      ),
    createServiceRequest: (row: NewServiceRequest) => {
      if (opts.throws) return Promise.reject(new Error("db down"));
      created.push(row);
      return Promise.resolve(41 + created.length);
    },
    countAiRequestsSince: (bookingId: string, since: string) => {
      counted.push({ bookingId, since });
      return Promise.resolve(opts.countToday ?? 0);
    },
    requestsForBooking: () =>
      Promise.resolve([{ request_no: 42, title: "Two extra towels", status: "in_progress", created_at: "2026-12-14T07:00:00Z" }]),
  } as unknown as RequestRepo & BookingRepo;
  return { repo, created, counted };
}

const verified = (): BookingContext => ({ conversationId: "c1", verifiedBookingId: "b1" });
const notVerified = (): BookingContext => ({ conversationId: "c1", verifiedBookingId: null });

Deno.test("verified staying guest: request is saved with their booking and chat, source from the server", async () => {
  const { repo, created } = makeRepo();
  const r = await runRequestTool(
    "create_service_request",
    { category: "towels_linen", title: "Two extra towels", details: "for room 102", priority: "normal" },
    repo,
    verified(),
    NOW,
  );
  const body = JSON.parse(r.content);
  assertEquals(body.created, true);
  assertEquals(body.number, "SR-42");
  assertEquals(created, [{
    booking_id: "b1",
    conversation_id: "c1",
    category: "towels_linen",
    title: "Two extra towels",
    details: "for room 102",
    priority: "normal",
  }]);
});

Deno.test("not verified: no request, ask for the booking check", async () => {
  const { repo, created } = makeRepo();
  const r = await runRequestTool("create_service_request", { category: "cleaning", title: "Clean room" }, repo, notVerified(), NOW);
  assertEquals(r.isError, true);
  assert(r.content.includes("verify_booking"));
  assertEquals(created.length, 0);
});

Deno.test("verified but not a current stay (cancelled / checked out / missing): no request", async () => {
  for (const status of ["cancelled", "checked_out", "pending_approval", null]) {
    const { repo, created } = makeRepo({ status });
    const r = await runRequestTool("create_service_request", { category: "cleaning", title: "Clean room" }, repo, verified(), NOW);
    assertEquals(r.isError, true);
    assertEquals(created.length, 0);
  }
});

Deno.test("5 a day: the 6th request in 24 hours is refused", async () => {
  const { repo, created, counted } = makeRepo({ countToday: MAX_REQUESTS_PER_DAY });
  const r = await runRequestTool("create_service_request", { category: "food", title: "Tea" }, repo, verified(), NOW);
  assertEquals(JSON.parse(r.content).created, false);
  assertEquals(created.length, 0);
  assertEquals(counted[0], { bookingId: "b1", since: "2026-12-13T08:00:00.000Z" });
});

Deno.test("unknown category becomes other, priority only normal/urgent, text is cleaned and cut", async () => {
  const { repo, created } = makeRepo();
  await runRequestTool(
    "create_service_request",
    { category: "spa", title: "  Fix\u0000 the   tap  ", details: "x".repeat(2000), priority: "critical" },
    repo,
    verified(),
    NOW,
  );
  assertEquals(created[0].category, "other");
  assertEquals(created[0].priority, "normal");
  assertEquals(created[0].title, "Fix the tap");
  assertEquals(created[0].details?.length, 1000);
});

Deno.test("empty title: ask what they need", async () => {
  const { repo, created } = makeRepo();
  const r = await runRequestTool("create_service_request", { category: "other", title: "   " }, repo, verified(), NOW);
  assertEquals(r.isError, true);
  assertEquals(created.length, 0);
});

Deno.test("database down: error, never says it was sent", async () => {
  const { repo } = makeRepo({ throws: true });
  const r = await runRequestTool("create_service_request", { category: "taxi", title: "Taxi" }, repo, verified(), NOW);
  assertEquals(r.isError, true);
  assert(r.content.includes("Do not say it was sent"));
});

Deno.test("my_requests: status in plain words, only after the booking check", async () => {
  const { repo } = makeRepo();
  const r = await runRequestTool("my_requests", {}, repo, verified(), NOW);
  assertEquals(JSON.parse(r.content).requests, [{ number: "SR-42", title: "Two extra towels", status: "being done now" }]);
  const r2 = await runRequestTool("my_requests", {}, repo, notVerified(), NOW);
  assertEquals(r2.isError, true);
});
