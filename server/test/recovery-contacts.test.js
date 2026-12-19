const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const { tokenHash } = require("../security");
const {
  ContactVerificationError,
  completeChallenge,
  createPhoneCode,
  issueChallenge,
  normalizePhone,
  phoneCodeDigest
} = require("../recovery-contacts");

const config = {
  appOrigin: "https://samcos.example.test",
  recoveryContacts: {
    emailChallengeTtlSeconds: 3600,
    phoneChallengeTtlSeconds: 300,
    phoneCodeDigits: 6,
    maxAttempts: 3,
    resendMaxRequests: 2,
    resendWindowSeconds: 600,
    rateLimitMaxRequests: 20,
    rateLimitWindowSeconds: 900,
    codeHmacKey: crypto.randomBytes(32)
  }
};

function result(rows = [], rowCount = rows.length) {
  return { rows, rowCount };
}

function completionHarness({ channel = "email", intent = "initial_setup", token, code, state = "accepted" } = {}) {
  const challengeId = "9a27a8b7-2e78-4b2f-8ca0-41fb9d8eb4cd";
  const rawToken = token || "email-verification-token";
  const rawCode = code || "042731";
  const calls = [];
  const challenge = {
    id: challengeId,
    channel,
    contact_value_snapshot: channel === "email" ? "person@example.test" : "+2348012345678",
    secret_digest: channel === "email"
      ? tokenHash(rawToken)
      : phoneCodeDigest(challengeId, rawCode, config.recoveryContacts.codeHmacKey),
    challenge_state: state,
    expires_at: new Date(Date.now() + 60_000).toISOString(),
    attempt_count: 0,
    pending_id: "pending-uuid",
    user_id: "user-uuid",
    contact_value: channel === "email" ? "person@example.test" : "08012345678",
    normalized_value: channel === "email" ? "person@example.test" : "+2348012345678",
    pending_state: "pending",
    intent,
    email: "person@example.test",
    email_verified_at: null
  };
  const client = {
    async query(sql, values = []) {
      calls.push({ sql, values });
      if (sql.startsWith("INSERT INTO public.contact_verification_rate_limits")) {
        return result([{ request_count: 1 }]);
      }
      if (sql.includes("FROM public.contact_verification_challenges c")) {
        return state === "missing" ? result() : result([{ ...challenge }]);
      }
      if (sql.startsWith("UPDATE public.contact_verification_challenges SET attempt_count")) {
        challenge.attempt_count += 1;
        return result([{ state: "accepted" }]);
      }
      if (sql.startsWith("UPDATE public.contact_verification_challenges SET state='consumed'")) {
        challenge.challenge_state = "consumed";
        return result([], 1);
      }
      if (sql.startsWith("SELECT (")) return result([{ recovery_ready: true }]);
      return result();
    }
  };
  return {
    challengeId,
    rawToken,
    rawCode,
    calls,
    client,
    pool: { query: client.query },
    transaction: (callback) => callback(client),
    req: { ip: "127.0.0.1" }
  };
}

test("phone codes use the configured digit count and normalize to E.164", () => {
  for (let index = 0; index < 100; index += 1) {
    assert.match(createPhoneCode(6), /^\d{6}$/);
  }
  assert.equal(normalizePhone("2348012345678"), "+2348012345678");
  assert.throws(() => normalizePhone("0800"), /valid international phone number/);
});

test("phone code HMAC binds the code to its challenge and key", () => {
  const key = crypto.randomBytes(32);
  const digest = phoneCodeDigest("challenge-a", "123456", key);
  assert.notEqual(digest, phoneCodeDigest("challenge-b", "123456", key));
  assert.notEqual(digest, phoneCodeDigest("challenge-a", "123457", key));
  assert.notEqual(digest, phoneCodeDigest("challenge-a", "123456", crypto.randomBytes(32)));
  assert.doesNotMatch(digest, /123456/);
});

