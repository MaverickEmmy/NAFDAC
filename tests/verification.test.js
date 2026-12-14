import test from "node:test";
import assert from "node:assert/strict";
import {
  getScanStatistics,
  isValidVerificationCode,
  normalizeVerificationCode,
  requestProductVerification
} from "../src/verification.js";

test("normalizes typed and QR-prefixed verification codes", () => {
  assert.equal(normalizeVerificationCode("  verify:vs-ab-123456 "), "VS-AB-123456");
  assert.equal(normalizeVerificationCode("ab1234"), "AB1234");
  assert.equal(normalizeVerificationCode("https://example.test/verify?code=VS-AB-123456"), "VS-AB-123456");
  assert.equal(normalizeVerificationCode("https://example.test/verify?invalid=true"), "");
});

test("accepts only bounded alphanumeric codes with hyphens", () => {
  assert.equal(isValidVerificationCode("VS-AB-123456"), true);
  assert.equal(isValidVerificationCode("VS AB 123456"), false);
  assert.equal(isValidVerificationCode("short"), false);
  assert.equal(isValidVerificationCode("A".repeat(81)), false);
});

test("counts each backend status independently from browser history", () => {
  assert.deepEqual(getScanStatistics([
    { status: "AUTHENTIC" },
    { status: "SUSPICIOUS" },
    { status: "UNRECOGNISED" },
    { status: "AUTHENTIC" }
  ]), { total: 4, authentic: 2, suspicious: 1, unrecognised: 1 });
});

test("sends a valid code to the backend function and rejects malformed responses", async () => {
  let request;
  const client = {
    functions: {
      invoke: async (name, options) => {
        request = { name, options };
        return {
          data: { status: "UNRECOGNISED", product: null, verified_at: "2026-12-14T10:00:00Z" },
          error: null
        };
      }
    }
  };
  const result = await requestProductVerification(client, "VS-AB-123456");
  assert.equal(request.name, "verify-product");
  assert.deepEqual(request.options.body, { code: "VS-AB-123456" });
  assert.equal(result.status, "UNRECOGNISED");
  await assert.rejects(() => requestProductVerification(client, "bad code"), /valid verification code/);

  client.functions.invoke = async () => ({ data: { status: "AUTHENTIC" }, error: null });
  await assert.rejects(() => requestProductVerification(client, "VS-AB-123456"), /invalid response/);
});
