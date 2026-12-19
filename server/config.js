require("dotenv").config();

function readConfig(env = process.env) {
  const production = env.NODE_ENV === "production";
  const encryptionKey = env.APP_ENCRYPTION_KEY ? Buffer.from(env.APP_ENCRYPTION_KEY, "base64") : null;
  if (!encryptionKey || encryptionKey.length !== 32) {
    throw new Error("APP_ENCRYPTION_KEY must be a base64-encoded 32-byte key.");
  }
  if (env.DATABASE_SSL === "true" && !env.DATABASE_URL) {
    throw new Error("DATABASE_URL is required when DATABASE_SSL is enabled.");
  }
  if (production && env.SESSION_COOKIE_SECURE !== "true") {
    throw new Error("SESSION_COOKIE_SECURE=true is required in production.");
  }
  if (production && !env.APP_ORIGIN) {
    throw new Error("APP_ORIGIN is required in production.");
  }
  const appOrigin = env.APP_ORIGIN || "http://localhost:3000";
  let originUrl;
  try {
    originUrl = new URL(appOrigin);
  } catch {
    throw new Error("APP_ORIGIN must be a valid origin URL.");
  }
  if (originUrl.origin !== appOrigin.replace(/\/$/, "") || originUrl.username || originUrl.password) {
    throw new Error("APP_ORIGIN must contain only an origin, without credentials or a path.");
  }
  if (production && originUrl.protocol !== "https:" && !["localhost", "127.0.0.1"].includes(originUrl.hostname)) {
    throw new Error("Production APP_ORIGIN must use HTTPS.");
  }
  const port = Number(env.PORT || 3000);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("PORT must be a valid TCP port.");
  const sessionTtlHours = Number(env.SESSION_TTL_HOURS || 8);
  if (!Number.isFinite(sessionTtlHours) || sessionTtlHours < 1) throw new Error("SESSION_TTL_HOURS must be at least one hour.");
  const recoverySettingNames = [
    "CONTACT_VERIFICATION_ENABLED",
    "CONTACT_EMAIL_CHALLENGE_TTL_SECONDS",
    "CONTACT_PHONE_CHALLENGE_TTL_SECONDS",
    "CONTACT_PHONE_CODE_DIGITS",
    "CONTACT_CHALLENGE_MAX_ATTEMPTS",
    "CONTACT_RESEND_MAX_REQUESTS",
    "CONTACT_RESEND_WINDOW_SECONDS",
    "CONTACT_RATE_LIMIT_MAX_REQUESTS",
    "CONTACT_RATE_LIMIT_WINDOW_SECONDS",
    "CONTACT_CODE_HMAC_KEY"
  ];
  let recoveryContacts = null;
  const recoveryConfigEnabled = env.CONTACT_VERIFICATION_ENABLED === "true";
  if (recoveryConfigEnabled) {
    const required = (name) => {
      const value = env[name];
      if (typeof value !== "string" || !value.trim()) throw new Error(`${name} is required to enable contact verification.`);
      return value.trim();
    };
    const positiveInteger = (name) => {
      const value = Number(required(name));
      if (!Number.isSafeInteger(value) || value < 1 || value > 2147483647) {
        throw new Error(`${name} must be a positive 32-bit integer.`);
      }
      return value;
    };
    const phoneCodeDigits = positiveInteger("CONTACT_PHONE_CODE_DIGITS");
    if (phoneCodeDigits > 15) throw new Error("CONTACT_PHONE_CODE_DIGITS exceeds the supported secure range.");
    const codeHmacKey = Buffer.from(required("CONTACT_CODE_HMAC_KEY"), "base64");
    if (codeHmacKey.length !== 32) throw new Error("CONTACT_CODE_HMAC_KEY must be a base64-encoded 32-byte key.");
    recoveryContacts = {
      emailChallengeTtlSeconds: positiveInteger("CONTACT_EMAIL_CHALLENGE_TTL_SECONDS"),
      phoneChallengeTtlSeconds: positiveInteger("CONTACT_PHONE_CHALLENGE_TTL_SECONDS"),
      phoneCodeDigits,
      maxAttempts: positiveInteger("CONTACT_CHALLENGE_MAX_ATTEMPTS"),
      resendMaxRequests: positiveInteger("CONTACT_RESEND_MAX_REQUESTS"),
      resendWindowSeconds: positiveInteger("CONTACT_RESEND_WINDOW_SECONDS"),
      rateLimitMaxRequests: positiveInteger("CONTACT_RATE_LIMIT_MAX_REQUESTS"),
      rateLimitWindowSeconds: positiveInteger("CONTACT_RATE_LIMIT_WINDOW_SECONDS"),
      codeHmacKey
    };
  }
  if (!recoveryConfigEnabled && recoverySettingNames.slice(1).some((name) => env[name])) {
    throw new Error("CONTACT_VERIFICATION_ENABLED=true is required when contact-verification settings are provided.");
  }
  return {
    nodeEnv: env.NODE_ENV || "development",
    production,
    port,
    appOrigin,
    databaseUrl: env.DATABASE_URL || "",
    databaseSsl: env.DATABASE_SSL === "true",
    sessionTtlHours: Math.min(24, sessionTtlHours),
    sessionCookieSecure: env.SESSION_COOKIE_SECURE === "true",
    trustProxy: env.TRUST_PROXY === "true",
    encryptionKey,
    supabaseUrl: env.SUPABASE_URL || "",
    supabasePublishableKey: env.SUPABASE_PUBLISHABLE_KEY || "",
    supabaseSecretKey: env.SUPABASE_SECRET_KEY || "",
    supabaseJwtSecret: env.SUPABASE_JWT_SECRET || "",
    recoveryContacts
  };
}

module.exports = { readConfig };