test("email challenge issuance stores only a digest and uses the injected Resend adapter", async () => {
  const calls = [];
  let inserted;
  let delivered;
  const pending = {
    id: "pending-uuid",
    user_id: "user-uuid",
    channel: "email",
    intent: "initial_setup",
    contact_value: "person@example.test",
    normalized_value: "person@example.test",
    email: "person@example.test"
  };
  const client = {
    async query(sql, values = []) {
      calls.push({ sql, values });
      if (sql.startsWith("INSERT INTO public.contact_verification_rate_limits")) return result([{ request_count: 1 }]);
      if (sql.includes("FROM public.pending_recovery_contacts p")) return result([pending]);
      if (sql.startsWith("SELECT count(*)::integer AS count")) return result([{ count: 0 }]);
      if (sql.startsWith("INSERT INTO public.contact_verification_challenges")) {
        inserted = values;
        return result([], 1);
      }
      if (sql.startsWith("SELECT (")) return result([{ recovery_ready: false }]);
      return result();
    }
  };
  const pool = {
    async query(sql, values = []) {
      calls.push({ sql, values });
      if (sql.startsWith("SELECT 1 FROM public.pending_recovery_contacts")) return result([{ "?column?": 1 }]);
      if (sql.startsWith("UPDATE public.contact_verification_challenges")) return result([], 1);
      if (sql.startsWith("SELECT (")) return result([{ recovery_ready: false }]);
      return result();
    }
  };
  const outcome = await issueChallenge({
    pool,
    transaction: (callback) => callback(client),
    config,
    req: { ip: "127.0.0.1" },
    userId: "user-uuid",
    channel: "email",
    sendEmail: async (message) => {
      delivered = message;
      return { accepted: true, id: "resend-message-id" };
    }
  });
  const rawToken = new URL(delivered.text.match(/https?:\/\/\S+/)[0]).hash.slice("#contactToken=".length);
  assert.equal(outcome.accepted, true);
  assert.equal(delivered.to, "person@example.test");
  assert.ok(rawToken.length >= 40);
  assert.equal(inserted[4], tokenHash(rawToken));
  assert.equal(inserted.includes(rawToken), false);
  assert.ok(calls.some(({ sql }) => sql.includes("provider_accepted_at=now()")));
});

test("email replacement challenges are delivered to the pending address, not the current login email", async () => {
  const pending = {
    id: "pending-replacement",
    user_id: "user-uuid",
    channel: "email",
    intent: "replacement",
    contact_value: "new@example.test",
    normalized_value: "new@example.test",
    email: "old@example.test"
  };
  const client = {
    async query(sql) {
      if (sql.startsWith("INSERT INTO public.contact_verification_rate_limits")) return result([{ request_count: 1 }]);
      if (sql.includes("FROM public.pending_recovery_contacts p")) return result([pending]);
      if (sql.startsWith("SELECT count(*)::integer AS count")) return result([{ count: 0 }]);
      return result([], 1);
    }
  };
  const pool = {
    async query(sql) {
      if (sql.startsWith("UPDATE public.contact_verification_challenges")) return result([], 1);
      return result([{ recovery_ready: false }]);
    }
  };
  let deliveredTo;
  const outcome = await issueChallenge({
    pool,
    transaction: (callback) => callback(client),
    config,
    req: { ip: "127.0.0.1" },
    userId: "user-uuid",
    channel: "email",
    sendEmail: async ({ to }) => {
      deliveredTo = to;
      return { accepted: true, id: "resend-message-id" };
    }
  });
  assert.equal(outcome.accepted, true);
  assert.equal(deliveredTo, "new@example.test");
});

test("phone challenge issuance uses the injected Termii adapter and stores a keyed digest", async () => {
  const calls = [];
  let inserted;
  let delivered;
  const pending = {
    id: "pending-phone",
    user_id: "user-uuid",
    channel: "phone",
    intent: "initial_setup",
    contact_value: "08012345678",
    normalized_value: "+2348012345678",
    email: "person@example.test"
  };
  const client = {
    async query(sql, values = []) {
      calls.push({ sql, values });
      if (sql.startsWith("INSERT INTO public.contact_verification_rate_limits")) return result([{ request_count: 1 }]);
      if (sql.includes("FROM public.pending_recovery_contacts p")) return result([pending]);
      if (sql.startsWith("SELECT count(*)::integer AS count")) return result([{ count: 0 }]);
      if (sql.startsWith("INSERT INTO public.contact_verification_challenges")) {
        inserted = values;
        return result([], 1);
      }
      return result();
    }
  };
  const pool = {
    async query(sql, values = []) {
      calls.push({ sql, values });
      if (sql.startsWith("UPDATE public.contact_verification_challenges")) return result([], 1);
      if (sql.startsWith("SELECT (")) return result([{ recovery_ready: false }]);
      return result();
    }
  };
  const outcome = await issueChallenge({
    pool,
    transaction: (callback) => callback(client),
    config,
    req: { ip: "127.0.0.1" },
    userId: "user-uuid",
    channel: "phone",
    sendSms: async (message) => {
      delivered = message;
      return { accepted: true, id: "termii-message-id" };
    }
  });
  const code = delivered.message.match(/\b\d+\b/)[0];
  assert.equal(outcome.accepted, true);
  assert.equal(outcome.challengeId, inserted[0]);
  assert.equal(delivered.to, "+2348012345678");
  assert.equal(inserted[4], phoneCodeDigest(inserted[0], code, config.recoveryContacts.codeHmacKey));
  assert.equal(inserted.includes(code), false);
  assert.ok(calls.some(({ sql }) => sql.includes("provider_accepted_at=now()")));
});

