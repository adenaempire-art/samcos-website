const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const { tokenHash } = require("../security");
const { phoneCodeDigest } = require("../recovery-contacts");
const {
  completePasswordRecovery,
  requestPasswordRecovery
} = require("../password-recovery");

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

function requestHarness({ eligible = true, requestCount = 1, recentCount = 0 } = {}) {
  const calls = [];
  let inserted;
  const client = {
    async query(sql, values = []) {
      calls.push({ sql, values });
      if (sql.startsWith("INSERT INTO public.contact_verification_rate_limits")) return result([{ request_count: requestCount }]);
      if (sql.includes("FROM public.users u") && sql.includes("email_verified_value")) {
        return eligible ? result([{ id: "target-user", contact_value: "person@example.test" }]) : result();
      }
      if (sql.includes("FROM public.user_verified_phones vp")) {
        return eligible ? result([{ id: "target-user", contact_value: "+2348012345678" }]) : result();
      }
      if (sql.startsWith("SELECT count(*)::integer AS count")) return result([{ count: recentCount }]);
      if (sql.startsWith("INSERT INTO public.password_recovery_challenges")) {
        inserted = values;
        return result([], 1);
      }
      if (sql.startsWith("UPDATE public.password_recovery_challenges")) return result([], 1);
      if (sql.startsWith("INSERT INTO public.audit_logs")) return result([], 1);
      return result();
    }
  };
  const transaction = (callback) => callback(client);
  return { calls, client, transaction, pool: { query: client.query }, get inserted() { return inserted; } };
}

function completionHarness({ channel = "email", state = "accepted", token, code, failAudit = false } = {}) {
  const challengeId = "9a27a8b7-2e78-4b2f-8ca0-41fb9d8eb4cd";
  const rawToken = token || "email-recovery-token";
  const rawCode = code || "042731";
  const contact = channel === "email" ? "person@example.test" : "+2348012345678";
  const challenge = {
    id: challengeId,
    user_id: "target-user",
    channel,
    contact_value_snapshot: contact,
    secret_digest: channel === "email"
      ? tokenHash(rawToken)
      : phoneCodeDigest(`password-recovery:${challengeId}`, rawCode, config.recoveryContacts.codeHmacKey),
    state,
    expires_at: new Date(Date.now() + 60_000).toISOString(),
    is_unexpired: true,
    attempt_count: 0,
    provider_accepted_at: new Date().toISOString()
  };
  const calls = [];
  let passwordHash;
  let sessionDeletionValues;
  let activeChallengeState = state;
  let transactionTail = Promise.resolve();
  const client = {
    async query(sql, values = []) {
      calls.push({ sql, values });
      if (sql.startsWith("INSERT INTO public.contact_verification_rate_limits")) return result([{ request_count: 1 }]);
      if (sql.startsWith("SELECT user_id FROM public.password_recovery_challenges")) return result([{ user_id: "target-user" }]);
      if (sql.startsWith("SELECT id,email,status,password_hash FROM public.users")) {
        return result([{ id: "target-user", email: "person@example.test", status: "active", password_hash: "$argon2id$old" }]);
      }
      if (sql.startsWith("SELECT id,email,status FROM public.users")) {
        return result([{ id: "target-user", email: "person@example.test", status: "active" }]);
      }
      if (sql.startsWith("SELECT u.id,u.email,u.status,u.password_hash")) {
        return result([{ id: "target-user", email: "person@example.test", status: "active", password_hash: "$argon2id$old" }]);
      }
      if (sql.startsWith("SELECT *,expires_at>now() AS is_unexpired FROM public.password_recovery_challenges")) {
        const byId = sql.includes("WHERE id=$1 AND user_id=$2");
        const tokenMatch = sql.includes("secret_digest=$2");
        const channelMatch = sql.includes("channel='phone'");
        const found = byId
          ? values[0] === challengeId
          : tokenMatch
            ? values[0] === "target-user" && values[1] === challenge.secret_digest
            : channelMatch && values[0] === "target-user" && values[1] === contact;
        if (!found) return result();
        return result([{ ...challenge, state: activeChallengeState }]);
      }
      if (sql.startsWith("SELECT 1 FROM public.users")) {
        return values[0] === "target-user" && values[1] === contact ? result([{ "?column?": 1 }]) : result();
      }
      if (sql.startsWith("SELECT 1 FROM public.user_verified_phones")) {
        return values[0] === "target-user" && values[1] === contact ? result([{ "?column?": 1 }]) : result();
      }
      if (sql.includes("SET attempt_count=attempt_count+1")) {
        challenge.attempt_count += 1;
        return result([], 1);
      }
      if (sql.startsWith("UPDATE public.password_recovery_challenges SET state='locked'")) {
        activeChallengeState = "locked";
        return result([], 1);
      }
      if (sql.startsWith("UPDATE public.password_recovery_challenges SET state='expired'")) {
        activeChallengeState = "expired";
        return result([], 1);
      }
      if (sql.startsWith("UPDATE public.users SET password_hash")) {
        passwordHash = values[0];
        return result([], 1);
      }
      if (sql.startsWith("UPDATE public.password_recovery_challenges")) {
        activeChallengeState = "consumed";
        return result([], 1);
      }
      if (sql.startsWith("DELETE FROM public.sessions WHERE user_id=$1")) {
        sessionDeletionValues = values;
        return result([], 3);
      }
      if (sql.startsWith("INSERT INTO public.audit_logs")) {
        if (failAudit) throw new Error("audit insert failed");
        return result([], 1);
      }
      return result();
    }
  };
  return {
    calls,
    challenge,
    challengeId,
    rawToken,
    rawCode,
    get passwordHash() { return passwordHash; },
    get sessionDeletionValues() { return sessionDeletionValues; },
    get state() { return activeChallengeState; },
    pool: { query: client.query },
    transaction(callback) {
      const current = transactionTail.then(async () => {
        const snapshot = {
          state: activeChallengeState,
          passwordHash,
          sessionDeletionValues,
          attemptCount: challenge.attempt_count
        };
        try {
          return await callback(client);
        } catch (error) {
          activeChallengeState = snapshot.state;
          passwordHash = snapshot.passwordHash;
          sessionDeletionValues = snapshot.sessionDeletionValues;
          challenge.attempt_count = snapshot.attemptCount;
          throw error;
        }
      });
      transactionTail = current.catch(() => {});
      return current;
    },
    req: { ip: "127.0.0.1" }
  };
}

