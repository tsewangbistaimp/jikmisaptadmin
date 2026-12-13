// Tests for the WhatsApp send flow, using a fake database and a fake Meta.
// No real message is sent.
// Run with:  npx deno test --node-modules-dir=none supabase/functions/_shared/whatsapp_send_test.ts
import { assert, assertEquals, assertFalse } from "jsr:@std/assert@1";
import {
  type ClaimRow,
  dedupeKeyFor,
  type FinishPatch,
  invoiceNumberFor,
  type LoadedBooking,
  type SendClient,
  sendBookingWhatsApp,
  type SendRepo,
} from "./whatsapp_send.ts";

const BOOKING_ID = "11111111-1111-1111-1111-111111111111";
const TX_ADVANCE = "22222222-2222-2222-2222-222222222222";
const TX_LATER = "33333333-3333-3333-3333-333333333333";
const TX_REFUND = "44444444-4444-4444-4444-444444444444";
const NOW = new Date("2026-12-13T09:30:00Z");

function makeBooking(overrides: { status?: string; consent?: boolean; phone?: string | null } = {}): LoadedBooking {
  return {
    booking: {
      id: BOOKING_ID, booking_number: "JK-00012", booking_status: overrides.status ?? "confirmed",
      check_in: "2026-12-15", check_out: "2027-01-15", total_amount: "45000.00", discount: "0", tax: "0", guest_id: "g1",
    },
    guest: { id: "g1", full_name: "Pema Sherpa", phone: overrides.phone === undefined ? "9812345678" : overrides.phone, whatsapp_consent: overrides.consent ?? true },
    room: { room_number: "101", room_type: "Standard" },
    addOns: [],
    transactions: [
      { id: TX_ADVANCE, amount: "10000.00", transaction_type: "partial", notes: "Advance payment at booking", created_at: "2026-12-13T09:00:00Z" },
      { id: TX_LATER, amount: "5000.00", transaction_type: "partial", notes: null, created_at: "2026-12-20T09:00:00Z" },
      { id: TX_REFUND, amount: "1000.00", transaction_type: "refund", notes: null, created_at: "2026-12-21T09:00:00Z" },
    ],
  };
}

/** A fake database that behaves like notification_log's unique dedupe_key. */
function fakeRepo(booking: LoadedBooking | null, opts: { recent?: number; invoices?: number; saveFails?: boolean } = {}) {
  type Row = Omit<ClaimRow, "status" | "message"> & Omit<Partial<FinishPatch>, "status" | "message"> & {
    id: string;
    status: string;
    message: string;
  };
  const rows: Row[] = [];
  const saved: string[] = [];
  const repo: SendRepo = {
    loadBooking: () => Promise.resolve(booking),
    countRecentWhatsApp: () => Promise.resolve(opts.recent ?? 0),
    countInvoices: () => Promise.resolve(opts.invoices ?? 0),
    claim: (row) => {
      if (row.dedupe_key && rows.some((r) => r.dedupe_key === row.dedupe_key)) return Promise.resolve("duplicate");
      const id = `n${rows.length + 1}`;
      rows.push({ ...row, id });
      return Promise.resolve({ id });
    },
    finish: (id, patch) => {
      Object.assign(rows.find((r) => r.id === id)!, patch);
      return Promise.resolve();
    },
    saveInvoice: (path) => {
      saved.push(path);
      return Promise.resolve({ ok: !opts.saveFails });
    },
  };
  return { repo, rows, saved };
}

function fakeClient(opts: { uploadFails?: boolean; sendFails?: boolean } = {}) {
  const sent: Parameters<SendClient["sendTemplate"]>[0][] = [];
  const client: SendClient = {
    uploadPdf: () =>
      Promise.resolve(opts.uploadFails
        ? { ok: false, error: { code: 0, message: "Could not reach WhatsApp (network problem). Try again in a few minutes.", retryable: true } }
        : { ok: true, mediaId: "MEDIA-1" }),
    sendTemplate: (o) => {
      sent.push(o);
      return Promise.resolve(opts.sendFails
        ? { ok: false, error: { code: 132001, message: "The WhatsApp template doesn't exist or isn't approved yet. Check WhatsApp Manager.", retryable: false } }
        : { ok: true, messageId: `wamid.${sent.length}` });
    },
  };
  return { client, sent };
}

const run = (req: Parameters<typeof sendBookingWhatsApp>[0], repo: SendRepo, client: SendClient) =>
  sendBookingWhatsApp(req, { repo, client, now: () => NOW });

// ---- Helpers ------------------------------------------------------------------

