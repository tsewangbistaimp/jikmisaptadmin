// PDFs for Jikmis Assistant (AI assistant, Step 10).
//
// The AI can ask for ONE tool, find_document, with a few words about what the
// guest wants (e.g. "house rules"). This file picks the PDF itself from the
// Documents page (Step 9) and attaches its link to the reply. The AI never
// sees or writes a link.
//
// Who gets what:
//   - Public + On PDFs: anyone.
//   - Guests only + On PDFs: only in a chat that passed the booking check
//     (Step 6) AND whose booking is confirmed or checked in. Their link is a
//     private, time-limited link (SIGNED_LINK_SECONDS).
//   - Switched-off PDFs: never (the repo only returns On PDFs).

import type { ToolDefinition } from "./anthropic.ts";
import type { ToolResult } from "./tools.ts";
import { type BookingContext, type BookingRepo, unlocksGuestInfo } from "./booking.ts";
import type { MediaAttachment } from "./media.ts";

/** An On PDF from the documents table. */
export interface DocumentInfo {
  title: string;
  description: string | null;
  visibility: "public" | "guests_only";
  storage_bucket: "documents-public" | "documents-private";
  storage_path: string;
}

export interface DocumentRepo {
  /** PDFs that are switched On, in Documents page order. */
  activeDocuments(): Promise<DocumentInfo[]>;
  /** A link the guest can open: public link, or a signed link for the private bucket. null if it can't be made. */
  documentLink(doc: DocumentInfo, expiresInSeconds: number): Promise<string | null>;
}

/** PDFs chosen during this reply. */
export interface DocumentContext {
  attachments: MediaAttachment[];
}

export const MAX_DOCUMENTS_PER_REPLY = 2;
/** How long a Guests only link works: 1 hour. */
export const SIGNED_LINK_SECONDS = 60 * 60;

export const DOCUMENT_TOOL_DEFINITIONS: ToolDefinition[] = [
  {
    name: "find_document",
    description:
      "Sends the guest a PDF from the apartment (e.g. house rules, welcome guide, menu, wifi guide). Use it when a " +
      "guest asks for a document or for information that may be in one. Give a few words about what they want. " +
      "The link is shown to the guest under your reply by the system: never write a link yourself. If the result " +
      "lists several PDFs, ask the guest which one they want.",
    input_schema: {
      type: "object",
      properties: {
        about: { type: "string", description: "What the guest wants, in a few English words, e.g. 'house rules'" },
      },
      required: ["about"],
      additionalProperties: false,
    },
  },
];

export const DOCUMENT_TOOL_NAMES = new Set(DOCUMENT_TOOL_DEFINITIONS.map((t) => t.name));

const ok = (data: unknown): ToolResult => ({ content: JSON.stringify(data), isError: false });
const fail = (message: string): ToolResult => ({ content: message, isError: true });

// Small words that say nothing about which PDF is wanted.
const STOP_WORDS = new Set([
  "the", "a", "an", "of", "for", "and", "or", "to", "in", "on", "my", "your", "our", "me", "please", "pdf",
  "document", "documents", "file", "doc", "send", "give", "show", "share", "can", "i", "get", "is", "with",
]);

function words(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((w) => w.length > 1 && !STOP_WORDS.has(w));
}

/** Same word, or one is the start of the other ("rule" / "rules"). */
const wordMatch = (a: string, b: string) => a === b || (a.length >= 3 && b.startsWith(a)) || (b.length >= 3 && a.startsWith(b));

/** How well a PDF fits the request: title words count more than description words. */
export function scoreDocument(doc: DocumentInfo, about: string): number {
  const wanted = words(about);
  if (wanted.length === 0) return 0;
  const title = words(doc.title);
  const desc = words(doc.description ?? "");
  let score = 0;
  for (const w of wanted) {
    if (title.some((t) => wordMatch(w, t))) score += 3;
    else if (desc.some((d) => wordMatch(w, d))) score += 1;
  }
  return score;
}

function isSafeUrl(url: string): boolean {
  try {
    return new URL(url).protocol === "https:";
  } catch {
    return false;
  }
}

const SENT_NOTE = "The PDF link will be shown to the guest under your reply. Do not write any link.";

/** Runs find_document. Never throws: problems come back as an error result. */
export async function runDocumentTool(
  name: string,
  input: unknown,
  repo: DocumentRepo & BookingRepo,
  bookingCtx: BookingContext,
  ctx: DocumentContext,
): Promise<ToolResult> {
  try {
    if (name !== "find_document") return fail(`Unknown tool "${name}".`);
    const about = typeof (input as { about?: unknown })?.about === "string"
      ? ((input as { about: string }).about).slice(0, 200)
      : "";
    if (words(about).length === 0) return fail("Ask the guest which document they want.");

    const all = await repo.activeDocuments();

    // Guests only PDFs only for a verified chat with a confirmed or checked-in booking.
    let isGuest = false;
    if (bookingCtx.verifiedBookingId) {
      const booking = await repo.bookingSummary(bookingCtx.verifiedBookingId);
      isGuest = unlocksGuestInfo(booking?.booking_status);
    }
    const allowed = all.filter((d) => d.visibility === "public" || isGuest);

    const scored = allowed
      .map((d) => ({ d, score: scoreDocument(d, about) }))
      .filter((x) => x.score > 0)
      .sort((a, b) => b.score - a.score);

    if (scored.length === 0) {
      const hiddenMatch = !isGuest &&
        all.some((d) => d.visibility === "guests_only" && scoreDocument(d, about) > 0);
      if (hiddenMatch) {
        return ok({
          sent: false,
          guests_only: true,
          note: "A matching PDF is only for staying guests. Ask for the booking code and phone number " +
            "(verify_booking), then try again. Do not describe what is in it.",
        });
      }
      return ok({
        sent: false,
        available: allowed.map((d) => d.title),
        note: "No PDF matches. Say so. If one of the available PDFs may help, offer it; otherwise suggest reception.",
      });
    }

    // Several equally good matches: let the guest choose.
    const best = scored.filter((x) => x.score === scored[0].score);
    if (best.length > MAX_DOCUMENTS_PER_REPLY) {
      return ok({
        sent: false,
        ask_which: true,
        options: best.map((x) => x.d.title),
        note: "Several PDFs match. Ask the guest which one they want.",
      });
    }

    const sent: string[] = [];
    for (const { d } of best) {
      if (ctx.attachments.length >= MAX_DOCUMENTS_PER_REPLY) break;
      const url = await repo.documentLink(d, SIGNED_LINK_SECONDS);
      if (!url || !isSafeUrl(url)) continue;
      if (ctx.attachments.some((a) => a.url === url)) continue;
      ctx.attachments.push({ type: "document", url, title: d.title });
      sent.push(d.title);
    }
    if (sent.length === 0) {
      return fail("The PDF could not be sent right now. Do not guess its contents: say reception can share it.");
    }
    return ok({
      sent: true,
      titles: sent,
      ...(sent.length < best.length ? { note_limit: "Only some PDFs fit in one reply." } : {}),
      note: best.some((x) => x.d.visibility === "guests_only")
        ? `${SENT_NOTE} Private links stop working after 1 hour; the guest can ask again.`
        : SENT_NOTE,
    });
  } catch (err) {
    console.error(`assistant: tool ${name} failed:`, err instanceof Error ? err.message : err);
    return fail("The PDFs could not be loaded. Do not guess: say reception can share it.");
  }
}
