import { assert, assertEquals } from "jsr:@std/assert@1";
import {
  type DocumentContext,
  type DocumentInfo,
  type DocumentRepo,
  EXCERPT_CHARS,
  MAX_EXCERPTS,
  runDocumentTool,
  scoreDocument,
  scoreExcerpt,
  splitIntoExcerpts,
} from "./documents.ts";
import type { BookingContext, BookingRepo, BookingSummary } from "./booking.ts";

// What find_document sees: only On PDFs (the repo filters is_active).
const DOCS: DocumentInfo[] = [
  { title: "House rules", description: "Quiet hours, smoking, visitors", visibility: "public", storage_bucket: "documents-public", storage_path: "rules.pdf" },
  { title: "Restaurant menu", description: "Food and drinks", visibility: "public", storage_bucket: "documents-public", storage_path: "menu.pdf" },
  { title: "Welcome guide", description: "Wifi password and door code", visibility: "guests_only", storage_bucket: "documents-private", storage_path: "welcome.pdf" },
];

function makeRepo(opts: { docs?: DocumentInfo[]; status?: string; throws?: boolean; noLink?: boolean } = {}) {
  const links: { path: string; seconds: number }[] = [];
  const repo = {
    activeDocuments: () => (opts.throws ? Promise.reject(new Error("db down")) : Promise.resolve(opts.docs ?? DOCS)),
    documentLink: (d: DocumentInfo, seconds: number) => {
      links.push({ path: d.storage_path, seconds });
      if (opts.noLink) return Promise.resolve(null);
      return Promise.resolve(
        d.storage_bucket === "documents-public"
          ? `https://x.supabase.co/storage/v1/object/public/documents-public/${d.storage_path}`
          : `https://x.supabase.co/storage/v1/object/sign/documents-private/${d.storage_path}?token=t`,
      );
    },
    bookingSummary: () =>
      Promise.resolve(opts.status ? ({ booking_status: opts.status } as unknown as BookingSummary) : null),
  } as unknown as DocumentRepo & BookingRepo;
  return { repo, links };
}

const booking = (verified: boolean): BookingContext => ({ conversationId: "c1", verifiedBookingId: verified ? "b1" : null });
const ctx = (): DocumentContext => ({ attachments: [] });

Deno.test("public PDF goes to anyone, and the AI never sees the link", async () => {
  const { repo } = makeRepo();
  const c = ctx();
  const r = await runDocumentTool("find_document", { about: "house rules" }, repo, booking(false), c);
  assertEquals(JSON.parse(r.content).sent, true);
  assertEquals(c.attachments, [{ type: "document", url: "https://x.supabase.co/storage/v1/object/public/documents-public/rules.pdf", title: "House rules" }]);
  assert(!r.content.includes("http"));
});

Deno.test("guests only PDF is not sent before the booking check", async () => {
  const { repo, links } = makeRepo();
  const c = ctx();
  const r = await runDocumentTool("find_document", { about: "welcome guide" }, repo, booking(false), c);
  const body = JSON.parse(r.content);
  assertEquals(body.sent, false);
  assertEquals(body.guests_only, true);
  assertEquals(c.attachments.length, 0);
  assertEquals(links.length, 0);
  // Its title is not given away either.
  assert(!r.content.includes("Welcome guide"));
});

Deno.test("guests only PDF is not sent for a verified but cancelled booking", async () => {
  const { repo } = makeRepo({ status: "cancelled" });
  const c = ctx();
  const r = await runDocumentTool("find_document", { about: "welcome guide" }, repo, booking(true), c);
  assertEquals(JSON.parse(r.content).sent, false);
  assertEquals(c.attachments.length, 0);
});

Deno.test("guests only PDF is sent as a 1-hour private link to a confirmed or checked-in guest", async () => {
  for (const status of ["confirmed", "checked_in"]) {
    const { repo, links } = makeRepo({ status });
    const c = ctx();
    const r = await runDocumentTool("find_document", { about: "wifi" }, repo, booking(true), c);
    assertEquals(JSON.parse(r.content).sent, true);
    assertEquals(c.attachments[0].title, "Welcome guide");
    assert(c.attachments[0].url.includes("/object/sign/documents-private/"));
    assertEquals(links[0].seconds, 3600);
  }
});

Deno.test("no match: nothing sent, lists only what this guest may get", async () => {
  const { repo } = makeRepo();
  const c = ctx();
  const r = await runDocumentTool("find_document", { about: "parking map" }, repo, booking(false), c);
  const body = JSON.parse(r.content);
  assertEquals(body.sent, false);
  assertEquals(body.available, ["House rules", "Restaurant menu"]);
  assertEquals(c.attachments.length, 0);
});

Deno.test("several equal matches: ask which one", async () => {
  const docs: DocumentInfo[] = ["Guide A", "Guide B", "Guide C"].map((t, i) => ({
    title: t, description: null, visibility: "public", storage_bucket: "documents-public", storage_path: `${i}.pdf`,
  }));
  const { repo } = makeRepo({ docs });
  const c = ctx();
  const r = await runDocumentTool("find_document", { about: "guide" }, repo, booking(false), c);
  const body = JSON.parse(r.content);
  assertEquals(body.ask_which, true);
  assertEquals(body.options, ["Guide A", "Guide B", "Guide C"]);
  assertEquals(c.attachments.length, 0);
});