Deno.test("dedupe keys: one confirmation per booking, one update per payment, none for resends", () => {
  assertEquals(dedupeKeyFor({ bookingId: "b", kind: "booking_confirmation" }), "booking_confirmation:b");
  assertEquals(dedupeKeyFor({ bookingId: "b", kind: "payment_update", transactionId: "t" }), "payment_update:t");
  assertEquals(dedupeKeyFor({ bookingId: "b", kind: "resend" }), null);
});

Deno.test("invoice numbers count up per booking", () => {
  assertEquals(invoiceNumberFor("JK-00012", 0), "INV-JK-00012-01");
  assertEquals(invoiceNumberFor("JK-00012", 9), "INV-JK-00012-10");
});

// ---- Happy paths ----------------------------------------------------------------

Deno.test("booking confirmation is sent with the invoice and recorded as sent", async () => {
  const db = fakeRepo(makeBooking());
  const meta = fakeClient();
  const out = await run({ bookingId: BOOKING_ID, kind: "booking_confirmation" }, db.repo, meta.client);

  assertEquals(out.status, "sent");
  assertEquals(out.invoiceNumber, "INV-JK-00012-01");
  assertEquals(db.saved, [`${BOOKING_ID}/INV-JK-00012-01.pdf`]);
  assertEquals(meta.sent.length, 1);
  assertEquals(meta.sent[0].to, "9779812345678");
  assertEquals(meta.sent[0].template, "booking_confirmation");
  assertEquals(meta.sent[0].documentFilename, "Invoice-JK-00012.pdf");
  // Amounts come from the saved payments: 10,000 advance + 5,000 - 1,000 refund.
  assertEquals(meta.sent[0].values.advance_paid, "10,000");
  assertEquals(meta.sent[0].values.total_paid, "14,000");
  assertEquals(meta.sent[0].values.due_balance, "31,000");
  assertEquals(meta.sent[0].values.total_nights, "31");

  const row = db.rows[0];
  assertEquals(row.status, "sent");
  assertEquals(row.whatsapp_message_id, "wamid.1");
  assertEquals(row.delivery_status, "sent");
  assertEquals(row.dedupe_key, `booking_confirmation:${BOOKING_ID}`);
  assertEquals(row.invoice_path, `${BOOKING_ID}/INV-JK-00012-01.pdf`);
  assertEquals(row.sent_at, NOW.toISOString());
  assert(row.message?.includes("due NPR 31,000"));
});

Deno.test("payment update uses the payment_update template and that payment's amount", async () => {
  const db = fakeRepo(makeBooking(), { invoices: 1 });
  const meta = fakeClient();
  const out = await run({ bookingId: BOOKING_ID, kind: "payment_update", transactionId: TX_LATER }, db.repo, meta.client);
  assertEquals(out.status, "sent");
  assertEquals(out.invoiceNumber, "INV-JK-00012-02");
  assertEquals(meta.sent[0].template, "payment_update");
  assertEquals(meta.sent[0].values.payment_amount, "5,000");
  assertEquals(meta.sent[0].values.payment_status, "Partly paid");
  assertEquals(db.rows[0].transaction_id, TX_LATER);
  assertEquals(db.rows[0].dedupe_key, `payment_update:${TX_LATER}`);
});

// ---- Duplicates -----------------------------------------------------------------

Deno.test("a second automatic confirmation is refused and nothing is sent again", async () => {
  const db = fakeRepo(makeBooking());
  const meta = fakeClient();
  await run({ bookingId: BOOKING_ID, kind: "booking_confirmation" }, db.repo, meta.client);
  const second = await run({ bookingId: BOOKING_ID, kind: "booking_confirmation" }, db.repo, meta.client);
  assertEquals(second.status, "duplicate");
  assertEquals(meta.sent.length, 1);
});

Deno.test("two requests at the same moment send only one message", async () => {
  const db = fakeRepo(makeBooking());
  const meta = fakeClient();
  const results = await Promise.all([
    run({ bookingId: BOOKING_ID, kind: "booking_confirmation" }, db.repo, meta.client),
    run({ bookingId: BOOKING_ID, kind: "booking_confirmation" }, db.repo, meta.client),
  ]);
  assertEquals(results.map((r) => r.status).sort(), ["duplicate", "sent"]);
  assertEquals(meta.sent.length, 1);
});

Deno.test("a resend within a minute is refused; later it is allowed", async () => {
  const meta = fakeClient();
  const busy = fakeRepo(makeBooking(), { recent: 1 });
  assertEquals((await run({ bookingId: BOOKING_ID, kind: "resend" }, busy.repo, meta.client)).status, "too_soon");
  assertEquals(busy.rows.length, 0);

  const quiet = fakeRepo(makeBooking());
  const out = await run({ bookingId: BOOKING_ID, kind: "resend" }, quiet.repo, meta.client);
  assertEquals(out.status, "sent");
  assertEquals(quiet.rows[0].dedupe_key, null);
  assertEquals(meta.sent[0].template, "booking_confirmation");
});