test("verified email recovery delivers a high-entropy token whose database value is only hashed", async () => {
  const harness = requestHarness();
  let message;
  const response = await requestPasswordRecovery({
    ...harness,
    config,
    req: { ip: "127.0.0.1" },
    channel: "email",
    contact: "PERSON@example.test",
    sendEmail: async (value) => {
      message = value;
      return { accepted: true, id: "resend-message-id" };
    }
  });
  const token = new URL(message.text.match(/https?:\/\/\S+/)[0]).hash.slice("#passwordResetToken=".length);
  assert.equal(response.accepted, true);
  assert.ok(token.length >= 40);
  assert.equal(harness.inserted[4], tokenHash(token));
  assert.equal(harness.inserted.includes(token), false);
  assert.equal(message.to, "person@example.test");
});

test("verified phone recovery sends an SMS code and stores only a keyed digest", async () => {
  const harness = requestHarness({ channel: "phone" });
  let message;
  const response = await requestPasswordRecovery({
    ...harness,
    config,
    req: { ip: "127.0.0.1" },
    channel: "phone",
    contact: "+2348012345678",
    sendSms: async (value) => {
      message = value;
      return { accepted: true, id: "termii-message-id" };
    }
  });
  const code = message.message.match(/\b\d+\b/)[0];
  assert.equal(response.accepted, true);
  assert.equal(message.to, "+2348012345678");
  assert.equal(harness.inserted[4], phoneCodeDigest(`password-recovery:${harness.inserted[0]}`, code, config.recoveryContacts.codeHmacKey));
  assert.equal(harness.inserted.includes(code), false);
});

test("unknown and ineligible requests have the same generic response and do not send messages", async () => {
  const unknown = requestHarness({ eligible: false });
  const ineligible = requestHarness({ eligible: false });
  const phone = requestHarness({ channel: "phone", eligible: false });
  let sends = 0;
  const options = {
    config,
    req: { ip: "127.0.0.1" },
    channel: "email",
    sendEmail: async () => { sends += 1; return { accepted: true, id: "unexpected" }; }
  };
  const first = await requestPasswordRecovery({ ...unknown, ...options, contact: "unknown@example.test" });
  const second = await requestPasswordRecovery({ ...ineligible, ...options, contact: "unverified@example.test" });
  const third = await requestPasswordRecovery({
    ...phone,
    ...options,
    channel: "phone",
    contact: "+2348012345678",
    sendSms: async () => { sends += 1; return { accepted: true, id: "unexpected" }; }
  });
  assert.deepEqual(first, second);
  assert.deepEqual(first, third);
  assert.equal(first.message, "If the account is eligible, recovery instructions will be sent.");
  assert.equal(sends, 0);
});

test("provider failure leaves no usable challenge and preserves the generic request response", async () => {
  const harness = requestHarness();
  const result = await requestPasswordRecovery({
    ...harness,
    config,
    req: { ip: "127.0.0.1" },
    channel: "email",
    contact: "person@example.test",
    sendEmail: async () => { throw new Error("provider unavailable"); }
  });
  assert.equal(result.message, "If the account is eligible, recovery instructions will be sent.");
  assert.ok(harness.calls.some(({ sql }) => sql.includes("SET state='failed'")));
});