Deno.test("a non-https link is never attached", async () => {
  const docs: DocumentInfo[] = [DOCS[0]];
  const repo = {
    activeDocuments: () => Promise.resolve(docs),
    documentLink: () => Promise.resolve("javascript:alert(1)"),
    bookingSummary: () => Promise.resolve(null),
  } as unknown as DocumentRepo & BookingRepo;
  const c = ctx();
  const r = await runDocumentTool("find_document", { about: "rules" }, repo, booking(false), c);
  assertEquals(r.isError, true);
  assertEquals(c.attachments.length, 0);
});

Deno.test("link can't be made, or database down: error, nothing made up", async () => {
  for (const opts of [{ noLink: true }, { throws: true }]) {
    const { repo } = makeRepo(opts);
    const c = ctx();
    const r = await runDocumentTool("find_document", { about: "house rules" }, repo, booking(false), c);
    assertEquals(r.isError, true);
    assertEquals(c.attachments.length, 0);
  }
});

Deno.test("empty request: ask which document", async () => {
  const { repo } = makeRepo();
  const r = await runDocumentTool("find_document", { about: "the pdf" }, repo, booking(false), ctx());
  assertEquals(r.isError, true);
});

Deno.test("scoreDocument: title words beat description words, plurals match", () => {
  assert(scoreDocument(DOCS[0], "rule") > scoreDocument(DOCS[0], "smoking"));
  assertEquals(scoreDocument(DOCS[1], "house rules"), 0);
});

// ---- Step 17: searching the text inside PDFs ---------------------------------------

const TEXT_DOCS: DocumentInfo[] = [
  {
    ...DOCS[0],
    content_text: "Quiet hours are 10 PM to 7 AM.\n\nSmoking is not allowed inside the rooms.\n\nVisitors must leave by 9 PM.",
  },
  { ...DOCS[1], content_text: "Breakfast is served from 7 AM to 10 AM.\n\nMomo: Rs 250\n\nDal bhat: Rs 400" },
  { ...DOCS[2], content_text: "Wifi password: jikmis2026\n\nDoor code: 4321" },
  { title: "Scanned map", description: null, visibility: "public", storage_bucket: "documents-public", storage_path: "map.pdf", content_text: "" },
];

const search = (question: string, opts: { verified?: boolean; status?: string } = {}) => {
  const { repo } = makeRepo({ docs: TEXT_DOCS, status: opts.status });
  const c = ctx();
  return runDocumentTool("search_documents", { question }, repo, booking(opts.verified ?? false), c).then((r) => ({
    r,
    body: r.isError ? null : JSON.parse(r.content),
    c,
  }));
};

Deno.test("search_documents returns the matching part of a public PDF, never a link", async () => {
  const { r, body, c } = await search("What time is breakfast?");
  assertEquals(body.found, true);
  assertEquals(body.excerpts[0].pdf, "Restaurant menu");
  assert(body.excerpts[0].text.includes("Breakfast is served from 7 AM to 10 AM."));
  assertEquals(c.attachments.length, 0);
  assert(!r.content.includes("http"));
});

Deno.test("search_documents keeps Guests only text for verified staying guests", async () => {
  const before = await search("wifi password");
  assertEquals(before.body.found, false);
  assertEquals(before.body.guests_only, true);
  assert(!before.r.content.includes("jikmis2026"));

  const cancelled = await search("wifi password", { verified: true, status: "cancelled" });
  assert(!cancelled.r.content.includes("jikmis2026"));

  const after = await search("wifi password", { verified: true, status: "checked_in" });
  assertEquals(after.body.found, true);
  assert(after.r.content.includes("jikmis2026"));
});

Deno.test("search_documents: no match, empty question, and PDFs with no text", async () => {
  assertEquals((await search("swimming pool")).body.found, false);
  assertEquals((await search("what is")).r.isError, true);
  const { repo } = makeRepo({ throws: true });
  const r = await runDocumentTool("search_documents", { question: "breakfast" }, repo, booking(false), ctx());
  assertEquals(r.isError, true);
});

Deno.test("search_documents sends at most a few short excerpts", async () => {
  const long = Array.from({ length: 20 }, (_, i) => `Rule ${i}: guests must keep the room clean and quiet.`).join("\n\n");
  const { repo } = makeRepo({ docs: [{ ...DOCS[0], content_text: long }] });
  const r = await runDocumentTool("search_documents", { question: "room clean quiet" }, repo, booking(false), ctx());
  const body = JSON.parse(r.content);
  assert(body.excerpts.length <= MAX_EXCERPTS);
  for (const e of body.excerpts) assert(e.text.length <= EXCERPT_CHARS);
});

Deno.test("splitIntoExcerpts keeps paragraphs together and cuts long ones", () => {
  assertEquals(splitIntoExcerpts("A\n\nB"), ["A\n\nB"]);
  assertEquals(splitIntoExcerpts(""), []);
  const pieces = splitIntoExcerpts("x".repeat(EXCERPT_CHARS * 2 + 5));
  assertEquals(pieces.length, 3);
  assert(pieces.every((p) => p.length <= EXCERPT_CHARS));
  assertEquals(scoreExcerpt("Breakfast is served at 7", "what time is breakfast"), 1);
});
