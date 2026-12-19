const test = require("node:test");
const assert = require("node:assert/strict");
const { createSupabaseRuntime } = require("../supabase-runtime");

function response() {
  return {
    statusCode: 200,
    body: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(body) {
      this.body = body;
      return this;
    }
  };
}

test("missing Supabase configuration fails closed without crashing", () => {
  const runtime = createSupabaseRuntime({});
  const res = response();

  assert.equal(runtime.configured, false);
  runtime.authenticate({}, res);

  assert.equal(res.statusCode, 503);
  assert.equal(res.body.code, "SUPABASE_AUTH_NOT_CONFIGURED");
});

test("unconfigured permission checks also fail closed", () => {
  const runtime = createSupabaseRuntime({});
  const res = response();

  runtime.requirePermission("members.view")({}, res);

  assert.equal(res.statusCode, 503);
});

test("complete configuration initializes Supabase runtime with test clients", () => {
  const calls = [];
  const fakeClient = {
    auth: {
      getUser: async () => ({
        data: { user: { id: "test-user-id" } },
        error: null
      })
    },
    rpc: async () => ({ data: true, error: null })
  };

  const runtime = createSupabaseRuntime({
    supabaseUrl: "https://example.supabase.co",
    supabasePublishableKey: "test-publishable-key",
    supabaseSecretKey: "test-secret-key"
  }, {
    createClientImpl(url, key, options) {
      calls.push({ url, key, options });
      return fakeClient;
    }
  });

  assert.equal(runtime.configured, true);
  assert.equal(typeof runtime.authenticate, "function");
  assert.equal(typeof runtime.requirePermission, "function");
  assert.equal(calls.length, 1);
  assert.equal(calls[0].key, "test-secret-key");
  assert.equal(calls[0].options.auth.persistSession, false);
});
test("unconfigured runtime rejects Auth administration methods", async () => {
  const runtime = createSupabaseRuntime({});

  await assert.rejects(
    runtime.listAuthUsers(),
    /Supabase is not configured/
  );

  await assert.rejects(
    runtime.inviteUserByEmail("staff@example.test"),
    /Supabase is not configured/
  );
});

test("configured runtime exposes Auth administration methods", async () => {
  const fakeClient = {
    auth: {
      getUser: async () => ({
        data: { user: { id: "test-user-id" } },
        error: null
      }),
      admin: {
        listUsers: async () => ({
          data: { users: [], total: 0 },
          error: null
        }),
        inviteUserByEmail: async (email) => ({
          data: { user: { id: "invited-user-id", email } },
          error: null
        })
      }
    },
    rpc: async () => ({ data: true, error: null })
  };

  const runtime = createSupabaseRuntime({
    supabaseUrl: "https://example.supabase.co",
    supabasePublishableKey: "test-publishable-key",
    supabaseSecretKey: "test-secret-key"
  }, {
    createClientImpl: () => fakeClient
  });

  assert.equal(typeof runtime.listAuthUsers, "function");
  assert.equal(typeof runtime.inviteUserByEmail, "function");

  const users = await runtime.listAuthUsers();
  assert.deepEqual(users, { users: [], total: 0 });
});
