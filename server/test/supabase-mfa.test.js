const test = require("node:test");
const assert = require("node:assert/strict");
const { createSupabaseMfaHandlers } = require("../supabase-mfa");

const FACTOR_ID = "12345678-1234-1234-1234-123456789012";
const CHALLENGE_ID = "87654321-4321-4321-4321-210987654321";

function responseMock() {
  return {
    headers: {},
    body: null,
    statusCode: 200,
    set(name, value) {
      this.headers[name] = value;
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

function requestMock(mfa, body = {}) {
  return {
    body,
    accessToken: "existing-access-token",
    supabaseUser: { auth: { mfa } }
  };
}

function verifiedFactor() {
  return { id: FACTOR_ID, status: "verified", friendly_name: "Test authenticator" };
}

function makeHandlers({
  factors = [],
  assurance = { data: { currentLevel: "aal1", nextLevel: "aal2" } },
  verifyResult = {
    data: {
      access_token: "elevated-access-token",
      refresh_token: "elevated-refresh-token",
      expires_in: 3600,
      user: { id: "user-123", email: "staff@example.com" }
    }
  },
  elevatedAssurance = { data: { currentLevel: "aal2", nextLevel: "aal2" } },
  onCookies = () => {},
  onElevatedAssurance = () => {}
} = {}) {
  const calls = { cookies: 0 };

  const mfa = {
    listFactors: async () => ({ data: { totp: factors } }),
    getAuthenticatorAssuranceLevel: async () => assurance,
    enroll: async () => ({
      data: {
        id: FACTOR_ID,
        totp: { secret: "TESTSECRET123", uri: "otpauth://totp/test" }
      }
    }),
    challenge: async () => ({ data: { id: CHALLENGE_ID } }),
    verify: async () => verifyResult,
    unenroll: async () => ({ data: { id: FACTOR_ID } })
  };

  const handlers = createSupabaseMfaHandlers({
    createUserClient(token) {
      assert.equal(token, "elevated-access-token");
      return {
        auth: {
          mfa: {
            getAuthenticatorAssuranceLevel: async () => {
              onElevatedAssurance();
              return elevatedAssurance;
            }
          }
        }
      };
    },
    setAuthCookies(res, access, refresh, age) {
      calls.cookies += 1;
      onCookies();
      res.cookieValues = { access, refresh, age };
    }
  });

  return { handlers, mfa, calls };
}

test("MFA status returns assurance level and verified factors only", async () => {
  const { handlers, mfa } = makeHandlers({
    factors: [
      verifiedFactor(),
      { id: "unfinished-factor", status: "unverified" }
    ]
  });
  const res = responseMock();

  await handlers.status(requestMock(mfa), res);

  assert.equal(res.headers["Cache-Control"], "no-store");
  assert.equal(res.body.currentLevel, "aal1");
  assert.equal(res.body.factors.length, 1);
  assert.equal(res.body.factors[0].id, FACTOR_ID);
});

test("MFA setup enrolls a TOTP factor and creates a challenge", async () => {
  const { handlers, mfa } = makeHandlers();
  const res = responseMock();

  await handlers.setup(requestMock(mfa), res);

  assert.equal(res.body.factorId, FACTOR_ID);
  assert.equal(res.body.challengeId, CHALLENGE_ID);
  assert.equal(res.body.secret, "TESTSECRET123");
  assert.equal(res.headers["Cache-Control"], "no-store");
});

test("MFA setup refuses to replace an existing verified authenticator", async () => {
  const { handlers, mfa } = makeHandlers({ factors: [verifiedFactor()] });
  const res = responseMock();

  await assert.rejects(
    handlers.setup(requestMock(mfa), res),
    { status: 409 }
  );
});

test("MFA challenge rejects a factor that is not verified", async () => {
  const { handlers, mfa } = makeHandlers({
    factors: [{ id: FACTOR_ID, status: "unverified" }]
  });

  await assert.rejects(
    handlers.challenge(requestMock(mfa, { factorId: FACTOR_ID }), responseMock()),
    { status: 404 }
  );
});

test("MFA confirmation rejects malformed six-digit codes", async () => {
  const { handlers, mfa, calls } = makeHandlers({
    factors: [verifiedFactor()]
  });

  await assert.rejects(
    handlers.confirm(
      requestMock(mfa, {
        factorId: FACTOR_ID,
        challengeId: CHALLENGE_ID,
        code: "123"
      }),
      responseMock()
    ),
    { status: 400 }
  );

  assert.equal(calls.cookies, 0);
});

test("MFA confirmation does not set cookies unless the new session reaches AAL2", async () => {
  const { handlers, mfa, calls } = makeHandlers({
    factors: [verifiedFactor()],
    elevatedAssurance: { data: { currentLevel: "aal1", nextLevel: "aal2" } }
  });

  await assert.rejects(
    handlers.confirm(
      requestMock(mfa, {
        factorId: FACTOR_ID,
        challengeId: CHALLENGE_ID,
        code: "123456"
      }),
      responseMock()
    ),
    { status: 403 }
  );

  assert.equal(calls.cookies, 0);
});

test("MFA confirmation sets elevated session cookies only after AAL2 verification", async () => {
  let assuranceVerified = false;

  const { handlers, mfa, calls } = makeHandlers({
    factors: [verifiedFactor()],
    onElevatedAssurance() {
      assuranceVerified = true;
    },
    onCookies() {
      assert.equal(assuranceVerified, true);
    }
  });

  // The mock elevated client returns AAL2 before the cookie callback is invoked.
  const res = responseMock();
  await handlers.confirm(
    requestMock(mfa, {
      factorId: FACTOR_ID,
      challengeId: CHALLENGE_ID,
      code: "123456"
    }),
    res
  );

  assert.equal(assuranceVerified, true);
  assert.equal(calls.cookies, 1);
  assert.equal(res.cookieValues.access, "elevated-access-token");
  assert.equal(res.cookieValues.refresh, "elevated-refresh-token");
  assert.equal(res.body.currentLevel, "aal2");
  assert.equal(res.body.user.id, "user-123");
  assert.equal(res.headers["Cache-Control"], "no-store");
});
