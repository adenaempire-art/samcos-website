"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
  createMembershipQueueHandler,
  createMembershipDecisionHandler
} = require("../supabase-membership-admin");

const APPLICATION_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const USER_ID = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const ACTOR_ID = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";

function makeResponse() {
  return {
    statusCode: 200,
    headers: {},
    body: null,
    set(name, value) {
      this.headers[name] = value;
      return this;
    },
    status(value) {
      this.statusCode = value;
      return this;
    },
    json(value) {
      this.body = value;
      return this;
    }
  };
}

function makeDatabase(options = {}) {
  const calls = [];

  const application = {
    id: APPLICATION_ID,
    application_reference: "SAM-TEST12345678",
    user_id: USER_ID,
    full_name: "Test Applicant",
    email: "applicant@example.test",
    phone: "+2348000000000",
    phone_verified_at: options.phoneVerified === false ? null : "2026-12-17T00:00:00Z",
    status: "pending",
    reviewed_by: null,
    reviewed_at: null,
    review_notes: null
  };

  const db = {
    async query(sql, params = []) {
      const normalized = sql.replace(/\s+/g, " ").trim();
      calls.push({ sql: normalized, params });

      if (normalized === "BEGIN" || normalized === "COMMIT" || normalized === "ROLLBACK") {
        if (options.failAudit && normalized.startsWith("ROLLBACK")) {
          return { rows: [] };
        }
        return { rows: [] };
      }

      if (normalized.includes("AS management_exists")) {
        return {
          rows: [{
            management_exists: options.managementExists === true,
            actor_is_management: options.actorIsManagement === true,
            actor_is_super_admin: options.actorIsSuperAdmin === true
          }]
        };
      }

      if (normalized.includes("FROM public.membership_applications") &&
          normalized.includes("FOR UPDATE")) {
        return { rows: options.applicationMissing ? [] : [application] };
      }

      if (normalized.includes("pg_advisory_xact_lock")) {
        return { rows: [] };
      }

      if (normalized.includes("AS last_number")) {
        return { rows: [{ last_number: "1" }] };
      }

      if (normalized.includes("INSERT INTO public.audit_logs")) {
        if (options.failAudit) {
          throw new Error("Simulated audit failure");
        }
        return { rows: [] };
      }

      return { rows: [] };
    },
    release() {
      calls.push({ released: true });
    }
  };

  return {
    calls,
    pool: {
      async connect() {
        return db;
      }
    }
  };
}

function makeRequest(overrides = {}) {
  return {
    user: { id: ACTOR_ID },
    supabaseUser: {
      rpc: async () => ({ data: true, error: null })
    },
    params: { id: APPLICATION_ID },
    body: { decision: "approved" },
    ip: "127.0.0.1",
    ...overrides
  };
}

async function invoke(handler, req) {
  const res = makeResponse();
  let receivedError = null;

  await handler(req, res, error => {
    receivedError = error || null;
  });

  return { res, error: receivedError };
}

test("membership queue requires members.review permission", async () => {
  const handler = createMembershipQueueHandler();
  const req = makeRequest({
    supabaseUser: {
      rpc: async () => ({ data: false, error: null })
    }
  });

  const { error } = await invoke(handler, req);

  assert.equal(error.code, "MEMBERSHIP_REVIEW_DENIED");
});

test("membership approval refuses an unverified phone number", async () => {
  const database = makeDatabase({ phoneVerified: false });
  const handler = createMembershipDecisionHandler({ pool: database.pool });

  const { error } = await invoke(handler, makeRequest());

  assert.equal(error.code, "PHONE_VERIFICATION_REQUIRED");
  assert.ok(database.calls.some(call => call.sql === "ROLLBACK"));
  assert.ok(!database.calls.some(call => typeof call.sql === "string" && call.sql.includes("INSERT INTO public.members")));
});

test("membership approval creates a numbered member and audit entry in one transaction", async () => {
  const database = makeDatabase();
  const handler = createMembershipDecisionHandler({ pool: database.pool });

  const { res, error } = await invoke(handler, makeRequest());

  assert.equal(error, null);
  assert.equal(res.body.success, true);
  assert.match(res.body.membershipNumber, /^SAM-M-\d{4}-000002$/);

  assert.ok(database.calls.some(call => call.sql === "BEGIN"));
  assert.ok(database.calls.some(call => typeof call.sql === "string" && call.sql.includes("INSERT INTO public.members")));
  assert.ok(database.calls.some(call => typeof call.sql === "string" && call.sql.includes("INSERT INTO public.audit_logs")));
  assert.ok(database.calls.some(call => call.sql === "COMMIT"));
  assert.ok(!database.calls.some(call => call.sql === "ROLLBACK"));

  const update = database.calls.find(call => typeof call.sql === "string" && call.sql.includes("UPDATE public.membership_applications")
  );

  assert.equal(update.params[0], "approved");
  assert.equal(update.params[1], ACTOR_ID);
});

test("audit failure rolls back membership approval and member creation", async () => {
  const database = makeDatabase({ failAudit: true });
  const handler = createMembershipDecisionHandler({ pool: database.pool });

  const { error } = await invoke(handler, makeRequest());

  assert.equal(error.message, "Simulated audit failure");
  assert.ok(database.calls.some(call => call.sql === "ROLLBACK"));
  assert.ok(!database.calls.some(call => call.sql === "COMMIT"));
});

