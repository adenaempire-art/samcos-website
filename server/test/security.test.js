const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const { readConfig } = require("../config");
const { randomToken, tokenHash, encryptSecret, decryptSecret, safeEqual, toNairaDecimal } = require("../security");

test("production configuration rejects insecure cookies and missing encryption key", () => {
  assert.throws(() => readConfig({ NODE_ENV: "production" }), /APP_ENCRYPTION_KEY/);
  assert.throws(() => readConfig({
    NODE_ENV: "production",
    APP_ENCRYPTION_KEY: crypto.randomBytes(32).toString("base64"),
    APP_ORIGIN: "https://example.test"
  }), /SESSION_COOKIE_SECURE/);
});

test("session token helpers hash high-entropy values and compare in constant time", () => {
  const token = randomToken();
  assert.ok(token.length >= 40);
  assert.notEqual(tokenHash(token), token);
  assert.equal(safeEqual("same", "same"), true);
  assert.equal(safeEqual("same", "other"), false);
});

test("MFA secrets are encrypted and authenticated", () => {
  const key = crypto.randomBytes(32);
  const ciphertext = encryptSecret("JBSWY3DPEHPK3PXP", key);
  assert.notEqual(ciphertext, "JBSWY3DPEHPK3PXP");
  assert.equal(decryptSecret(ciphertext, key), "JBSWY3DPEHPK3PXP");
  assert.throws(() => decryptSecret(ciphertext, crypto.randomBytes(32)));
});

test("money parsing accepts only positive whole NGN and avoids floats", () => {
  assert.equal(toNairaDecimal("1500"), "1500.00");
  for (const value of ["0", "-1", "1.25", "1e9", "99999999999999999"]) {
    assert.throws(() => toNairaDecimal(value));
  }
});
