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

test("contact verification configuration is disabled by default and fails closed when enabled incompletely", () => {
  const base = {
    APP_ENCRYPTION_KEY: crypto.randomBytes(32).toString("base64"),
    CONTACT_VERIFICATION_ENABLED: "false"
  };
  assert.equal(readConfig(base).recoveryContacts, null);
  assert.throws(() => readConfig({
    ...base,
    CONTACT_VERIFICATION_ENABLED: "true"
  }), /CONTACT_PHONE_CODE_DIGITS/);
});

test("contact verification configuration requires explicit limits and a dedicated 32-byte HMAC key", () => {
  const env = {
    APP_ENCRYPTION_KEY: crypto.randomBytes(32).toString("base64"),
    CONTACT_VERIFICATION_ENABLED: "true",
    CONTACT_EMAIL_CHALLENGE_TTL_SECONDS: "3600",
    CONTACT_PHONE_CHALLENGE_TTL_SECONDS: "300",
    CONTACT_PHONE_CODE_DIGITS: "6",
    CONTACT_CHALLENGE_MAX_ATTEMPTS: "5",
    CONTACT_RESEND_MAX_REQUESTS: "3",
    CONTACT_RESEND_WINDOW_SECONDS: "600",
    CONTACT_RATE_LIMIT_MAX_REQUESTS: "20",
    CONTACT_RATE_LIMIT_WINDOW_SECONDS: "900",
    CONTACT_CODE_HMAC_KEY: crypto.randomBytes(32).toString("base64")
  };
  assert.equal(readConfig(env).recoveryContacts.phoneCodeDigits, 6);
  assert.throws(() => readConfig({ ...env, CONTACT_CODE_HMAC_KEY: "not-a-key" }), /32-byte key/);
  assert.throws(() => readConfig({ ...env, CONTACT_CHALLENGE_MAX_ATTEMPTS: "" }), /CONTACT_CHALLENGE_MAX_ATTEMPTS/);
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
