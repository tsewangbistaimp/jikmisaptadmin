// Shared eSewa ePay v2 helpers, used by the eSewa Edge Functions.
//
// eSewa signs with HMAC-SHA256 and expects the result base64-encoded. The
// message is the signed fields as "name=value" pairs joined by commas, in the
// order listed in signed_field_names, for example:
//   total_amount=100,transaction_uuid=11-201-13,product_code=EPAYTEST
// Docs: https://developer.esewa.com.np/pages/Epay-V2

export const SIGNED_FIELD_NAMES = "total_amount,transaction_uuid,product_code";

/** HMAC-SHA256 of `message` with `secretKey`, base64-encoded. */
export async function esewaSignature(message: string, secretKey: string): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    enc.encode(secretKey),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", key, enc.encode(message)));
  let binary = "";
  for (const byte of sig) binary += String.fromCharCode(byte);
  return btoa(binary);
}

/** The amount as text for eSewa: "5000" for whole numbers, "5000.50" otherwise.
 *  Postgres returns numeric(12,2) as a string like "5000.00", so we work on
 *  the text and never turn money into a floating-point number. */
export function formatAmount(amount: string | number): string {
  const text = String(amount).trim();
  if (!/^\d+(\.\d{1,2})?$/.test(text)) throw new Error(`Invalid amount: ${text}`);
  const [whole, fraction = ""] = text.split(".");
  const cents = fraction.padEnd(2, "0");
  return cents === "00" ? whole : `${whole}.${cents}`;
}

export interface EsewaFormFields {
  amount: string;
  tax_amount: string;
  product_service_charge: string;
  product_delivery_charge: string;
  total_amount: string;
  transaction_uuid: string;
  product_code: string;
  success_url: string;
  failure_url: string;
  signed_field_names: string;
  signature: string;
}

/** Builds the signed form the browser posts to eSewa. No tax or extra charges,
 *  so amount and total_amount are the same. */
export async function buildEsewaForm(opts: {
  amount: string;
  transactionUuid: string;
  productCode: string;
  successUrl: string;
  failureUrl: string;
  secretKey: string;
}): Promise<EsewaFormFields> {
  const total = formatAmount(opts.amount);
  const message =
    `total_amount=${total},transaction_uuid=${opts.transactionUuid},product_code=${opts.productCode}`;
  return {
    amount: total,
    tax_amount: "0",
    product_service_charge: "0",
    product_delivery_charge: "0",
    total_amount: total,
    transaction_uuid: opts.transactionUuid,
    product_code: opts.productCode,
    success_url: opts.successUrl,
    failure_url: opts.failureUrl,
    signed_field_names: SIGNED_FIELD_NAMES,
    signature: await esewaSignature(message, opts.secretKey),
  };
}

// ---------------------------------------------------------------------------
// Step 3: reading eSewa's answers
// ---------------------------------------------------------------------------

/** Our esewa_payments.status values, from eSewa's status API words. */
const STATUS_MAP: Record<string, string> = {
  COMPLETE: "complete",
  PENDING: "pending",
  CANCELED: "canceled",
  CANCELLED: "canceled",
  NOT_FOUND: "not_found",
  AMBIGUOUS: "ambiguous",
  FULL_REFUND: "full_refund",
  PARTIAL_REFUND: "partial_refund",
};

/** Maps eSewa's status word to ours. Anything unknown is "ambiguous", which
 *  never records money. */
export function mapEsewaStatus(status: unknown): string {
  return STATUS_MAP[String(status ?? "").trim().toUpperCase()] ?? "ambiguous";
}

/** Decodes the base64 "data" eSewa adds to success_url. Returns null if it
 *  is not valid base64 JSON. This is only used to find the transaction_uuid:
 *  the payment itself is always confirmed with eSewa's status API. */
export function decodeEsewaData(data: string): Record<string, unknown> | null {
  try {
    const parsed = JSON.parse(atob(data.trim()));
    return parsed && typeof parsed === "object" ? parsed as Record<string, unknown> : null;
  } catch {
    return null;
  }
}

/** Checks the signature eSewa put in its redirect data, using the fields
 *  listed in its own signed_field_names. */
export async function verifyEsewaDataSignature(
  data: Record<string, unknown>,
  secretKey: string,
): Promise<boolean> {
  const names = String(data.signed_field_names ?? "").split(",").map((n) => n.trim()).filter(Boolean);
  if (names.length === 0 || typeof data.signature !== "string") return false;
  const message = names.map((n) => `${n}=${data[n] ?? ""}`).join(",");
  return (await esewaSignature(message, secretKey)) === data.signature;
}

// ---------------------------------------------------------------------------
// Step 4b: test-mode guard
// ---------------------------------------------------------------------------

/** eSewa's public test product code. While we use it, payments are fake. */
export const SANDBOX_PRODUCT_CODE = "EPAYTEST";

/** In test mode (product code EPAYTEST) only the emails listed in the
 *  ESEWA_TEST_EMAILS secret may start a payment, so real guests can never
 *  "pay" with eSewa's public test login and get a booking confirmed for free.
 *  If the list is empty or missing, nobody may (safe default).
 *  With a real merchant product code, everyone may. */
export function mayStartPayment(productCode: string, email: string | null | undefined, testEmails: string | undefined): boolean {
  if (productCode.trim().toUpperCase() !== SANDBOX_PRODUCT_CODE) return true;
  const allowed = (testEmails ?? "")
    .split(",")
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
  const mine = (email ?? "").trim().toLowerCase();
  return mine !== "" && allowed.includes(mine);
}