// ---- Things that must NOT send ------------------------------------------------------

Deno.test("no consent: recorded as failed with a clear reason, nothing sent", async () => {
  const db = fakeRepo(makeBooking({ consent: false }));
  const meta = fakeClient();
  const out = await run({ bookingId: BOOKING_ID, kind: "booking_confirmation" }, db.repo, meta.client);
  assertEquals(out.status, "failed");
  assert(out.message.includes("hasn't agreed"));
  assertEquals(db.rows[0].status, "failed");
  assertEquals(meta.sent.length, 0);
  assertEquals(db.saved.length, 0);
});

Deno.test("invalid phone number: recorded as failed, nothing sent", async () => {
  const db = fakeRepo(makeBooking({ phone: "12345" }));
  const meta = fakeClient();
  const out = await run({ bookingId: BOOKING_ID, kind: "booking_confirmation" }, db.repo, meta.client);
  assertEquals(out.status, "failed");
  assert(db.rows[0].failure_reason!.length > 10);
  assertEquals(meta.sent.length, 0);
});

Deno.test("cancelled or pending bookings get no message and no row", async () => {
  for (const status of ["cancelled", "pending_approval", "rejected"]) {
    const db = fakeRepo(makeBooking({ status }));
    const meta = fakeClient();
    const out = await run({ bookingId: BOOKING_ID, kind: "booking_confirmation" }, db.repo, meta.client);
    assertEquals(out.status, "skipped");
    assertEquals(db.rows.length, 0);
    assertEquals(meta.sent.length, 0);
  }
});

Deno.test("checked-out bookings get payment updates but not a new automatic confirmation", async () => {
  const meta = fakeClient();
  assertEquals((await run({ bookingId: BOOKING_ID, kind: "booking_confirmation" }, fakeRepo(makeBooking({ status: "checked_out" })).repo, meta.client)).status, "skipped");
  assertEquals((await run({ bookingId: BOOKING_ID, kind: "payment_update", transactionId: TX_LATER }, fakeRepo(makeBooking({ status: "checked_out" })).repo, meta.client)).status, "sent");
});

Deno.test("payment update for an unknown payment or a refund is skipped", async () => {
  const meta = fakeClient();
  for (const tx of ["99999999-9999-9999-9999-999999999999", TX_REFUND]) {
    const db = fakeRepo(makeBooking());
    const out = await run({ bookingId: BOOKING_ID, kind: "payment_update", transactionId: tx }, db.repo, meta.client);
    assertEquals(out.status, "skipped");
    assertEquals(db.rows.length, 0);
  }
  assertEquals(meta.sent.length, 0);
});

Deno.test("missing booking is skipped", async () => {
  const out = await run({ bookingId: BOOKING_ID, kind: "resend" }, fakeRepo(null).repo, fakeClient().client);
  assertEquals(out.status, "skipped");
});

// ---- Failures are recorded, never thrown ------------------------------------------------

Deno.test("invoice storage failure: recorded, nothing sent", async () => {
  const db = fakeRepo(makeBooking(), { saveFails: true });
  const meta = fakeClient();
  const out = await run({ bookingId: BOOKING_ID, kind: "booking_confirmation" }, db.repo, meta.client);
  assertEquals(out.status, "failed");
  assertEquals(db.rows[0].status, "failed");
  assertEquals(meta.sent.length, 0);
});

Deno.test("WhatsApp unreachable: recorded as failed with the invoice kept for retry", async () => {
  const db = fakeRepo(makeBooking());
  const out = await run({ bookingId: BOOKING_ID, kind: "booking_confirmation" }, db.repo, fakeClient({ uploadFails: true }).client);
  assertEquals(out.status, "failed");
  assert(db.rows[0].failure_reason!.includes("network"));
  assertEquals(db.rows[0].invoice_path, `${BOOKING_ID}/INV-JK-00012-01.pdf`);
  assertFalse(db.rows[0].whatsapp_message_id);
});

Deno.test("template not approved: recorded as failed with Meta's reason in plain words", async () => {
  const db = fakeRepo(makeBooking());
  const out = await run({ bookingId: BOOKING_ID, kind: "booking_confirmation" }, db.repo, fakeClient({ sendFails: true }).client);
  assertEquals(out.status, "failed");
  assert(db.rows[0].failure_reason!.includes("isn't approved"));
});

Deno.test("an unexpected error never leaves the row stuck on pending", async () => {
  const db = fakeRepo(makeBooking());
  db.repo.countInvoices = () => Promise.reject(new Error("db down"));
  const out = await run({ bookingId: BOOKING_ID, kind: "booking_confirmation" }, db.repo, fakeClient().client);
  assertEquals(out.status, "failed");
  assertEquals(db.rows[0].status, "failed");
});
