const crypto = require("node:crypto");

function randomToken(bytes = 32) {
  return crypto.randomBytes(bytes).toString("base64url");
}

function tokenHash(token) {
  return crypto.createHash("sha256").update(token).digest("hex");
}

function encryptSecret(secret, key) {
  if (!key || key.length !== 32) throw new Error("MFA encryption key is not configured.");
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const encrypted = Buffer.concat([cipher.update(secret, "utf8"), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), encrypted]).toString("base64");
}

function decryptSecret(value, key) {
  const data = Buffer.from(value, "base64");
  const decipher = crypto.createDecipheriv("aes-256-gcm", key, data.subarray(0, 12));
  decipher.setAuthTag(data.subarray(12, 28));
  return Buffer.concat([decipher.update(data.subarray(28)), decipher.final()]).toString("utf8");
}

function safeEqual(left, right) {
  const a = Buffer.from(String(left || ""));
  const b = Buffer.from(String(right || ""));
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function toNairaDecimal(input) {
  const text = typeof input === "number" && Number.isSafeInteger(input) ? String(input) : String(input ?? "");
  if (!/^[0-9]{1,14}$/.test(text)) throw Object.assign(new Error("Enter a positive whole-naira amount."), { status: 400 });
  const number = Number(text);
  if (!Number.isSafeInteger(number) || number <= 0) throw Object.assign(new Error("Enter a positive whole-naira amount."), { status: 400 });
  return `${text}.00`;
}

module.exports = { randomToken, tokenHash, encryptSecret, decryptSecret, safeEqual, toNairaDecimal };
