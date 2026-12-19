const TERMII_ENDPOINT = "https://api.ng.termii.com/api/sms/send";
const REQUEST_TIMEOUT_MS = 10000;

class DeliveryError extends Error {
  constructor(message) {
    super(message);
    this.name = "DeliveryError";
  }
}

function isPhoneNumber(value) {
  return typeof value === "string" && /^\+?[1-9]\d{7,14}$/.test(value);
}

function createTermiiSmsAdapter({ env = process.env, fetchImpl = globalThis.fetch } = {}) {
  return async function sendSms({ to, message } = {}) {
    if (!isPhoneNumber(to)) throw new TypeError("A valid international phone number is required.");
    if (typeof message !== "string" || !message.trim()) throw new TypeError("An SMS message is required.");

    const apiKey = typeof env.TERMII_API_KEY === "string" ? env.TERMII_API_KEY.trim() : "";
    const senderId = typeof env.TERMII_SENDER_ID === "string" ? env.TERMII_SENDER_ID.trim() : "";
    if (!apiKey || !senderId) throw new DeliveryError("SMS delivery is not configured.");
    if (typeof fetchImpl !== "function") throw new DeliveryError("SMS delivery is unavailable.");

    let response;
    try {
      response = await fetchImpl(TERMII_ENDPOINT, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          api_key: apiKey,
          to: to.startsWith("+") ? to.slice(1) : to,
          from: senderId,
          sms: message,
          type: "plain",
          channel: "generic"
        }),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS)
      });
    } catch {
      throw new DeliveryError("SMS delivery request failed.");
    }

    if (!response.ok) throw new DeliveryError("SMS provider did not accept the message.");

    let result;
    try {
      result = await response.json();
    } catch {
      throw new DeliveryError("SMS provider returned an invalid response.");
    }
    if (result?.code !== "ok" || typeof result.message_id !== "string" || !result.message_id.trim()) {
      throw new DeliveryError("SMS provider did not confirm message acceptance.");
    }

    return { accepted: true, id: result.message_id };
  };
}

module.exports = { createTermiiSmsAdapter, DeliveryError };
