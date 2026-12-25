// Shared WhatsApp Cloud API helpers, used by the WhatsApp Edge Functions
// (added in later steps). Nothing in this file runs by itself.
//
// What it does:
//   1. normalizeWhatsAppNumber()  "9812345678" -> "9779812345678"
//   2. createWhatsAppClient()     upload a PDF to Meta, send an approved
//                                 template with that PDF attached, and
//                                 (Step 16) send the AI's free-form replies
//   3. describeMetaError()        Meta error codes -> plain words for staff
//   4. verifyMetaSignature()      checks a webhook really came from Meta
//
// Secrets (Supabase Dashboard -> Edge Functions -> Secrets), read with
// readWhatsAppConfig(). They are never logged and never sent to a browser:
//   WHATSAPP_ACCESS_TOKEN, WHATSAPP_PHONE_NUMBER_ID, WHATSAPP_API_VERSION,
//   WHATSAPP_BUSINESS_ACCOUNT_ID (not needed for sending, kept for setup),
//   META_APP_SECRET (webhook signature), WHATSAPP_WEBHOOK_VERIFY_TOKEN
//
// Docs:
//   Send messages: https://developers.facebook.com/docs/whatsapp/cloud-api/guides/send-message-templates
//   Upload media:  https://developers.facebook.com/docs/whatsapp/cloud-api/reference/media
//   Error codes:   https://developers.facebook.com/docs/whatsapp/cloud-api/support/error-codes
//   Webhooks:      https://developers.facebook.com/docs/graph-api/webhooks/getting-started

// ---------------------------------------------------------------------------
// 1. Phone numbers
// ---------------------------------------------------------------------------

export type PhoneResult =
  | { ok: true; number: string }
  | { ok: false; error: string };

/** Turns a phone number as Reception typed it into the digits-only
 *  international format WhatsApp needs (country code, no "+").
 *
 *  Rules (owner's choice):
 *   - 10 digits starting with 9 is a Nepali mobile: +977 is added.
 *   - "+..." or "00..." already has a country code: kept as it is.
 *   - 11 to 15 digits not starting with 0: treated as already including the
 *     country code (Reception sometimes leaves out the "+").
 *   - Anything else is refused with a reason staff can act on.
 *  The saved number in the database is never changed by this. */
export function normalizeWhatsAppNumber(raw: string | null | undefined): PhoneResult {
  const input = (raw ?? "").trim();
  if (!input) return { ok: false, error: "The guest has no phone number saved." };

  if (!/^[0-9+\-\s().]+$/.test(input)) {
    return { ok: false, error: "The phone number contains letters or symbols." };
  }

  let digits = input.replace(/[^\d+]/g, "");
  let hasCountryCode = false;

  if (digits.startsWith("+")) {
    digits = digits.slice(1);
    hasCountryCode = true;
  } else if (digits.startsWith("00")) {
    digits = digits.slice(2);
    hasCountryCode = true;
  }

  if (digits.includes("+") || !/^\d+$/.test(digits)) {
    return { ok: false, error: "The phone number is not in a valid format." };
  }

  if (!hasCountryCode) {
    if (/^9\d{9}$/.test(digits)) {
      digits = `977${digits}`;
      hasCountryCode = true;
    } else if (/^[1-9]\d{10,14}$/.test(digits)) {
      hasCountryCode = true;
    } else {
      return {
        ok: false,
        error:
          "The phone number is not a 10-digit Nepali mobile number. For a foreign guest, add the country code (for example +91 ...).",
      };
    }
  }

  if (digits.startsWith("977") && !/^9779\d{9}$/.test(digits)) {
    return { ok: false, error: "The Nepali number should have 10 digits and start with 9." };
  }

  if (!/^[1-9]\d{7,14}$/.test(digits)) {
    return { ok: false, error: "The phone number has too few or too many digits." };
  }

  return { ok: true, number: digits };
}

