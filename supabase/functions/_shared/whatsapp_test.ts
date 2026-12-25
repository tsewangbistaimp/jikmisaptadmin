// Tests for the WhatsApp helpers. They use a FAKE Meta (a stand-in fetch),
// so no real message is ever sent and nothing is charged.
// Run with:  npx deno test supabase/functions/_shared/whatsapp_test.ts
import { assert, assertEquals, assertFalse, assertThrows } from "jsr:@std/assert@1";
import {
  BOOKING_CONFIRMATION_PARAMS,
  BOOKING_CONFIRMATION_TEMPLATE,
  buildBodyParameters,
  cleanTemplateValue,
  createWhatsAppClient,
  describeMetaError,
  maskNumber,
  normalizeWhatsAppNumber,
  readWhatsAppConfig,
  verifyMetaSignature,
  type WhatsAppConfig,
} from "./whatsapp.ts";

const CONFIG: WhatsAppConfig = { accessToken: "TEST-TOKEN-123", phoneNumberId: "1575027919017103", apiVersion: "v25.0" };

// ---- Phone numbers ---------------------------------------------------------

Deno.test("Nepali 10-digit mobiles get +977 added", () => {
  assertEquals(normalizeWhatsAppNumber("9812345678"), { ok: true, number: "9779812345678" });
  assertEquals(normalizeWhatsAppNumber(" 981-234-5678 "), { ok: true, number: "9779812345678" });
  assertEquals(normalizeWhatsAppNumber("(970) 853 8395"), { ok: true, number: "9779708538395" });
});

Deno.test("numbers that already have a country code are kept", () => {
  assertEquals(normalizeWhatsAppNumber("+977 9812345678"), { ok: true, number: "9779812345678" });
  assertEquals(normalizeWhatsAppNumber("+91 98765 43210"), { ok: true, number: "919876543210" });
  assertEquals(normalizeWhatsAppNumber("0044 7700 900123"), { ok: true, number: "447700900123" });
  assertEquals(normalizeWhatsAppNumber("+1 (555) 664-4805"), { ok: true, number: "15556644805" });
  // Reception typed the country code but left out the "+".
  assertEquals(normalizeWhatsAppNumber("919876543210"), { ok: true, number: "919876543210" });
  assertEquals(normalizeWhatsAppNumber("9779812345678"), { ok: true, number: "9779812345678" });
});

Deno.test("invalid numbers are refused with a reason", () => {
  for (const bad of [null, undefined, "", "   ", "abc", "98123", "01-4123456", "0981234567", "+977 01 4123456", "+977 98123", "98+12345678", "+1234567890123456"]) {
    const r = normalizeWhatsAppNumber(bad);
    assertFalse(r.ok, `should refuse ${bad}`);
    if (!r.ok) assert(r.error.length > 10);
  }
});

Deno.test("numbers are masked in logs", () => {
  assertEquals(maskNumber("9779812345678"), "**********678");
  assertEquals(maskNumber("12"), "***");
});

// ---- Configuration ---------------------------------------------------------

Deno.test("config is read from the secrets", () => {
  const env: Record<string, string> = {
    WHATSAPP_ACCESS_TOKEN: "abc", WHATSAPP_PHONE_NUMBER_ID: "123", WHATSAPP_API_VERSION: "v25.0",
  };
  assertEquals(readWhatsAppConfig((n) => env[n]), { accessToken: "abc", phoneNumberId: "123", apiVersion: "v25.0" });
});

Deno.test("a missing secret is named, but no value is ever shown", () => {
  const env: Record<string, string> = { WHATSAPP_ACCESS_TOKEN: "SECRET-VALUE", WHATSAPP_API_VERSION: "v25.0" };
  const err = assertThrows(() => readWhatsAppConfig((n) => env[n]));
  assert(String(err).includes("WHATSAPP_PHONE_NUMBER_ID"));
  assertFalse(String(err).includes("SECRET-VALUE"));
  assertThrows(() => readWhatsAppConfig((n) => ({ ...env, WHATSAPP_PHONE_NUMBER_ID: "1", WHATSAPP_API_VERSION: "25" })[n]));
});

// ---- Errors ----------------------------------------------------------------

Deno.test("known Meta errors become plain words", () => {
  assertEquals(describeMetaError({ error: { code: 132001, message: "Template name does not exist" } }, 404).retryable, false);
  assert(describeMetaError({ error: { code: 132001 } }).message.includes("isn't approved"));
  assert(describeMetaError({ error: { code: 190 } }).message.includes("token"));
  assert(describeMetaError({ error: { code: 131030 } }).message.includes("test recipient"));
  assertEquals(describeMetaError({ error: { code: 130429 } }).retryable, true);
});

