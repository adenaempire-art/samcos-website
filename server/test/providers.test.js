const test = require("node:test");
const assert = require("node:assert/strict");
const { createResendEmailAdapter } = require("../providers/resend");
const { createTermiiSmsAdapter } = require("../providers/termii");

function providerResponse({ ok = true, body } = {}) {
  return {
    ok,
    json: async () => body
  };
}

test("Resend adapter sends validated email and returns provider-confirmed acceptance", async () => {
  let request;
  const sendEmail = createResendEmailAdapter({
    env: { RESEND_API_KEY: "test-resend-key", RESEND_FROM_EMAIL: "noreply@example.test" },
    fetchImpl: async (url, options) => {
      request = { url, options };
      return providerResponse({ body: { id: "email-id" } });
    }
  });

  assert.deepEqual(await sendEmail({
    to: "member@example.test",
    subject: "Account notice",
    text: "A test message"
  }), { accepted: true, id: "email-id" });
  assert.equal(request.url, "https://api.resend.com/emails");
  assert.equal(request.options.method, "POST");
  assert.equal(request.options.headers.Authorization, "Bearer test-resend-key");
  assert.deepEqual(JSON.parse(request.options.body), {
    from: "noreply@example.test",
    to: "member@example.test",
    subject: "Account notice",
    text: "A test message"
  });
  assert.ok(request.options.signal instanceof AbortSignal);
});

test("Resend validates inputs and configuration before making a request", async () => {
  let calls = 0;
  const fetchImpl = async () => {
    calls += 1;
    return providerResponse({ body: { id: "unused" } });
  };
  const sendEmail = createResendEmailAdapter({
    env: { RESEND_API_KEY: "key", RESEND_FROM_EMAIL: "noreply@example.test" },
    fetchImpl
  });
  const unconfigured = createResendEmailAdapter({
    env: {},
    fetchImpl
  });

  await assert.rejects(sendEmail({ to: "not-an-email", subject: "Subject", text: "Body" }), TypeError);
  await assert.rejects(sendEmail({ to: "member@example.test", subject: " ", text: "Body" }), TypeError);
  await assert.rejects(sendEmail({ to: "member@example.test", subject: "Subject" }), TypeError);
  await assert.rejects(
    unconfigured({ to: "member@example.test", subject: "Subject", text: "Body" }),
    /not configured/
  );
  assert.equal(calls, 0);
});

test("Resend does not report acceptance for provider errors or malformed responses", async () => {
  const makeSender = (response) => createResendEmailAdapter({
    env: { RESEND_API_KEY: "private-key", RESEND_FROM_EMAIL: "noreply@example.test" },
    fetchImpl: async () => response
  });
  const message = { to: "member@example.test", subject: "Subject", text: "Body" };

  await assert.rejects(makeSender(providerResponse({ ok: false, body: { id: "rejected" } }))(message), /did not accept/);
  await assert.rejects(makeSender(providerResponse({ body: {} }))(message), /did not confirm/);
  await assert.rejects(makeSender({ ok: true, json: async () => { throw new Error("provider details"); } })(message), /invalid response/);
  await assert.rejects(createResendEmailAdapter({
    env: { RESEND_API_KEY: "private-key", RESEND_FROM_EMAIL: "noreply@example.test" },
    fetchImpl: async () => { throw new Error("private-key network details"); }
  })(message), (error) => {
    assert.match(error.message, /request failed/);
    assert.equal(error.message.includes("private-key"), false);
    return true;
  });
});

test("Termii adapter sends validated SMS and returns provider-confirmed acceptance", async () => {
  let request;
  const sendSms = createTermiiSmsAdapter({
    env: { TERMII_API_KEY: "test-termii-key", TERMII_SENDER_ID: "SAMCOS" },
    fetchImpl: async (url, options) => {
      request = { url, options };
      return providerResponse({ body: { code: "ok", message_id: "sms-id" } });
    }
  });

  assert.deepEqual(await sendSms({ to: "+2348012345678", message: "A test message" }), {
    accepted: true,
    id: "sms-id"
  });
  assert.equal(request.url, "https://api.ng.termii.com/api/sms/send");
  assert.equal(request.options.method, "POST");
  assert.deepEqual(JSON.parse(request.options.body), {
    api_key: "test-termii-key",
    to: "2348012345678",
    from: "SAMCOS",
    sms: "A test message",
    type: "plain",
    channel: "generic"
  });
  assert.ok(request.options.signal instanceof AbortSignal);
});

test("Termii validates inputs and configuration before making a request", async () => {
  let calls = 0;
  const fetchImpl = async () => {
    calls += 1;
    return providerResponse({ body: { code: "ok", message_id: "unused" } });
  };
  const sendSms = createTermiiSmsAdapter({
    env: { TERMII_API_KEY: "key", TERMII_SENDER_ID: "SAMCOS" },
    fetchImpl
  });
  const unconfigured = createTermiiSmsAdapter({ env: {}, fetchImpl });

  await assert.rejects(sendSms({ to: "123", message: "Body" }), TypeError);
  await assert.rejects(sendSms({ to: "2348012345678", message: " " }), TypeError);
  await assert.rejects(
    unconfigured({ to: "2348012345678", message: "Body" }),
    /not configured/
  );
  assert.equal(calls, 0);
});

test("Termii does not report acceptance for unsuccessful or malformed responses", async () => {
  const makeSender = (response) => createTermiiSmsAdapter({
    env: { TERMII_API_KEY: "private-key", TERMII_SENDER_ID: "SAMCOS" },
    fetchImpl: async () => response
  });
  const message = { to: "2348012345678", message: "Body" };

  await assert.rejects(makeSender(providerResponse({ ok: false, body: { code: "ok", message_id: "rejected" } }))(message), /did not accept/);
  await assert.rejects(makeSender(providerResponse({ body: { code: "error", message_id: "rejected" } }))(message), /did not confirm/);
  await assert.rejects(makeSender(providerResponse({ body: { code: "ok" } }))(message), /did not confirm/);
  await assert.rejects(createTermiiSmsAdapter({
    env: { TERMII_API_KEY: "private-key", TERMII_SENDER_ID: "SAMCOS" },
    fetchImpl: async () => { throw new Error("private-key network details"); }
  })(message), (error) => {
    assert.match(error.message, /request failed/);
    assert.equal(error.message.includes("private-key"), false);
    return true;
  });
});

test("both adapters pass timeout signals and safely reject aborted requests", async () => {
  const abortedFetch = async (_url, options) => {
    assert.ok(options.signal instanceof AbortSignal);
    const error = new Error("request timed out with private credentials");
    error.name = "AbortError";
    throw error;
  };
  const email = createResendEmailAdapter({
    env: { RESEND_API_KEY: "private-email-key", RESEND_FROM_EMAIL: "noreply@example.test" },
    fetchImpl: abortedFetch
  });
  const sms = createTermiiSmsAdapter({
    env: { TERMII_API_KEY: "private-sms-key", TERMII_SENDER_ID: "SAMCOS" },
    fetchImpl: abortedFetch
  });

  await assert.rejects(email({
    to: "member@example.test",
    subject: "Subject",
    text: "Body"
  }), (error) => {
    assert.match(error.message, /request failed/);
    assert.equal(error.message.includes("private-email-key"), false);
    return true;
  });
  await assert.rejects(sms({
    to: "2348012345678",
    message: "Body"
  }), (error) => {
    assert.match(error.message, /request failed/);
    assert.equal(error.message.includes("private-sms-key"), false);
    return true;
  });
});