/** Shows only the last 3 digits, for logs: "9779812345678" -> "*********678". */
export function maskNumber(number: string): string {
  return number.length <= 3 ? "***" : "*".repeat(number.length - 3) + number.slice(-3);
}

// ---------------------------------------------------------------------------
// 2. Configuration
// ---------------------------------------------------------------------------

export interface WhatsAppConfig {
  accessToken: string;
  phoneNumberId: string;
  apiVersion: string;
}

/** Reads the sending secrets. Throws a message that names the MISSING
 *  secret only, never any value. */
export function readWhatsAppConfig(
  getEnv: (name: string) => string | undefined = (name) => Deno.env.get(name),
): WhatsAppConfig {
  const accessToken = getEnv("WHATSAPP_ACCESS_TOKEN")?.trim();
  const phoneNumberId = getEnv("WHATSAPP_PHONE_NUMBER_ID")?.trim();
  const apiVersion = getEnv("WHATSAPP_API_VERSION")?.trim();
  const missing = [
    !accessToken && "WHATSAPP_ACCESS_TOKEN",
    !phoneNumberId && "WHATSAPP_PHONE_NUMBER_ID",
    !apiVersion && "WHATSAPP_API_VERSION",
  ].filter(Boolean);
  if (missing.length > 0) {
    throw new Error(`WhatsApp is not configured: missing secret(s) ${missing.join(", ")}`);
  }
  if (!/^v\d+\.\d+$/.test(apiVersion!)) {
    throw new Error("WHATSAPP_API_VERSION should look like v25.0");
  }
  if (!/^\d+$/.test(phoneNumberId!)) {
    throw new Error("WHATSAPP_PHONE_NUMBER_ID should contain digits only");
  }
  return { accessToken: accessToken!, phoneNumberId: phoneNumberId!, apiVersion: apiVersion! };
}

// ---------------------------------------------------------------------------
// 3. Errors
// ---------------------------------------------------------------------------

export interface WhatsAppError {
  /** Meta's numeric error code, or 0 for network/timeout problems. */
  code: number;
  /** Plain words, safe to show staff and store in notification_log. */
  message: string;
  /** true when trying again later may work (network, rate limit, Meta down). */
  retryable: boolean;
}

const META_ERRORS: Record<number, { message: string; retryable: boolean }> = {
  190: { message: "The WhatsApp access token is invalid or expired. Ask the admin to create a new one.", retryable: false },
  10: { message: "The WhatsApp app does not have permission to send. Check the system user's permissions.", retryable: false },
  200: { message: "The WhatsApp app does not have permission to send. Check the system user's permissions.", retryable: false },
  100: { message: "WhatsApp rejected the request (invalid parameter). Check the template and phone number settings.", retryable: false },
  4: { message: "Too many WhatsApp requests right now. Try again in a few minutes.", retryable: true },
  80007: { message: "Too many WhatsApp requests right now. Try again in a few minutes.", retryable: true },
  130429: { message: "Too many WhatsApp messages right now. Try again in a few minutes.", retryable: true },
  131056: { message: "Too many messages to this guest in a short time. Try again in a few minutes.", retryable: true },
  131048: { message: "WhatsApp limited sending because of spam reports. Try again later.", retryable: true },
  368: { message: "This WhatsApp account is temporarily blocked by Meta for policy reasons.", retryable: false },
  131031: { message: "This WhatsApp business account is locked. Check WhatsApp Manager.", retryable: false },
  131042: { message: "There is a payment problem on the WhatsApp business account. Check WhatsApp Manager billing.", retryable: false },
  131026: { message: "This phone number cannot receive WhatsApp messages (not on WhatsApp, or an old app version).", retryable: false },
  131030: { message: "While testing, WhatsApp can only send to numbers on the test recipient list. Add this number in API Setup.", retryable: false },
  131049: { message: "Meta chose not to deliver this message to keep the guest's experience healthy. Try again later.", retryable: true },
  131051: { message: "WhatsApp does not support this message type.", retryable: false },
  131052: { message: "WhatsApp could not download the invoice file.", retryable: true },
  131053: { message: "WhatsApp could not accept the invoice file.", retryable: true },
  132000: { message: "The template's values don't match the approved template. The template may have been changed in WhatsApp Manager.", retryable: false },
  132001: { message: "The WhatsApp template doesn't exist or isn't approved yet. Check WhatsApp Manager.", retryable: false },
  132005: { message: "The message is too long for the WhatsApp template.", retryable: false },
  132007: { message: "Meta rejected the template text for policy reasons. Check WhatsApp Manager.", retryable: false },
  132012: { message: "A template value is in the wrong format.", retryable: false },
  132015: { message: "The WhatsApp template is paused by Meta because of low quality. Check WhatsApp Manager.", retryable: false },
  132016: { message: "The WhatsApp template is disabled by Meta. Check WhatsApp Manager.", retryable: false },
  133010: { message: "The sending phone number isn't registered with the WhatsApp Cloud API.", retryable: false },
  1: { message: "WhatsApp had a temporary problem. Try again in a few minutes.", retryable: true },
  2: { message: "WhatsApp is temporarily unavailable. Try again in a few minutes.", retryable: true },
  131000: { message: "WhatsApp had a temporary problem. Try again in a few minutes.", retryable: true },
  131016: { message: "WhatsApp is temporarily unavailable. Try again in a few minutes.", retryable: true },
};

