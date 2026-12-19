const test = require("node:test");
const assert = require("node:assert/strict");
const { createSupabaseClients } = require("../supabase-auth");

function createMockClient(url, key, options) {
  const adminCalls = [];

  return {
    url,
    key,
    options,
    adminCalls,
    auth: {
      async refreshSession({ refresh_token }) {
        if (refresh_token === "valid-refresh-token") {
          return {
            data: {
              session: {
                access_token: "refreshed-access-token",
                refresh_token: "rotated-refresh-token",
                expires_in: 3600
              },
              user: { id: "auth-user-123", email: "member@example.test" }
            },
            error: null
          };
        }

        return {
          data: { session: null, user: null },
          error: new Error("Invalid refresh token")
        };
      },
      async getUser(token) {
        if (token === "valid-token") {
          return {
            data: { user: { id: "auth-user-123", email: "member@example.test" } },
            error: null
          };
        }

        return {
          data: { user: null },
          error: new Error("Invalid token")
        };
      },
      async updateUser({ password }) {
        if (password === "new-valid-password") {
          return {
            data: { user: { id: "auth-user-123", email: "member@example.test" } },
            error: null
          };
        }
        return {
          data: { user: null },
          error: new Error("Password update failed")
        };
      },
      admin: {
        async listUsers(args) {
          adminCalls.push({ method: "listUsers", args });
          return {
            data: {
              users: [{
                id: "auth-user-456",
                email: "staff@example.test",
                created_at: "2026-12-16T00:00:00.000Z",
                last_sign_in_at: null,
                banned_until: null,
                email_confirmed_at: "2026-12-16T00:00:00.000Z"
              }],
              total: 1
            },
            error: null
          };
        },
        async inviteUserByEmail(email, inviteOptions) {
          adminCalls.push({
            method: "inviteUserByEmail",
            email,
            inviteOptions
          });
          return {
            data: {
              user: {
                id: "auth-user-789",
                email
              }
            },
            error: null
          };
        }
      }
    }
  };
}
test("requires all Supabase server configuration values", () => {
  assert.throws(
    () => createSupabaseClients({
      url: "https://example.supabase.co",
      publishableKey: "public-key"
    }),
    /SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY and SUPABASE_SECRET_KEY/
  );
});

test("rejects non-HTTPS Supabase URLs outside localhost", () => {
  assert.throws(
    () => createSupabaseClients({
      url: "http://example.supabase.co",
      publishableKey: "public-key",
      secretKey: "secret-key"
    }),
    /must use HTTPS/
  );
});

test("creates a server client with the secret key and disabled session persistence", () => {
  const clients = [];

  const result = createSupabaseClients({
    url: "https://example.supabase.co",
    publishableKey: "public-key",
    secretKey: "server-secret-key",
    createClientImpl: (...args) => {
      const client = createMockClient(...args);
      clients.push(client);
      return client;
    }
  });

  assert.equal(clients.length, 1);
  assert.equal(clients[0].key, "server-secret-key");
  assert.equal(clients[0].options.auth.persistSession, false);
  assert.equal(clients[0].options.auth.autoRefreshToken, false);
  assert.equal(typeof result.verifyAccessToken, "function");
});

test("verifies the access token through Supabase Auth", async () => {
  const result = createSupabaseClients({
    url: "https://example.supabase.co",
    publishableKey: "public-key",
    secretKey: "server-secret-key",
    createClientImpl: createMockClient
  });

  const user = await result.verifyAccessToken("valid-token");

  assert.equal(user.id, "auth-user-123");
  assert.equal(user.email, "member@example.test");
});

test("updates a password only after verifying the access token and using a user-scoped client", async () => {
  const clients = [];

  const result = createSupabaseClients({
    url: "https://example.supabase.co",
    publishableKey: "public-key",
    secretKey: "server-secret-key",
    createClientImpl: (...args) => {
      const client = createMockClient(...args);
      clients.push(client);
      return client;
    }
  });

  const user = await result.updatePassword("valid-token", "new-valid-password");

  assert.equal(user.id, "auth-user-123");
  assert.equal(clients.length, 2);
  assert.equal(clients[0].key, "server-secret-key");
  assert.equal(clients[1].key, "public-key");
  assert.equal(
    clients[1].options.global.headers.Authorization,
    "Bearer valid-token"
  );
});

test("rejects password updates with an invalid access token", async () => {
  const result = createSupabaseClients({
    url: "https://example.supabase.co",
    publishableKey: "public-key",
    secretKey: "server-secret-key",
    createClientImpl: createMockClient
  });

  await assert.rejects(
    result.updatePassword("invalid-token", "new-valid-password"),
    /invalid or expired/
  );
});