Deno.test("unknown errors keep only the code, never Meta's text", () => {
  const e = describeMetaError({ error: { code: 999999, message: "details about +9779812345678" } }, 400);
  assertEquals(e.code, 999999);
  assertFalse(e.message.includes("9812345678"));
  assertEquals(describeMetaError(null, 503).retryable, true);
  assertEquals(describeMetaError("not json", 400).retryable, false);
});

// ---- Template values -------------------------------------------------------

Deno.test("template values are cleaned for WhatsApp's rules", () => {
  assertEquals(cleanTemplateValue("Pema\nSherpa"), "Pema Sherpa");
  assertEquals(cleanTemplateValue("a\t\tb      c"), "a b c");
  assertEquals(cleanTemplateValue("   "), "-");
  assertEquals(cleanTemplateValue("x".repeat(500)).length, 200);
});

Deno.test("body parameters are built in order and missing values are refused", () => {
  const values = Object.fromEntries(BOOKING_CONFIRMATION_PARAMS.map((n) => [n, `v-${n}`]));
  const params = buildBodyParameters(BOOKING_CONFIRMATION_PARAMS, values);
  assertEquals(params.length, 11);
  assertEquals(params[0], { type: "text", parameter_name: "guest_name", text: "v-guest_name" });
  const { due_balance: _omit, ...partial } = values;
  assertThrows(() => buildBodyParameters(BOOKING_CONFIRMATION_PARAMS, partial), Error, "due_balance");
});

// ---- Client with a fake Meta ----------------------------------------------

interface Captured { url: string; init?: RequestInit }