/** Turns Meta's error JSON (or a network failure) into a WhatsAppError.
 *  Meta's own text is NOT copied through, because it can echo request
 *  details; only the numeric code is kept for unknown errors. */
export function describeMetaError(body: unknown, httpStatus?: number): WhatsAppError {
  const err = (body as { error?: { code?: unknown } } | null)?.error;
  const code = typeof err?.code === "number" ? err.code : Number(err?.code);
  if (Number.isFinite(code) && META_ERRORS[code]) {
    return { code, ...META_ERRORS[code] };
  }
  if (Number.isFinite(code) && code > 0) {
    return {
      code,
      message: `WhatsApp refused the message (Meta error ${code}).`,
      retryable: httpStatus !== undefined && httpStatus >= 500,
    };
  }
  if (httpStatus !== undefined && httpStatus >= 500) {
    return { code: 0, message: `WhatsApp is temporarily unavailable (HTTP ${httpStatus}). Try again in a few minutes.`, retryable: true };
  }
  return { code: 0, message: `WhatsApp returned an unexpected answer${httpStatus ? ` (HTTP ${httpStatus})` : ""}.`, retryable: false };
}

// ---------------------------------------------------------------------------
// 4. Templates (names must match the templates approved in WhatsApp Manager)
// ---------------------------------------------------------------------------

export const TEMPLATE_LANGUAGE = "en";

export const BOOKING_CONFIRMATION_TEMPLATE = "booking_confirmation";
export const BOOKING_CONFIRMATION_PARAMS = [
  "guest_name", "booking_id", "full_name", "room_number",
  "check_in_date", "check_out_date", "total_nights",
  "total_amount", "advance_paid", "total_paid", "due_balance",
] as const;

export const PAYMENT_UPDATE_TEMPLATE = "payment_update";
export const PAYMENT_UPDATE_PARAMS = [
  "guest_name", "booking_id", "payment_amount", "payment_date",
  "total_amount", "total_paid", "due_balance", "payment_status",
] as const;

export type BookingConfirmationValues = Record<(typeof BOOKING_CONFIRMATION_PARAMS)[number], string>;
export type PaymentUpdateValues = Record<(typeof PAYMENT_UPDATE_PARAMS)[number], string>;

/** WhatsApp template values may not contain new lines or tabs, or more than
 *  4 spaces in a row, and must not be empty. */