test("missing security configuration and exceeded issuance limits fail closed without provider delivery", async () => {
  let sends = 0;
  const disabled = await requestPasswordRecovery({
    pool: { query: async () => { throw new Error("must not query"); } },
    transaction: async () => { throw new Error("must not transact"); },
    config: { recoveryContacts: null },
    req: { ip: "127.0.0.1" },
    channel: "email",
    contact: "person@example.test",
    sendEmail: async () => { sends += 1; return { accepted: true, id: "unused" }; }
  });
  const rateLimited = requestHarness({ requestCount: config.recoveryContacts.rateLimitMaxRequests + 1 });
  const limited = await requestPasswordRecovery({
    ...rateLimited,
    config,
    req: { ip: "127.0.0.1" },
    channel: "email",
    contact: "person@example.test",
    sendEmail: async () => { sends += 1; return { accepted: true, id: "unused" }; }
  });
  const resendLimited = requestHarness({ recentCount: config.recoveryContacts.resendMaxRequests });
  const resend = await requestPasswordRecovery({
    ...resendLimited,
    config,
    req: { ip: "127.0.0.1" },
    channel: "email",
    contact: "person@example.test",
    sendEmail: async () => { sends += 1; return { accepted: true, id: "unused" }; }
  });
  assert.equal(disabled.accepted, true);
  assert.deepEqual(limited, disabled);
  assert.deepEqual(resend, disabled);
  assert.equal(sends, 0);
});

for (const channel of ["email", "phone"]) {
  test(`verified ${channel} recovery changes the password, consumes the challenge, supersedes other accepted and dispatching challenges for the same user, revokes all target sessions, and audits without secrets`, async () => {
    const harness = completionHarness({ channel });
    const response = await completePasswordRecovery({
      ...harness,
      config,
      req: { ip: "127.0.0.1" },
      token: channel === "email" ? harness.rawToken : "",
      channel,
      contact: channel === "phone" ? "+2348012345678" : "",
      code: channel === "phone" ? harness.rawCode : "",
      password: "A new secure password 2026"
    });
    assert.equal(response.completed, true);
    assert.match(harness.passwordHash, /^\$argon2id\$/);
    assert.equal(harness.state, "consumed");
    assert.deepEqual(harness.sessionDeletionValues, ["target-user"]);
    assert.ok(harness.calls.some(({ sql, values }) =>
      sql.includes("SET state='superseded'") && values[0] === "target-user" && values[1] === harness.challengeId
    ));
    assert.ok(harness.calls.some(({ sql }) => sql.startsWith("INSERT INTO public.audit_logs")));
    assert.ok(harness.calls.every(({ values }) =>
      !values.includes(harness.rawToken) && !values.includes(harness.rawCode) && !values.includes("A new secure password 2026")
    ));
  });
}

test("expired and consumed recovery challenges cannot reset passwords", async () => {
  for (const state of ["expired", "consumed"]) {
    const harness = completionHarness({ state });
    const result = await completePasswordRecovery({
      ...harness,
      config,
      req: { ip: "127.0.0.1" },
      token: harness.rawToken,
      password: "A new secure password 2026"
    });
    assert.equal(result.completed, false);
    assert.equal(harness.passwordHash, undefined);
  }
  const expiredByDatabaseClock = completionHarness();
  expiredByDatabaseClock.challenge.is_unexpired = false;
  const expired = await completePasswordRecovery({
    ...expiredByDatabaseClock,
    config,
    req: { ip: "127.0.0.1" },
    token: expiredByDatabaseClock.rawToken,
    password: "A new secure password 2026"
  });
  assert.equal(expired.completed, false);
  assert.equal(expiredByDatabaseClock.state, "expired");
});

test("concurrent recovery completion consumes a challenge at most once", async () => {
  const harness = completionHarness();
  const options = {
    ...harness,
    config,
    req: { ip: "127.0.0.1" },
    token: harness.rawToken,
    password: "A new secure password 2026"
  };
  const results = await Promise.all([
    completePasswordRecovery(options),
    completePasswordRecovery(options)
  ]);
  assert.equal(results.filter((item) => item.completed).length, 1);
  assert.equal(harness.calls.filter(({ sql }) => sql.startsWith("DELETE FROM public.sessions")).length, 1);
});

test("password update and session revocation roll back together when audit insertion fails", async () => {
  const harness = completionHarness({ failAudit: true });
  await assert.rejects(completePasswordRecovery({
    ...harness,
    config,
    req: { ip: "127.0.0.1" },
    token: harness.rawToken,
    password: "A new secure password 2026"
  }), /audit insert failed/);
  assert.equal(harness.passwordHash, undefined);
  assert.equal(harness.sessionDeletionValues, undefined);
  assert.equal(harness.state, "accepted");
});

test("invalid phone recovery codes increment attempts without resetting the password", async () => {
  const harness = completionHarness({ channel: "phone" });
  const response = await completePasswordRecovery({
    ...harness,
    config,
    req: { ip: "127.0.0.1" },
    channel: "phone",
    contact: "+2348012345678",
    code: "111111",
    password: "A new secure password 2026"
  });
  assert.equal(response.completed, false);
  assert.equal(harness.challenge.attempt_count, 1);
  assert.equal(harness.passwordHash, undefined);
  assert.equal(harness.calls.some(({ sql }) => sql.startsWith("DELETE FROM public.sessions")), false);
});