test("email verification consumes a hashed token and updates only the verified state", async () => {
  const harness = completionHarness();
  const completed = await completeChallenge({
    ...harness,
    config,
    token: harness.rawToken
  });
  assert.deepEqual(completed, { recoveryReady: true });
  assert.ok(harness.calls.some(({ sql, values }) =>
    sql.startsWith("UPDATE public.users SET email_verified_at") &&
    values[0] === "user-uuid"
  ));
  assert.ok(harness.calls.some(({ sql }) => sql.startsWith("UPDATE public.contact_verification_challenges SET state='consumed'")));
  assert.ok(harness.calls.some(({ sql }) => sql.includes("INSERT INTO public.audit_logs")));
  assert.ok(harness.calls.every(({ values }) => !values.some((value) => value === harness.rawToken)));
});

test("phone verification stores no raw code and marks the challenge single-use", async () => {
  const harness = completionHarness({ channel: "phone" });
  const completed = await completeChallenge({
    ...harness,
    config,
    challengeId: harness.challengeId,
    code: harness.rawCode
  });
  assert.deepEqual(completed, { recoveryReady: true });
  assert.ok(harness.calls.some(({ sql, values }) =>
    sql.startsWith("INSERT INTO public.user_verified_phones") &&
    values[1] === "+2348012345678"
  ));
  assert.ok(harness.calls.some(({ sql }) => sql.startsWith("UPDATE public.contact_verification_challenges SET state='consumed'")));
  assert.ok(harness.calls.every(({ values }) => !values.some((value) => value === harness.rawCode)));
});

test("verified email replacement updates login identity only after challenge completion", async () => {
  const harness = completionHarness({
    intent: "replacement",
    token: "replacement-email-token"
  });
  harness.client.query = async (sql, values = []) => {
    harness.calls.push({ sql, values });
    if (sql.startsWith("INSERT INTO public.contact_verification_rate_limits")) return result([{ request_count: 1 }]);
    if (sql.includes("FROM public.contact_verification_challenges c")) {
      return result([{
        ...harness.challenge,
        intent: "replacement",
        contact_value: "new@example.test",
        normalized_value: "new@example.test",
        contact_value_snapshot: "new@example.test",
        email: "old@example.test"
      }]);
    }
    if (sql.startsWith("SELECT (")) return result([{ recovery_ready: true }]);
    return result();
  };
  harness.challenge = {
    id: harness.challengeId,
    channel: "email",
    contact_value_snapshot: "new@example.test",
    secret_digest: tokenHash("replacement-email-token"),
    challenge_state: "accepted",
    expires_at: new Date(Date.now() + 60_000).toISOString(),
    attempt_count: 0,
    pending_id: "pending-uuid",
    user_id: "user-uuid",
    contact_value: "new@example.test",
    normalized_value: "new@example.test",
    pending_state: "pending",
    intent: "replacement",
    replaces_value: "old@example.test",
    email: "old@example.test"
  };
  await completeChallenge({
    ...harness,
    config,
    token: "replacement-email-token"
  });
  const emailChangeIndex = harness.calls.findIndex(({ sql }) => sql.startsWith("UPDATE public.users SET email=$1"));
  const verifyIndex = harness.calls.findIndex(({ sql }) => sql.startsWith("UPDATE public.users SET email_verified_at"));
  assert.ok(emailChangeIndex >= 0);
  assert.ok(verifyIndex > emailChangeIndex);
});

test("invalid phone codes increment attempts and do not consume the challenge", async () => {
  const harness = completionHarness({ channel: "phone", code: "111111" });
  await assert.rejects(completeChallenge({
    ...harness,
    config,
    challengeId: harness.challengeId,
    code: "222222"
  }), (error) => error instanceof ContactVerificationError && error.status === 400);
  assert.ok(harness.calls.some(({ sql }) => sql.includes("SET attempt_count=attempt_count+1")));
  assert.equal(harness.calls.some(({ sql }) => sql.startsWith("UPDATE public.contact_verification_challenges SET state='consumed'")), false);
});