export function cleanTemplateValue(value: string): string {
  const cleaned = String(value ?? "")
    .replace(/[\r\n\t]+/g, " ")
    .replace(/ {2,}/g, " ")
    .trim()
    .slice(0, 200);
  return cleaned || "-";
}

/** Builds the "body" component with named parameters, in the template's
 *  order, and refuses if any expected value is missing. */
export function buildBodyParameters(
  names: readonly string[],
  values: Record<string, string>,
): { type: "text"; parameter_name: string; text: string }[] {
  const missing = names.filter((n) => values[n] === undefined || values[n] === null);
  if (missing.length > 0) throw new Error(`Missing template value(s): ${missing.join(", ")}`);
  return names.map((name) => ({ type: "text", parameter_name: name, text: cleanTemplateValue(values[name]) }));
}

// ---------------------------------------------------------------------------
// 5. The client
// ---------------------------------------------------------------------------

export type SendResult =
  | { ok: true; messageId: string }
  | { ok: false; error: WhatsAppError };

export type UploadResult =
  | { ok: true; mediaId: string }
  | { ok: false; error: WhatsAppError };

export const REQUEST_TIMEOUT_MS = 15_000;
/** Fetching a recording can take longer than a normal request. */
const DOWNLOAD_TIMEOUT_MS = 30_000;
/** How long to wait before trying a refused message once more. */
export const RETRY_AFTER_MS = 1_000;
/** Short problems on WhatsApp's side, where trying again soon can help. */
const RETRY_CODES = new Set([1, 2, 130429, 131000, 131016]);

/** The only parts of Meta's success answers we read. */
interface MetaBody {
  id?: unknown;
  messages?: { id?: unknown }[];
  url?: unknown;
  mime_type?: unknown;
  file_size?: unknown;
}

export type MediaResult =
  | { ok: true; bytes: Uint8Array; type: string }
  | { ok: false; error: WhatsAppError };

type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

/** Is this address one of Meta's own file servers? */
export function isMetaFileUrl(url: string): boolean {
  try {
    const u = new URL(url);
    return u.protocol === "https:" && /(^|\.)(fbsbx\.com|facebook\.com|fbcdn\.net|whatsapp\.net)$/.test(u.hostname);
  } catch {
    return false;
  }
}

