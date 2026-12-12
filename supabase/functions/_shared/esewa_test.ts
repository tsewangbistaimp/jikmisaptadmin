// Tests for the eSewa signing helpers.
// Run with:  npx deno test supabase/functions/_shared/esewa_test.ts
import { assertEquals, assertThrows } from "jsr:@std/assert@1";
import {
  buildEsewaForm,
  decodeEsewaData,
  esewaSignature,
  formatAmount,
  mapEsewaStatus,
  mayStartPayment,
  verifyEsewaDataSignature,
} from "./esewa.ts";

// eSewa's public test (UAT) key from the official docs
// (https://developer.esewa.com.np/pages/Epay-V2). Not a real secret.
const TEST_KEY = "8gBm/:&EnhH.1/q(";

// Expected value made independently with OpenSSL:
//   echo -n 'total_amount=100,transaction_uuid=11-201-13,product_code=EPAYTEST' \
//     | openssl dgst -sha256 -hmac '8gBm/:&EnhH.1/q(' -binary | base64
// (The sample signature printed on eSewa's docs page can't be reproduced from
// the message and key shown there, so we check against standard HMAC-SHA256.)
const EXPECTED = "+jWFkfo8GeBSZ0iFw2O2QQ/hwHAjSPo7Tlbf/HWw50A=";

Deno.test("signature is standard HMAC-SHA256, base64-encoded", async () => {
  const sig = await esewaSignature(
    "total_amount=100,transaction_uuid=11-201-13,product_code=EPAYTEST",
    TEST_KEY,
  );
  assertEquals(sig, EXPECTED);
});

Deno.test("amounts are formatted without floating point", () => {
  assertEquals(formatAmount("5000.00"), "5000");
  assertEquals(formatAmount("5000"), "5000");
  assertEquals(formatAmount("5000.5"), "5000.50");
  assertEquals(formatAmount("1234.56"), "1234.56");
  assertThrows(() => formatAmount("-5"));
  assertThrows(() => formatAmount("12.345"));
  assertThrows(() => formatAmount("abc"));
});

Deno.test("form signs total_amount, transaction_uuid and product_code", async () => {
  const form = await buildEsewaForm({
    amount: "100.00",
    transactionUuid: "11-201-13",
    productCode: "EPAYTEST",
    successUrl: "https://example.com/payment/esewa/success",
    failureUrl: "https://example.com/payment/esewa/failure",
    secretKey: TEST_KEY,
  });
  assertEquals(form.total_amount, "100");
  assertEquals(form.amount, "100");
  assertEquals(form.tax_amount, "0");
  assertEquals(form.signed_field_names, "total_amount,transaction_uuid,product_code");
  assertEquals(form.signature, EXPECTED);
});

Deno.test("eSewa status words map to our statuses", () => {
  assertEquals(mapEsewaStatus("COMPLETE"), "complete");
  assertEquals(mapEsewaStatus("CANCELED"), "canceled");
  assertEquals(mapEsewaStatus("NOT_FOUND"), "not_found");
  assertEquals(mapEsewaStatus("FULL_REFUND"), "full_refund");
  assertEquals(mapEsewaStatus("something new"), "ambiguous");
  assertEquals(mapEsewaStatus(undefined), "ambiguous");
});

Deno.test("redirect data is decoded and its signature checked", async () => {
  const fields: Record<string, string> = {
    transaction_code: "000AWEO",
    status: "COMPLETE",
    total_amount: "1000.0",
    transaction_uuid: "250610-162413",
    product_code: "EPAYTEST",
    signed_field_names: "transaction_code,status,total_amount,transaction_uuid,product_code,signed_field_names",
  };
  const message = fields.signed_field_names.split(",").map((n) => `${n}=${fields[n]}`).join(",");
  const signed = { ...fields, signature: await esewaSignature(message, TEST_KEY) };
  const data = btoa(JSON.stringify(signed));

  const decoded = decodeEsewaData(data);
  assertEquals(decoded?.transaction_uuid, "250610-162413");
  assertEquals(await verifyEsewaDataSignature(decoded!, TEST_KEY), true);

  // Changing any signed value (here the amount) breaks the signature.
  assertEquals(await verifyEsewaDataSignature({ ...decoded!, total_amount: "1.0" }, TEST_KEY), false);
  assertEquals(decodeEsewaData("not base64 json"), null);
});

Deno.test("test mode: only listed emails may start a payment", () => {
  const list = " Owner@Example.com , tester@example.com ";
  assertEquals(mayStartPayment("EPAYTEST", "owner@example.com", list), true);
  assertEquals(mayStartPayment("EPAYTEST", "TESTER@example.com", list), true);
  assertEquals(mayStartPayment("EPAYTEST", "guest@example.com", list), false);
  assertEquals(mayStartPayment("EPAYTEST", null, list), false);
  // No list set: nobody may pay in test mode.
  assertEquals(mayStartPayment("EPAYTEST", "owner@example.com", undefined), false);
  assertEquals(mayStartPayment("EPAYTEST", "owner@example.com", ""), false);
  // Real merchant code: everyone may.
  assertEquals(mayStartPayment("JIKMIS_LIVE", "guest@example.com", undefined), true);
});
