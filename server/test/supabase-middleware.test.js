const test = require("node:test");
const assert = require("node:assert/strict");

const {
  createSupabaseAuthMiddleware,
  requireSupabasePermission,
  requireSupabaseMfa
} = require("../supabase-middleware");

function createResponse() {
  return {
    statusCode: 200,
    body: null,
    headers: [],
    append(name, value) {
      this.headers.push({ name, value });
      return this;
    },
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

async function invoke(middleware, req = {}) {
  const res = createResponse();
  let nextCalled = false;
  let nextError = null;

  await middleware(
    req,
    res,
    (error) => {
      nextCalled = true;
      nextError = error || null;
    }
  );

  return { req, res, nextCalled, nextError };
}

test("authentication rejects a missing bearer token", async () => {
  let verificationCalled = false;

  const middleware = createSupabaseAuthMiddleware({
    verifyAccessToken: async () => {
      verificationCalled = true;
      return { id: "user-1" };
    },
    createUserClient: () => ({ rpc() {} })
  });

  const result = await invoke(middleware, { headers: {} });

  assert.equal(result.res.statusCode, 401);
  assert.equal(result.nextCalled, false);
  assert.equal(verificationCalled, false);
});

test("authentication rejects malformed authorization headers", async () => {
  const middleware = createSupabaseAuthMiddleware({
    verifyAccessToken: async () => ({ id: "user-1" }),
    createUserClient: () => ({ rpc() {} })
  });

  const result = await invoke(middleware, {
    headers: { authorization: "Basic invalid-token" }
  });

  assert.equal(result.res.statusCode, 401);
  assert.equal(result.nextCalled, false);
});

test("authentication verifies the token and attaches the Supabase identity", async () => {
  const user = {
    id: "auth-user-uuid",
    email: "member@example.com"
  };

  const userClient = { rpc() {} };
  let verifiedToken;
  let clientToken;

  const middleware = createSupabaseAuthMiddleware({
    verifyAccessToken: async (token) => {
      verifiedToken = token;
      return user;
    },
    createUserClient: (token) => {
      clientToken = token;
      return userClient;
    }
  });

  const result = await invoke(middleware, {
    headers: { authorization: "Bearer valid-access-token" }
  });

  assert.equal(result.nextCalled, true);
  assert.equal(result.nextError, null);
  assert.equal(verifiedToken, "valid-access-token");
  assert.equal(clientToken, "valid-access-token");
  assert.equal(result.req.user, user);
  assert.equal(result.req.accessToken, "valid-access-token");
  assert.equal(result.req.supabaseUser, userClient);
  assert.equal(result.req.auth.user_id, "auth-user-uuid");
  assert.equal(result.req.auth.email, "member@example.com");
});

test("authentication rejects an invalid or expired token", async () => {
  const middleware = createSupabaseAuthMiddleware({
    verifyAccessToken: async () => {
      throw new Error("Invalid token");
    },
    createUserClient: () => ({ rpc() {} })
  });

  const result = await invoke(middleware, {
    headers: { authorization: "Bearer expired-token" }
  });

  assert.equal(result.res.statusCode, 401);
  assert.equal(result.nextCalled, false);
});

test("authentication rejects a user without an authoritative UUID", async () => {
  const middleware = createSupabaseAuthMiddleware({
    verifyAccessToken: async () => ({ email: "member@example.com" }),
    createUserClient: () => ({ rpc() {} })
  });

  const result = await invoke(middleware, {
    headers: { authorization: "Bearer valid-token" }
  });

  assert.equal(result.res.statusCode, 401);
  assert.equal(result.nextCalled, false);
});

test("authentication passes user-client initialization errors to Express", async () => {
  const middleware = createSupabaseAuthMiddleware({
    verifyAccessToken: async () => ({ id: "auth-user-uuid" }),
    createUserClient: () => {
      throw new Error("Client initialization failed");
    }
  });

  const result = await invoke(middleware, {
    headers: { authorization: "Bearer valid-token" }
  });

  assert.equal(result.nextCalled, true);
  assert.match(result.nextError.message, /initialization failed/);
});

test("permission middleware calls the authoritative permission RPC", async () => {
  let rpcName;
  let rpcArgs;

  const middleware = requireSupabasePermission("members.view");

  const result = await invoke(middleware, {
    user: { id: "auth-user-uuid" },
    supabaseUser: {
      async rpc(name, args) {
        rpcName = name;
        rpcArgs = args;
        return { data: true, error: null };
      }
    }
  });

  assert.equal(result.nextCalled, true);
  assert.equal(rpcName, "has_samcos_permission");
  assert.deepEqual(rpcArgs, {
    requested_permission: "members.view"
  });
});

test("permission middleware denies users without the permission", async () => {
  const middleware = requireSupabasePermission("finance.verify");

  const result = await invoke(middleware, {
    user: { id: "auth-user-uuid" },
    supabaseUser: {
      async rpc() {
        return { data: false, error: null };
      }
    }
  });

  assert.equal(result.res.statusCode, 403);
  assert.equal(result.nextCalled, false);
});

test("permission middleware fails closed when the RPC returns an error", async () => {
  const middleware = requireSupabasePermission("members.view");

  const result = await invoke(middleware, {
    user: { id: "auth-user-uuid" },
    supabaseUser: {
      async rpc() {
        return {
          data: null,
          error: { message: "Database unavailable" }
        };
      }
    }
  });

  assert.equal(result.res.statusCode, 503);
  assert.equal(result.nextCalled, false);
  assert.doesNotMatch(
    JSON.stringify(result.res.body),
    /Database unavailable/
  );
});

test("permission middleware rejects unauthenticated requests", async () => {
  const middleware = requireSupabasePermission("members.view");
  const result = await invoke(middleware, {});

  assert.equal(result.res.statusCode, 401);
  assert.equal(result.nextCalled, false);
});

test("permission middleware rejects an invalid permission key", () => {
  assert.throws(
    () => requireSupabasePermission(" "),
    /permission key/
  );
});
test("cookie authentication accepts a valid Supabase access cookie", async () => {
  const user = { id: "auth-user-cookie", email: "member@example.com" };
  let verifiedToken;
  let clientToken;

  const middleware = createSupabaseAuthMiddleware({
    verifyAccessToken: async (token) => {
      verifiedToken = token;
      return user;
    },
    createUserClient: (token) => {
      clientToken = token;
      return { rpc() {} };
    }
  });

  const result = await invoke(middleware, {
    headers: {
      cookie: "samcos_supabase_access=cookie-access-token"
    }
  });

  assert.equal(result.nextCalled, true);
  assert.equal(verifiedToken, "cookie-access-token");
  assert.equal(clientToken, "cookie-access-token");
  assert.equal(result.req.auth.user_id, user.id);
});

test("cookie authentication refreshes expired access and rotates both cookies", async () => {
  const user = { id: "auth-user-refreshed", email: "member@example.com" };
  const verifiedTokens = [];
  let refreshTokenUsed;
  let clientToken;

  const middleware = createSupabaseAuthMiddleware({
    verifyAccessToken: async (token) => {
      verifiedTokens.push(token);

      if (token === "expired-access-token") {
        throw new Error("Expired access token");
      }

      if (token === "new-access-token") {
        return user;
      }

      throw new Error("Unexpected token");
    },
    refreshSession: async (refreshToken) => {
      refreshTokenUsed = refreshToken;

      return {
        data: {
          session: {
            access_token: "new-access-token",
            refresh_token: "rotated-refresh-token",
            expires_in: 3600
          }
        },
        error: null
      };
    },
    createUserClient: (token) => {
      clientToken = token;
      return { rpc() {} };
    }
  }, {
    cookieSecure: true,
    cookieMaxAge: 8 * 60 * 60 * 1000
  });

  const result = await invoke(middleware, {
    headers: {
      cookie: "samcos_supabase_access=expired-access-token; samcos_supabase_refresh=original-refresh-token"
    }
  });

  assert.equal(result.nextCalled, true);
  assert.deepEqual(verifiedTokens, [
    "expired-access-token",
    "new-access-token"
  ]);
  assert.equal(refreshTokenUsed, "original-refresh-token");
  assert.equal(clientToken, "new-access-token");
  assert.equal(result.req.auth.user_id, user.id);

  const cookies = result.res.headers.map((item) => item.value);

  assert.equal(cookies.length, 2);
  assert.ok(cookies.some((value) =>
    value.includes("samcos_supabase_access=new-access-token")
  ));
  assert.ok(cookies.some((value) =>
    value.includes("samcos_supabase_refresh=rotated-refresh-token")
  ));
  assert.ok(cookies.every((value) =>
    value.includes("HttpOnly") &&
    value.includes("Secure") &&
    value.includes("Path=/api") &&
    value.includes("SameSite=Strict")
  ));
});

test("cookie authentication clears cookies when refresh fails", async () => {
  const middleware = createSupabaseAuthMiddleware({
    verifyAccessToken: async () => {
      throw new Error("Expired access token");
    },
    refreshSession: async () => ({
      data: { session: null },
      error: new Error("Invalid refresh token")
    }),
    createUserClient: () => ({ rpc() {} })
  });

  const result = await invoke(middleware, {
    headers: {
      cookie: "samcos_supabase_access=expired-access-token; samcos_supabase_refresh=invalid-refresh-token"
    }
  });

  assert.equal(result.res.statusCode, 401);
  assert.equal(result.nextCalled, false);

  const cookies = result.res.headers.map((item) => item.value);

  assert.equal(cookies.length, 2);
  assert.ok(cookies.every((value) => value.includes("Max-Age=0")));
  assert.ok(cookies.every((value) => value.includes("HttpOnly")));
  assert.ok(cookies.some((value) => value.includes("samcos_supabase_access=")));
  assert.ok(cookies.some((value) => value.includes("samcos_supabase_refresh=")));
});

test("MFA middleware allows authenticated staff access at aal1 without assurance verification", async () => {
  let assuranceCalls = 0;

  const result = await invoke(requireSupabaseMfa, {
    user: { id: "staff-user-1" },
    accessToken: "staff-access-token",
    supabaseUser: {
      auth: {
        mfa: {
          getAuthenticatorAssuranceLevel: async () => {
            assuranceCalls++;
            throw new Error("This function must not be called");
          }
        }
      }
    }
  });

  assert.equal(result.nextCalled, true);
  assert.equal(result.res.statusCode, 200);
  assert.equal(assuranceCalls, 0);
});

test("MFA middleware allows authenticated access when MFA verification is unavailable", async () => {
  const result = await invoke(requireSupabaseMfa, {
    user: { id: "staff-user-1" },
    accessToken: "staff-access-token",
    supabaseUser: { auth: {} }
  });

  assert.equal(result.nextCalled, true);
  assert.equal(result.res.statusCode, 200);
});

test("MFA middleware does not fail access when assurance verification would return an error", async () => {
  let assuranceCalls = 0;

  const result = await invoke(requireSupabaseMfa, {
    user: { id: "staff-user-1" },
    accessToken: "staff-access-token",
    supabaseUser: {
      auth: {
        mfa: {
          getAuthenticatorAssuranceLevel: async () => {
            assuranceCalls++;
            return {
              data: null,
              error: new Error("MFA service unavailable")
            };
          }
        }
      }
    }
  });

  assert.equal(result.nextCalled, true);
  assert.equal(result.res.statusCode, 200);
  assert.equal(assuranceCalls, 0);
});
test("MFA middleware rejects requests without authentication", async () => {
  const middleware = requireSupabaseMfa;
  const result = await invoke(middleware, {
    supabaseUser: { auth: {} }
  });

  assert.equal(result.res.statusCode, 401);
  assert.equal(result.res.body.error, "Authentication required.");
  assert.equal(result.nextCalled, false);
});
