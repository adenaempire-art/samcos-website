const RESEND_ENDPOINT = "https://api.resend.com/emails";
const REQUEST_TIMEOUT_MS = 10000;

class DeliveryError extends Error {
  constructor(message) {
    super(message);
    this.name = "DeliveryError";
  }
}

function isEmail(value) {
  return typeof value === "string" &&
    value.length <= 254 &&
    /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
}

function createResendEmailAdapter({ env = process.env, fetchImpl = globalThis.fetch } = {}) {
  return async function sendEmail({ to, subject, text, html } = {}) {
    if (!isEmail(to)) throw new TypeError("A valid recipient email address is required.");
    if (typeof subject !== "string" || !subject.trim()) throw new TypeError("An email subject is required.");
    if ((typeof text !== "string" || !text.trim()) && (typeof html !== "string" || !html.trim())) {
      throw new TypeError("Email text or HTML content is required.");
    }

    const apiKey = typeof env.RESEND_API_KEY === "string" ? env.RESEND_API_KEY.trim() : "";
    const from = typeof env.RESEND_FROM_EMAIL === "string" ? env.RESEND_FROM_EMAIL.trim() : "";
    if (!apiKey || !isEmail(from)) throw new DeliveryError("Email delivery is not configured.");
    if (typeof fetchImpl !== "function") throw new DeliveryError("Email delivery is unavailable.");

    let response;
    try {
      response = await fetchImpl(RESEND_ENDPOINT, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${apiKey}`,
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          from,
          to,
          subject: subject.trim(),
          ...(typeof text === "string" ? { text } : {}),
          ...(typeof html === "string" ? { html } : {})
        }),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS)
      });
    } catch {
      throw new DeliveryError("Email delivery request failed.");
    }

    if (!response.ok) throw new DeliveryError("Email provider did not accept the message.");

    let result;
    try {
      result = await response.json();
    } catch {
      throw new DeliveryError("Email provider returned an invalid response.");
    }
    if (typeof result?.id !== "string" || !result.id.trim()) {
      throw new DeliveryError("Email provider did not confirm message acceptance.");
    }

    return { accepted: true, id: result.id };
  };
}

module.exports = { createResendEmailAdapter, DeliveryError };
