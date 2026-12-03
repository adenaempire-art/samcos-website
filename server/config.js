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
    encryptionKey
  };
}

module.exports = { readConfig };