function fakeFetch(responses: (Response | Error)[]) {
  const calls: Captured[] = [];
  const impl = (url: string, init?: RequestInit) => {
    calls.push({ url, init });
    const next = responses.shift();
    if (!next) throw new Error("no fake response left");
    return next instanceof Error ? Promise.reject(next) : Promise.resolve(next);
  };
  return { impl, calls };
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

Deno.test("uploadPdf sends the file to Meta's media endpoint", async () => {
  const fake = fakeFetch([json({ id: "MEDIA-1" })]);
  const client = createWhatsAppClient(CONFIG, fake.impl);
  const r = await client.uploadPdf(new Uint8Array([37, 80, 68, 70]), "Invoice-JK-00012.pdf");
  assertEquals(r, { ok: true, mediaId: "MEDIA-1" });
  assertEquals(fake.calls[0].url, "https://graph.facebook.com/v25.0/1575027919017103/media");
  const headers = (fake.calls[0].init?.headers ?? {}) as Record<string, string>;
  assertEquals(headers.Authorization, "Bearer TEST-TOKEN-123");
  const form = fake.calls[0].init?.body as FormData;
  assertEquals(form.get("messaging_product"), "whatsapp");
  assertEquals(form.get("type"), "application/pdf");
  assertEquals((form.get("file") as File).name, "Invoice-JK-00012.pdf");
});

Deno.test("sendTemplate sends the approved template with the PDF and named values", async () => {
  const fake = fakeFetch([json({ messages: [{ id: "wamid.ABC" }] })]);
  const client = createWhatsAppClient(CONFIG, fake.impl);
  const values = Object.fromEntries(BOOKING_CONFIRMATION_PARAMS.map((n) => [n, `v-${n}`]));
  const r = await client.sendTemplate({
    to: "9779812345678",
    template: BOOKING_CONFIRMATION_TEMPLATE,
    parameterNames: BOOKING_CONFIRMATION_PARAMS,
    values,
    documentMediaId: "MEDIA-1",
    documentFilename: "Invoice-JK-00012.pdf",
  });
  assertEquals(r, { ok: true, messageId: "wamid.ABC" });
  assertEquals(fake.calls[0].url, "https://graph.facebook.com/v25.0/1575027919017103/messages");
  const sent = JSON.parse(fake.calls[0].init?.body as string);
  assertEquals(sent.to, "9779812345678");
  assertEquals(sent.type, "template");
  assertEquals(sent.template.name, "booking_confirmation");
  assertEquals(sent.template.language, { code: "en" });
  assertEquals(sent.template.components[0], {
    type: "header",
    parameters: [{ type: "document", document: { id: "MEDIA-1", filename: "Invoice-JK-00012.pdf" } }],
  });
  assertEquals(sent.template.components[1].parameters.length, 11);
});

Deno.test("a Meta error is returned as a friendly, safe error", async () => {
  const fake = fakeFetch([json({ error: { code: 131026, message: "Message undeliverable" } }, 400)]);
  const client = createWhatsAppClient(CONFIG, fake.impl);
  const r = await client.uploadPdf(new Uint8Array([1]), "x.pdf");
  assertFalse(r.ok);
  if (!r.ok) {
    assertEquals(r.error.code, 131026);
    assertFalse(r.error.message.includes("TEST-TOKEN-123"));
  }
});

Deno.test("network failure and timeout are retryable errors", async () => {
  const fake = fakeFetch([new TypeError("connection refused"), new DOMException("timed out", "TimeoutError")]);
  const client = createWhatsAppClient(CONFIG, fake.impl);
  const a = await client.uploadPdf(new Uint8Array([1]), "x.pdf");
  const b = await client.uploadPdf(new Uint8Array([1]), "x.pdf");
  assert(!a.ok && a.error.retryable && a.error.message.includes("network"));
  assert(!b.ok && b.error.retryable && b.error.message.includes("in time"));
});

Deno.test("Meta answering 200 without an id is treated as a failure", async () => {
  const fake = fakeFetch([json({}), json({ messages: [] })]);
  const client = createWhatsAppClient(CONFIG, fake.impl);
  assertFalse((await client.uploadPdf(new Uint8Array([1]), "x.pdf")).ok);
  const values = Object.fromEntries(BOOKING_CONFIRMATION_PARAMS.map((n) => [n, "x"]));
  const r = await client.sendTemplate({
    to: "1", template: "t", parameterNames: BOOKING_CONFIRMATION_PARAMS, values, documentMediaId: "m", documentFilename: "f.pdf",
  });
  assertFalse(r.ok);
});

// ---- Webhook signature -----------------------------------------------------

// Expected value made independently with OpenSSL:
//   echo -n '{"object":"whatsapp_business_account"}' | openssl dgst -sha256 -hmac 'test-app-secret'
const BODY = '{"object":"whatsapp_business_account"}';
const SECRET = "test-app-secret";
const EXPECTED_HEX = "b6978b21c4467654c466607663db9b43fae44b71083568df403e0a077089208e";

Deno.test("a correct Meta signature is accepted", async () => {
  assert(await verifyMetaSignature(BODY, `sha256=${EXPECTED_HEX}`, SECRET));
  assert(await verifyMetaSignature(new TextEncoder().encode(BODY), `sha256=${EXPECTED_HEX.toUpperCase()}`, SECRET));
});

Deno.test("wrong, missing or malformed signatures are refused", async () => {
  assertFalse(await verifyMetaSignature(BODY + " ", `sha256=${EXPECTED_HEX}`, SECRET));
  assertFalse(await verifyMetaSignature(BODY, `sha256=${EXPECTED_HEX}`, "other-secret"));
  assertFalse(await verifyMetaSignature(BODY, null, SECRET));
  assertFalse(await verifyMetaSignature(BODY, EXPECTED_HEX, SECRET));
  assertFalse(await verifyMetaSignature(BODY, "sha256=xyz", SECRET));
  assertFalse(await verifyMetaSignature(BODY, `sha256=${EXPECTED_HEX}`, ""));
});

// ---- Free-form replies (AI assistant, Step 16) -------------------------------------

Deno.test("sendText, sendVideoLink and sendDocumentLink send free-form messages", async () => {
  const fake = fakeFetch([
    json({ messages: [{ id: "wamid.T" }] }),
    json({ messages: [{ id: "wamid.V" }] }),
    json({ messages: [{ id: "wamid.D" }] }),
  ]);
  const client = createWhatsAppClient(CONFIG, fake.impl);
  assertEquals(await client.sendText("9779812345678", "Namaste"), { ok: true, messageId: "wamid.T" });
  assertEquals(await client.sendVideoLink("977", "https://x.co/v.mp4", "Room 101"), { ok: true, messageId: "wamid.V" });
  assertEquals(await client.sendDocumentLink("977", "https://x.co/a.pdf", "Rules.pdf", "Rules"), { ok: true, messageId: "wamid.D" });
  assertEquals(fake.calls[0].url, "https://graph.facebook.com/v25.0/1575027919017103/messages");
  assertEquals(JSON.parse(String(fake.calls[0].init?.body)), {
    messaging_product: "whatsapp",
    recipient_type: "individual",
    to: "9779812345678",
    type: "text",
    text: { preview_url: true, body: "Namaste" },
  });
  assertEquals(JSON.parse(String(fake.calls[1].init?.body)).video, { link: "https://x.co/v.mp4", caption: "Room 101" });
  assertEquals(JSON.parse(String(fake.calls[2].init?.body)).document, {
    link: "https://x.co/a.pdf",
    filename: "Rules.pdf",
    caption: "Rules",
  });
});

Deno.test("sendText passes on Meta's error in plain words", async () => {
  const fake = fakeFetch([json({ error: { code: 131047, message: "Re-engagement message" } }, 400)]);
  const client = createWhatsAppClient(CONFIG, fake.impl);
  const r = await client.sendText("977", "hi");
  assertEquals(r.ok, false);
});

Deno.test("showTyping marks the guest's message as read and shows typing", async () => {
  const fake = fakeFetch([json({ success: true }), json({ error: { code: 131009 } }, 400)]);
  const client = createWhatsAppClient(CONFIG, fake.impl);
  assertEquals(await client.showTyping("wamid.G"), { ok: true });
  assertEquals(JSON.parse(String(fake.calls[0].init?.body)), {
    messaging_product: "whatsapp",
    status: "read",
    message_id: "wamid.G",
    typing_indicator: { type: "text" },
  });
  assertEquals((await client.showTyping("wamid.G")).ok, false);
});

Deno.test("a refused message is tried once more, but only for a short problem at WhatsApp", async () => {
  const busy = () => json({ error: { code: 131016 } }, 500);
  const sent = () => json({ messages: [{ id: "wamid.2" }] });
  const attempt = async (answers: (Response | Error)[]) => {
    const fake = fakeFetch(answers);
    const r = await createWhatsAppClient(CONFIG, fake.impl, 0).sendText("977", "hi");
    return [r.ok, fake.calls.length];
  };
  assertEquals(await attempt([busy(), sent()]), [true, 2]);
  assertEquals(await attempt([busy(), busy(), sent()]), [false, 2]);
  assertEquals(await attempt([json({ error: { code: 131026 } }, 400), sent()]), [false, 1]);
  // It may have been sent, so trying again could send it twice.
  assertEquals(await attempt([new DOMException("timed out", "TimeoutError"), sent()]), [false, 1]);
  assertEquals(await attempt([new TypeError("connection reset"), sent()]), [false, 1]);
});

Deno.test("downloadMedia asks for the address, then fetches the file with our token", async () => {
  const url = "https://lookaside.fbsbx.com/whatsapp_business/attachments/?mid=1";
  const info = (over = {}) => json({ url, mime_type: "audio/ogg; codecs=opus", file_size: 3, ...over });
  const file = () => new Response(new Uint8Array([1, 2, 3]));
  const fake = fakeFetch([info(), file()]);
  const r = await createWhatsAppClient(CONFIG, fake.impl).downloadMedia("MEDIA-9", 10);
  assertEquals(r, { ok: true, bytes: new Uint8Array([1, 2, 3]), type: "audio/ogg; codecs=opus" });
  assertEquals(fake.calls[0].url, "https://graph.facebook.com/v25.0/MEDIA-9?phone_number_id=1575027919017103");
  assertEquals(fake.calls[1].url, url);
  assertEquals((fake.calls[1].init?.headers as Record<string, string>).Authorization, "Bearer TEST-TOKEN-123");

  const attempt = async (id: string, answers: (Response | Error)[], max = 10) => {
    const f = fakeFetch(answers);
    const r = await createWhatsAppClient(CONFIG, f.impl).downloadMedia(id, max);
    return [r.ok, !r.ok && r.error.retryable, f.calls.length];
  };
  // The token never goes to another server, or over plain http.
  for (const bad of ["https://evil.example/x", "http://lookaside.fbsbx.com/x", "https://fbsbx.com.evil.example/x", "https://evilfbsbx.com/x"]) {
    assertEquals(await attempt("M", [info({ url: bad }), file()]), [false, false, 1]);
  }
  assertEquals(await attempt("../me", [info(), file()]), [false, false, 0]);
  assertEquals(await attempt("M", [info({ file_size: 11 }), file()]), [false, false, 1]);
  assertEquals(await attempt("M", [info(), file()], 2), [false, false, 1]);
  assertEquals(await attempt("M", [info({ file_size: undefined }), file()], 2), [false, false, 2]);
  assertEquals(await attempt("M", [info(), new Response("", { status: 404 })]), [false, true, 2]);
  assertEquals(await attempt("M", [info(), new TypeError("reset")]), [false, true, 2]);
});

Deno.test("a recording is uploaded, then sent as a voice note or an audio file", async () => {
  const sent = () => json({ messages: [{ id: "wamid.A" }] });
  const fake = fakeFetch([json({ id: "MEDIA-2" }), sent(), sent()]);
  const client = createWhatsAppClient(CONFIG, fake.impl);
  assertEquals(await client.uploadAudio(new Uint8Array([1]), "audio/ogg", "v.ogg"), { ok: true, mediaId: "MEDIA-2" });
  assertEquals((fake.calls[0].init?.body as FormData).get("type"), "audio/ogg");
  assertEquals((await client.sendAudio("977", "MEDIA-2", true)).ok, true);
  assertEquals((await client.sendAudio("977", "MEDIA-2", false)).ok, true);
  const audio = (i: number) => JSON.parse(String(fake.calls[i].init?.body)).audio;
  assertEquals([audio(1), audio(2)], [{ id: "MEDIA-2", voice: true }, { id: "MEDIA-2" }]);
});