export function createWhatsAppClient(config: WhatsAppConfig, fetchImpl: FetchLike = fetch, retryAfterMs = RETRY_AFTER_MS) {
  const root = `https://graph.facebook.com/${config.apiVersion}`;
  const base = `${root}/${config.phoneNumberId}`;
  const auth = { Authorization: `Bearer ${config.accessToken}` };

  async function call(path: string, init: RequestInit, from = base): Promise<{ ok: true; body: MetaBody } | { ok: false; error: WhatsAppError }> {
    let res: Response;
    try {
      res = await fetchImpl(`${from}${path}`, { ...init, signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
    } catch (e) {
      const timedOut = e instanceof DOMException && (e.name === "TimeoutError" || e.name === "AbortError");
      return {
        ok: false,
        error: {
          code: 0,
          message: timedOut
            ? "WhatsApp did not answer in time. Try again in a few minutes."
            : "Could not reach WhatsApp (network problem). Try again in a few minutes.",
          retryable: true,
        },
      };
    }
    let body: unknown = null;
    try {
      body = await res.json();
    } catch {
      body = null;
    }
    if (!res.ok) return { ok: false, error: describeMetaError(body, res.status) };
    return { ok: true, body: (body ?? {}) as MetaBody };
  }

  return {
    /** Uploads a PDF straight to Meta and returns its media id. No public
     *  link is ever created. Meta keeps uploaded media for 30 days. */
    async uploadPdf(bytes: Uint8Array, filename: string): Promise<UploadResult> {
      return await uploadMedia(bytes, "application/pdf", filename);
    },

    /** Uploads a recording, to send it with sendAudio. */
    async uploadAudio(bytes: Uint8Array, type: string, filename: string): Promise<UploadResult> {
      return await uploadMedia(bytes, type, filename);
    },

    /** Sends an uploaded recording: as a real voice note (Ogg Opus only), or
     *  as an ordinary audio file. */
    async sendAudio(to: string, mediaId: string, voiceNote: boolean): Promise<SendResult> {
      return await sendFreeForm(to, { type: "audio", audio: { id: mediaId, ...(voiceNote ? { voice: true } : {}) } });
    },

    /** Sends an approved template with a PDF document in its header. */
    async sendTemplate(opts: {
      to: string;
      template: string;
      parameterNames: readonly string[];
      values: Record<string, string>;
      documentMediaId: string;
      documentFilename: string;
      language?: string;
    }): Promise<SendResult> {
      const payload = {
        messaging_product: "whatsapp",
        recipient_type: "individual",
        to: opts.to,
        type: "template",
        template: {
          name: opts.template,
          language: { code: opts.language ?? TEMPLATE_LANGUAGE },
          components: [
            {
              type: "header",
              parameters: [
                { type: "document", document: { id: opts.documentMediaId, filename: opts.documentFilename } },
              ],
            },
            { type: "body", parameters: buildBodyParameters(opts.parameterNames, opts.values) },
          ],
        },
      };
      const r = await call("/messages", {
        method: "POST",
        headers: { ...auth, "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (!r.ok) return r;
      const id = r.body.messages?.[0]?.id;
      if (typeof id !== "string" || !id) {
        return { ok: false, error: { code: 0, message: "WhatsApp accepted the request but returned no message id.", retryable: false } };
      }
      return { ok: true, messageId: id };
    },

    /** Sends a plain text reply (AI assistant, Step 16). Only works inside the
     *  24 hours after the guest's last message; no template needed. */
    async sendText(to: string, body: string): Promise<SendResult> {
      return await sendFreeForm(to, { type: "text", text: { preview_url: true, body } });
    },

    /** Sends a video from a public link (MP4). Meta downloads it. */
    async sendVideoLink(to: string, link: string, caption: string): Promise<SendResult> {
      return await sendFreeForm(to, { type: "video", video: { link, caption } });
    },

    /** Sends a PDF from a link. Meta downloads it, so a short-lived link works. */
    async sendDocumentLink(to: string, link: string, filename: string, caption: string): Promise<SendResult> {
      return await sendFreeForm(to, { type: "document", document: { link, filename, caption } });
    },

    /** Fetches a file a guest sent: first its address (valid for 5 minutes),
     *  then the file itself.
     *  https://developers.facebook.com/documentation/business-messaging/whatsapp/business-phone-numbers/media */
    async downloadMedia(mediaId: string, maxBytes: number): Promise<MediaResult> {
      const fail = (message: string, retryable: boolean): MediaResult => ({ ok: false, error: { code: 0, message, retryable } });
      if (!/^[A-Za-z0-9_-]{1,200}$/.test(mediaId)) return fail("WhatsApp sent a wrong file id.", false);
      const r = await call(`/${mediaId}?phone_number_id=${config.phoneNumberId}`, { headers: auth }, root);
      if (!r.ok) return r;
      const { url, mime_type: type, file_size: size } = r.body;
      // Our access token goes with the request, so only ever to Meta.
      if (typeof url !== "string" || typeof type !== "string" || !isMetaFileUrl(url)) {
        return fail("WhatsApp returned no usable address for the file.", false);
      }
      if (Number(size) > maxBytes) return fail("The file is too big.", false);
      try {
        const res = await fetchImpl(url, { headers: auth, signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS) });
        if (!res.ok) {
          await res.body?.cancel();
          return fail(`WhatsApp did not give the file (HTTP ${res.status}).`, true);
        }
        const bytes = new Uint8Array(await res.arrayBuffer());
        if (bytes.length === 0) return fail("The file is empty.", true);
        if (bytes.length > maxBytes) return fail("The file is too big.", false);
        return { ok: true, bytes, type };
      } catch {
        return fail("Could not fetch the file from WhatsApp.", true);
      }
    },

    /** Marks a guest's message as read (blue ticks) and shows "typing…" until
     *  we reply, for 25 seconds at most. Use it only when a reply is coming.
     *  https://developers.facebook.com/documentation/business-messaging/whatsapp/typing-indicators/ */
    async showTyping(messageId: string): Promise<{ ok: true } | { ok: false; error: WhatsAppError }> {
      const r = await call("/messages", {
        method: "POST",
        headers: { ...auth, "Content-Type": "application/json" },
        body: JSON.stringify({
          messaging_product: "whatsapp",
          status: "read",
          message_id: messageId,
          typing_indicator: { type: "text" },
        }),
      });
      return r.ok ? { ok: true } : r;
    },
  };

  async function uploadMedia(bytes: Uint8Array, type: string, filename: string): Promise<UploadResult> {
    const form = new FormData();
    form.append("messaging_product", "whatsapp");
    form.append("type", type);
    // Copy into a plain ArrayBuffer (keeps TypeScript happy on every Deno version).
    const buffer = bytes.slice().buffer as ArrayBuffer;
    form.append("file", new Blob([buffer], { type }), filename);
    const r = await call("/media", { method: "POST", headers: auth, body: form });
    if (!r.ok) return r;
    const id = r.body.id;
    if (typeof id !== "string" || !id) {
      return { ok: false, error: { code: 0, message: "WhatsApp did not return an id for the file.", retryable: true } };
    }
    return { ok: true, mediaId: id };
  }

  async function sendFreeForm(to: string, message: Record<string, unknown>): Promise<SendResult> {
    const send = () =>
      call("/messages", {
        method: "POST",
        headers: { ...auth, "Content-Type": "application/json" },
        body: JSON.stringify({ messaging_product: "whatsapp", recipient_type: "individual", to, ...message }),
      });
    let r = await send();
    // Only when WhatsApp clearly refused it. After a timeout or a lost
    // connection it may have been sent, and the guest would get it twice.
    if (!r.ok && RETRY_CODES.has(r.error.code)) {
      await new Promise((done) => setTimeout(done, retryAfterMs));
      r = await send();
    }
    if (!r.ok) return r;
    const id = r.body.messages?.[0]?.id;
    if (typeof id !== "string" || !id) {
      return { ok: false, error: { code: 0, message: "WhatsApp accepted the request but returned no message id.", retryable: false } };
    }
    return { ok: true, messageId: id };
  }
}

// ---------------------------------------------------------------------------
// 6. Webhook signature
// ---------------------------------------------------------------------------

/** Meta signs every webhook with HMAC-SHA256 of the RAW request body, using
 *  the App Secret, sent as the header  X-Hub-Signature-256: sha256=<hex>.
 *  Returns true only if the signature matches. Compares in constant time. */
export async function verifyMetaSignature(
  rawBody: string | Uint8Array,
  signatureHeader: string | null | undefined,
  appSecret: string,
): Promise<boolean> {
  if (!signatureHeader || !appSecret) return false;
  const match = /^sha256=([0-9a-f]{64})$/i.exec(signatureHeader.trim());
  if (!match) return false;

  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey("raw", enc.encode(appSecret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const data = (typeof rawBody === "string" ? enc.encode(rawBody) : rawBody.slice()).buffer as ArrayBuffer;
  const expected = new Uint8Array(await crypto.subtle.sign("HMAC", key, data));
  const given = hexToBytes(match[1].toLowerCase());

  let diff = 0;
  for (let i = 0; i < expected.length; i++) diff |= expected[i] ^ given[i];
  return diff === 0;
}

function hexToBytes(hex: string): Uint8Array {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return out;
}