test("rejects invalid access tokens", async () => {
  const result = createSupabaseClients({
    url: "https://example.supabase.co",
    publishableKey: "public-key",
    secretKey: "server-secret-key",
    createClientImpl: createMockClient
  });

  await assert.rejects(
    result.verifyAccessToken("invalid-token"),
    /invalid or expired/
  );
});

test("creates user-scoped clients with the publishable key and caller token", () => {
  const clients = [];

  const result = createSupabaseClients({
    url: "https://example.supabase.co",
    publishableKey: "public-key",
    secretKey: "server-secret-key",
    createClientImpl: (...args) => {
      const client = createMockClient(...args);
      clients.push(client);
      return client;
    }
  });

  result.createUserClient("member-access-token");

  assert.equal(clients.length, 2);
  assert.equal(clients[1].key, "public-key");
  assert.equal(
    clients[1].options.global.headers.Authorization,
    "Bearer member-access-token"
  );
  assert.equal(clients[1].options.auth.persistSession, false);
  assert.notEqual(clients[1].key, "server-secret-key");
});

test("rejects missing tokens for verification and user-scoped clients", async () => {
  const result = createSupabaseClients({
    url: "https://example.supabase.co",
    publishableKey: "public-key",
    secretKey: "server-secret-key",
    createClientImpl: createMockClient
  });

  await assert.rejects(result.verifyAccessToken(""), /access token is required/);
  assert.throws(
    () => result.createUserClient(""),
    /access token is required/
  );
});

test("refreshes a Supabase session using the publishable key", async () => {
  const clients = [];

  const result = createSupabaseClients({
    url: "https://example.supabase.co",
    publishableKey: "public-key",
    secretKey: "server-secret-key",
    createClientImpl: (...args) => {
      const client = createMockClient(...args);
      clients.push(client);
      return client;
    }
  });

  const response = await result.refreshSession("valid-refresh-token");

  assert.equal(clients.length, 2);
  assert.equal(clients[1].key, "public-key");
  assert.equal(response.data.session.access_token, "refreshed-access-token");
  assert.equal(response.data.session.refresh_token, "rotated-refresh-token");
});

test("rejects missing refresh tokens", async () => {
  const result = createSupabaseClients({
    url: "https://example.supabase.co",
    publishableKey: "public-key",
    secretKey: "server-secret-key",
    createClientImpl: createMockClient
  });

  await assert.rejects(
    result.refreshSession(""),
    /refresh token is required/
  );
});
test("lists Auth users through the admin client and returns limited user fields", async () => {
  const clients = [];

  const result = createSupabaseClients({
    url: "https://example.supabase.co",
    publishableKey: "public-key",
    secretKey: "server-secret-key",
    createClientImpl: (...args) => {
      const client = createMockClient(...args);
      clients.push(client);
      return client;
    }
  });

  const response = await result.listAuthUsers(1, 50);

  assert.equal(clients.length, 1);
  assert.equal(clients[0].key, "server-secret-key");
  assert.deepEqual(clients[0].adminCalls[0], {
    method: "listUsers",
    args: { page: 1, perPage: 50 }
  });
  assert.equal(response.total, 1);
  assert.deepEqual(response.users[0], {
    id: "auth-user-456",
    email: "staff@example.test",
    createdAt: "2026-12-16T00:00:00.000Z",
    lastSignInAt: null,
    bannedUntil: null,
    emailConfirmed: true
  });
});

test("invites a normalized email through mocked Supabase Admin Auth", async () => {
  const clients = [];

  const result = createSupabaseClients({
    url: "https://example.supabase.co",
    publishableKey: "public-key",
    secretKey: "server-secret-key",
    createClientImpl: (...args) => {
      const client = createMockClient(...args);
      clients.push(client);
      return client;
    }
  });

  const invited = await result.inviteUserByEmail(
    "  STAFF@EXAMPLE.TEST ",
    "https://samcos.example.test/accept-invite"
  );

  assert.deepEqual(invited, {
    id: "auth-user-789",
    email: "staff@example.test"
  });
  assert.deepEqual(clients[0].adminCalls[0], {
    method: "inviteUserByEmail",
    email: "staff@example.test",
    inviteOptions: {
      redirectTo: "https://samcos.example.test/accept-invite"
    }
  });
});

test("rejects invalid invitation email addresses before calling Admin Auth", async () => {
  const clients = [];

  const result = createSupabaseClients({
    url: "https://example.supabase.co",
    publishableKey: "public-key",
    secretKey: "server-secret-key",
    createClientImpl: (...args) => {
      const client = createMockClient(...args);
      clients.push(client);
      return client;
    }
  });

  await assert.rejects(
    result.inviteUserByEmail("not-an-email"),
    /valid email address is required/
  );

  assert.equal(clients[0].adminCalls.length, 0);
});
