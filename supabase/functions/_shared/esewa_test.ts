// Tests for the eSewa signing helpers.
// Run with:  npx deno test supabase/functions/_shared/esewa_test.ts
import { assertEquals, assertThrows } from "jsr:@std/assert@1";
import { buildEsewaForm, esewaSignature, formatAmount } from "./esewa.ts";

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