test("Management approval is required when a Management role is assigned", async () => {
  const database = makeDatabase({ managementExists: true });
  const handler = createMembershipDecisionHandler({ pool: database.pool });

  const { error } = await invoke(handler, makeRequest());

  assert.equal(error.code, "MANAGEMENT_APPROVAL_REQUIRED");
  assert.ok(database.calls.some(call => call.sql === "ROLLBACK"));
  assert.ok(!database.calls.some(call => typeof call.sql === "string" && call.sql.includes("UPDATE public.membership_applications")
  ));
});

test("Super Administrator can manually verify a phone and audit the verifier", async () => {
  const database = makeDatabase({ phoneVerified: false, actorIsSuperAdmin: true });
  const handler = createMembershipDecisionHandler({
    pool: database.pool,
    sendEmail: async () => ({ accepted: true }),
    sendSms: async () => ({ accepted: true })
  });

  const { res, error } = await invoke(handler, makeRequest({
    body: { decision: "phone_verified" }
  }));

  assert.equal(error, null);
  assert.equal(res.body.success, true);
  assert.equal(res.body.decision, "phone_verified");
  assert.equal(res.body.phoneVerifiedBy, ACTOR_ID);
  assert.ok(database.calls.some(call =>
    typeof call.sql === "string" &&
    call.sql.includes("phone_verified_by = $1") &&
    call.params[0] === ACTOR_ID
  ));
  assert.ok(database.calls.some(call =>
    typeof call.sql === "string" &&
    call.sql.includes("INSERT INTO public.audit_logs") &&
    call.params[1] === "membership_application.phone_verified"
  ));
  assert.ok(database.calls.some(call => call.sql === "COMMIT"));
  assert.ok(!database.calls.some(call => call.sql === "ROLLBACK"));
});

test("non-Super Administrator cannot manually verify an applicant phone", async () => {
  const database = makeDatabase({ phoneVerified: false, actorIsSuperAdmin: false });
  const handler = createMembershipDecisionHandler({ pool: database.pool });

  const { error } = await invoke(handler, makeRequest({
    body: { decision: "phone_verified" }
  }));

  assert.equal(error.code, "SUPER_ADMIN_REQUIRED");
  assert.ok(database.calls.some(call => call.sql === "ROLLBACK"));
  assert.ok(!database.calls.some(call =>
    typeof call.sql === "string" &&
    call.sql.includes("phone_verified_by = $1")
  ));
});

test("Super Administrator can review applications when Management exists", async () => {
  const database = makeDatabase({
    managementExists: true,
    actorIsSuperAdmin: true
  });
  const handler = createMembershipDecisionHandler({ pool: database.pool });

  const { error, res } = await invoke(handler, makeRequest());

  assert.equal(error, null);
  assert.equal(res.body.success, true);
  assert.ok(database.calls.some(call => call.sql === "COMMIT"));
});

test("information request sends email notification after saving the decision", async () => {
  const database = makeDatabase();
  const sent = [];
  const handler = createMembershipDecisionHandler({
    pool: database.pool,
    sendEmail: async message => {
      sent.push(message);
      return { accepted: true, id: "email-test-id" };
    },
    sendSms: async () => {
      throw new Error("SMS should not be used when email succeeds");
    }
  });

  const { error, res } = await invoke(handler, makeRequest({
    body: { decision: "information_requested", note: "Please provide a clearer proof of address." }
  }));

  assert.equal(error, null);
  assert.equal(res.body.success, true);
  assert.equal(res.body.notificationDelivered, true);
  assert.equal(res.body.notificationChannel, "email");
  assert.equal(sent.length, 1);
  assert.equal(sent[0].to, "applicant@example.test");
  assert.match(sent[0].text, /Please provide a clearer proof of address/);
  assert.ok(database.calls.some(call => call.sql === "COMMIT"));
});

test("information request falls back to SMS when email delivery fails", async () => {
  const database = makeDatabase();
  const sentSms = [];
  const handler = createMembershipDecisionHandler({
    pool: database.pool,
    sendEmail: async () => { throw new Error("email unavailable"); },
    sendSms: async message => {
      sentSms.push(message);
      return { accepted: true, id: "sms-test-id" };
    }
  });

  const { error, res } = await invoke(handler, makeRequest({
    body: { decision: "information_requested", note: "Please update your ID details." }
  }));

  assert.equal(error, null);
  assert.equal(res.body.notificationDelivered, true);
  assert.equal(res.body.notificationChannel, "sms");
  assert.equal(sentSms.length, 1);
});

test("information request reports notification failure without undoing saved status", async () => {
  const database = makeDatabase();
  const handler = createMembershipDecisionHandler({
    pool: database.pool,
    sendEmail: async () => { throw new Error("email unavailable"); },
    sendSms: async () => ({ accepted: false })
  });

  const { error, res } = await invoke(handler, makeRequest({
    body: { decision: "information_requested", note: "Please provide updated details." }
  }));

  assert.equal(error, null);
  assert.equal(res.body.success, true);
  assert.equal(res.body.notificationDelivered, false);
  assert.ok(database.calls.some(call => call.sql === "COMMIT"));
});

test("rejection requires a reason", async () => {
  const database = makeDatabase();
  const handler = createMembershipDecisionHandler({ pool: database.pool });

  const { error } = await invoke(
    handler,
    makeRequest({ body: { decision: "rejected", note: " " } })
  );

  assert.equal(error.code, "DECISION_REASON_REQUIRED");
  assert.equal(database.calls.length, 0);
});
