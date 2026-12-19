const path = require("node:path");
const express = require("express");
const helmet = require("helmet");
const rateLimit = require("express-rate-limit").rateLimit;
const argon2 = require("argon2");
const OTPAuth = require("otpauth");
const { readConfig } = require("./config");
const { pool, transaction } = require("./db");
const { randomToken, tokenHash, encryptSecret, decryptSecret, safeEqual, toNairaDecimal } = require("./security");
const { getPortalAccess } = require("./authorization");
const {
  completeChallenge,
  ensureInitialPendingContacts,
  getRecoveryReadiness,
  resendInitialChallenges
} = require("./recovery-contacts");
const { completePasswordRecovery, requestPasswordRecovery } = require("./password-recovery");
const { createApiTransitionGate } = require("./api-transition-gate");
const { createSupabaseRuntime } = require("./supabase-runtime");
const { createMembershipRegistrationHandler } = require("./membership-registration");
const { createSupabasePortalHandler } = require("./supabase-portal");
const {
  createStaffDirectoryHandler,
  createStaffInvitationHandler,
  createStaffRoleAssignmentHandler,
  createStaffRoleRevocationHandler,
  createStaffAccountStatusHandler,
  createStaffAuditHandler
} = require("./supabase-staff-admin");
const { createMembershipQueueHandler, createMembershipDecisionHandler } = require("./supabase-membership-admin");
const { createSupabaseMfaHandlers } = require("./supabase-mfa");

const config = readConfig();
const supabaseRuntime = createSupabaseRuntime(config);
const app = express();
app.locals.supabaseRuntime = supabaseRuntime;
app.disable("x-powered-by");
if (config.trustProxy) app.set("trust proxy", 1);
app.use(helmet({
  contentSecurityPolicy: {
    useDefaults: false,
    directives: {
      defaultSrc: ["'self'"],
      baseUri: ["'self'"],
      connectSrc: ["'self'"],
      fontSrc: ["'self'", "data:"],
      formAction: ["'self'"],
      frameAncestors: ["'none'"],
      imgSrc: ["'self'", "data:"],
      objectSrc: ["'none'"],
      scriptSrc: ["'self'"],
      styleSrc: ["'self'", "'unsafe-inline'"]
    }
  },
  strictTransportSecurity: config.appOrigin.startsWith("https://")
}));
app.use(express.json({ limit: "64kb", type: "application/json" }));
app.use(rateLimit({ windowMs: 15 * 60 * 1000, limit: 300, standardHeaders: true, legacyHeaders: false }));

const sessionCookie = config.production ? "__Host-samcos_session" : "samcos_session";
const csrfCookie = "samcos_csrf";
const sessionAge = config.sessionTtlHours * 60 * 60 * 1000;
const asyncRoute = (handler) => (req, res, next) => Promise.resolve(handler(req, res, next)).catch(next);

function fail(status, message) {
  const error = new Error(message);
  error.status = status;
  return error;
}

function parseCookies(header = "") {
  return Object.fromEntries(header.split(";").map((part) => {
    const index = part.indexOf("=");
    if (index < 0) return ["", ""];
    try {
      return [part.slice(0, index).trim(), decodeURIComponent(part.slice(index + 1).trim())];
    } catch {
      return ["", ""];
    }
  }).filter(([key]) => key));
}

function setCookie(res, name, value, options = {}) {
  const parts = [`${name}=${encodeURIComponent(value)}`, "Path=/", "SameSite=Strict"];
  if (options.httpOnly !== false) parts.push("HttpOnly");
  if (config.sessionCookieSecure) parts.push("Secure");
  if (options.maxAge) parts.push(`Max-Age=${Math.floor(options.maxAge / 1000)}`);
  res.append("Set-Cookie", parts.join("; "));
}

function clearCookie(res, name) {
  const parts = [`${name}=`, "Path=/", "SameSite=Strict", "Max-Age=0"];
  if (name === sessionCookie) parts.push("HttpOnly");
  if (config.sessionCookieSecure) parts.push("Secure");
  res.append("Set-Cookie", parts.join("; "));
}

function checkOrigin(req) {
  const origin = req.get("origin");
  const expected = config.appOrigin || `${req.protocol}://${req.get("host")}`;
  if (origin && origin !== expected) throw fail(403, "Cross-origin request rejected.");
  if (!origin && req.get("sec-fetch-site") === "cross-site") throw fail(403, "Cross-site request rejected.");
}

function csrf(req, res, next) {
  try {
    checkOrigin(req);
    const cookies = parseCookies(req.headers.cookie);
    const supplied = req.get("x-csrf-token");
    if (!cookies[csrfCookie] || !supplied || !safeEqual(cookies[csrfCookie], supplied)) {
      throw fail(403, "Request security token is missing or expired. Reload and try again.");
    }
    next();
  } catch (error) {
    next(error);
  }
}

function verifySupabaseAccessToken(authHeader, jwtSecret) {
  if (!authHeader || !authHeader.startsWith("Bearer ") || !jwtSecret) return null;
  const token = authHeader.slice(7);
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  const [headerB64, payloadB64, signatureB64] = parts;
  try {
    const crypto = require("node:crypto");
    const expectedSignature = crypto
      .createHmac("sha256", jwtSecret)
      .update(`${headerB64}.${payloadB64}`)
      .digest("base64url");
    if (!crypto.timingSafeEqual(Buffer.from(signatureB64), Buffer.from(expectedSignature))) {
      return null;
    }
    const payload = JSON.parse(Buffer.from(payloadB64, "base64url").toString("utf8"));
    if (payload.exp && Date.now() >= payload.exp * 1000) return null;
    return payload;
  } catch {
    return null;
  }
}

async function authenticate(req, res, next) {
  try {
    const authHeader = req.headers.authorization;
    const supabasePayload = verifySupabaseAccessToken(authHeader, config.supabaseJwtSecret);
    if (supabasePayload) {
      const email = supabasePayload.email;
      const sub = supabasePayload.sub;
      if (!email && !sub) throw fail(401, "Invalid token identity.");
      const result = await pool.query(
        `SELECT u.id AS user_id, u.email, u.status, u.mfa_enabled_at,
                array_agg(r.name) FILTER (WHERE r.name IS NOT NULL) AS roles
           FROM users u
           LEFT JOIN user_roles ur ON ur.user_id=u.id LEFT JOIN roles r ON r.id=ur.role_id
          WHERE lower(u.email)=lower($1) OR u.id::text=$2 GROUP BY u.id, u.email, u.status, u.mfa_enabled_at`,
        [email || "", sub || ""]
      );
      if (!result.rowCount || result.rows[0].status !== "active") throw fail(401, "User account not found or inactive.");
      req.auth = result.rows[0];
      req.auth.roles = req.auth.roles || [];
      req.auth.mfa_verified = false;
      req.sessionTokenHash = null;
      return next();
    }

    const token = parseCookies(req.headers.cookie)[sessionCookie];
    if (!token) throw fail(401, "Please sign in.");
    const result = await pool.query(
      `SELECT s.user_id, s.mfa_verified, s.expires_at, u.email, u.status, u.mfa_enabled_at,
              array_agg(r.name) FILTER (WHERE r.name IS NOT NULL) AS roles
         FROM sessions s JOIN users u ON u.id=s.user_id
         LEFT JOIN user_roles ur ON ur.user_id=u.id LEFT JOIN roles r ON r.id=ur.role_id
        WHERE s.token_hash=$1 AND s.expires_at>now() GROUP BY s.user_id,s.mfa_verified,s.expires_at,u.email,u.status,u.mfa_enabled_at`,
      [tokenHash(token)]
    );
    if (!result.rowCount || result.rows[0].status !== "active") throw fail(401, "Session expired. Please sign in again.");
    req.auth = result.rows[0];
    req.auth.roles = req.auth.roles || [];
    req.sessionTokenHash = tokenHash(token);
    pool.query("UPDATE sessions SET last_seen_at=now() WHERE token_hash=$1", [req.sessionTokenHash]).catch((error) => {
      console.error("Could not update session activity.", error.message);
    });
    next();
  } catch (error) {
    next(error);
  }
}

function requireRoles(...roles) {
  return (req, res, next) => {
    const allowed = roles.some((role) => req.auth.roles.includes(role));
    if (!allowed) return next(fail(403, "Your account is not permitted to perform this action."));
    next();
  };
}
function validEmail(value) {
  const email = String(value || "").trim().toLowerCase();
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw fail(400, "Enter a valid email address.");
  return email;
}

function requiredText(value, label, max = 500) {
  const text = String(value ?? "").trim();
  if (!text || text.length > max) throw fail(400, `${label} is required and must be at most ${max} characters.`);
  return text;
}

function verifyTotp(secret, token) {
  const totp = new OTPAuth.TOTP({ issuer: "SAMCOS", label: "SAMCOS account", algorithm: "SHA1", digits: 6, period: 30, secret });
  return totp.validate({ token: String(token || ""), window: 1 }) !== null;
}

async function createSession(userId, mfaVerified, expectedCredentials) {
  const token = randomToken();
  await transaction(async (client) => {
    const user = await client.query(
      `SELECT password_hash,mfa_secret_ciphertext,mfa_enabled_at,status
       FROM users WHERE id=$1 FOR UPDATE`,
      [userId]
    );
    if (!user.rowCount || user.rows[0].status !== "active" ||
        user.rows[0].password_hash !== expectedCredentials.passwordHash ||
        user.rows[0].mfa_secret_ciphertext !== expectedCredentials.mfaSecretCiphertext ||
        String(user.rows[0].mfa_enabled_at || "") !== String(expectedCredentials.mfaEnabledAt || "")) {
      throw fail(401, "Email or password is incorrect.");
    }
    await client.query(
      "INSERT INTO sessions(token_hash,user_id,mfa_verified,expires_at) VALUES($1,$2,$3,now()+($4::text||' hours')::interval)",
      [tokenHash(token), userId, mfaVerified, config.sessionTtlHours]
    );
  });
  return token;
}

async function audit(client, req, actor, action, type, id, details = {}) {
  await client.query(
    "INSERT INTO audit_logs(actor_id,action,record_type,record_id,details,ip_address) VALUES($1,$2,$3,$4,$5,$6)",
    [actor || null, action, type, String(id), JSON.stringify(details), req.ip || null]
  );
}

async function ledgerAccount(client, code, name, classification, memberId = null) {
  const result = await client.query(
    `INSERT INTO ledger_accounts(code,name,classification,member_id) VALUES($1,$2,$3,$4)
     ON CONFLICT DO NOTHING RETURNING id`,
    [code, name, classification, memberId]
  );
  if (result.rowCount) return result.rows[0].id;
  const existing = await client.query(
    "SELECT id FROM ledger_accounts WHERE code=$1 AND member_id IS NOT DISTINCT FROM $2",
    [code, memberId]
  );
  if (!existing.rowCount) throw fail(500, "Ledger account setup is incomplete.");
  return existing.rows[0].id;
}

async function postJournal(client, req, actor, sourceType, sourceId, description, lines) {
  const totalDebits = lines.reduce((sum, line) => sum + BigInt(line.debitCents || 0), 0n);
  const totalCredits = lines.reduce((sum, line) => sum + BigInt(line.creditCents || 0), 0n);
  if (totalDebits <= 0n || totalDebits !== totalCredits) throw fail(500, "Ledger journal is not balanced.");
  const journal = await client.query(
    "INSERT INTO journals(source_type,source_id,description,posted_by) VALUES($1,$2,$3,$4) RETURNING id",
    [sourceType, sourceId, description, actor]
  );
  for (const line of lines) {
    const toDecimal = (cents) => (BigInt(cents || 0) / 100n).toString() + "." + String(BigInt(cents || 0) % 100n).padStart(2, "0");
    await client.query(
      "INSERT INTO journal_lines(journal_id,account_id,debit,credit) VALUES($1,$2,$3,$4)",
      [journal.rows[0].id, line.accountId, toDecimal(line.debitCents), toDecimal(line.creditCents)]
    );
  }
  await audit(client, req, actor, "Ledger journal posted", "journal", journal.rows[0].id, { sourceType, sourceId });
  return journal.rows[0].id;
}

async function memberForUser(client, userId, lock = false) {
  const result = await client.query(
    `SELECT id,user_id,member_number,full_name,email,phone,status FROM members WHERE user_id=$1${lock ? " FOR UPDATE" : ""}`,
    [userId]
  );
  if (!result.rowCount || result.rows[0].status !== "active") throw fail(403, "An active membership is required.");
  return result.rows[0];
}

app.get("/api/health", asyncRoute(async (req, res) => {
  await pool.query("SELECT 1");
  res.json({ status: "ok" });
}));

app.post(
  "/api/auth/membership-applications",
  asyncRoute(createMembershipRegistrationHandler({
    signUp: supabaseRuntime.signUp,
    deleteAuthUser: supabaseRuntime.deleteAuthUser,
    transaction,
    checkOrigin
  }))
);

// Supabase-native authentication endpoints. Register before the legacy API
// transition gate; old SQL-session handlers below remain inaccessible.
const SUPABASE_ACCESS_COOKIE = "samcos_supabase_access";
const SUPABASE_REFRESH_COOKIE = "samcos_supabase_refresh";

function setSupabaseAuthCookie(res, name, value, maxAge) {
  const parts = [`${name}=${encodeURIComponent(value)}`, "Path=/api", "SameSite=Strict", "HttpOnly"];
  if (config.sessionCookieSecure) parts.push("Secure");
  if (Number.isFinite(maxAge) && maxAge > 0) parts.push(`Max-Age=${Math.floor(maxAge / 1000)}`);
  res.append("Set-Cookie", parts.join("; "));
}

function clearSupabaseAuthCookies(res) {
  for (const name of [SUPABASE_ACCESS_COOKIE, SUPABASE_REFRESH_COOKIE]) {
    const parts = [`${name}=`, "Path=/api", "SameSite=Strict", "HttpOnly", "Max-Age=0"];
    if (config.sessionCookieSecure) parts.push("Secure");
    res.append("Set-Cookie", parts.join("; "));
  }
}

const supabaseLoginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: true,
  legacyHeaders: false
});

const supabasePasswordResetLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 5,
  standardHeaders: true,
  legacyHeaders: false
});

const supabaseMfaLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: true,
  legacyHeaders: false
});

app.get("/api/auth/csrf", (req, res) => {
  checkOrigin(req);
  const token = randomToken(24);
  setCookie(res, csrfCookie, token, { httpOnly: false, maxAge: sessionAge });
  res.set("Cache-Control", "no-store").json({ csrfToken: token });
});

app.post("/api/auth/login", csrf, supabaseLoginLimiter, asyncRoute(async (req, res) => {
  if (!supabaseRuntime.configured) throw fail(503, "Authentication services are not configured.");
  const email = validEmail(req.body.email);
  const password = String(req.body.password || "");
  if (!password || password.length > 128) throw fail(400, "Enter your email address and password.");

  const result = await supabaseRuntime.signIn(email, password);
  const session = result?.data?.session;
  const user = result?.data?.user || session?.user;
  if (result?.error || !session?.access_token || !session?.refresh_token || !user?.id) {
    if (result?.error) {
      console.warn("[SAMCOS AUTH DIAGNOSTIC]", {
        name: result.error.name || "unknown",
        code: result.error.code || "unavailable",
        status: result.error.status || "unavailable"
      });
    } else {
      console.warn("[SAMCOS AUTH DIAGNOSTIC] Missing session or user data.");
    }
    throw fail(401, "Email or password is incorrect.");
  }

  const accessAge = Number.isFinite(session.expires_in)
    ? Math.max(1000, session.expires_in * 1000)
    : sessionAge;
  setSupabaseAuthCookie(res, SUPABASE_ACCESS_COOKIE, session.access_token, accessAge);
  setSupabaseAuthCookie(res, SUPABASE_REFRESH_COOKIE, session.refresh_token, sessionAge);
  res.set("Cache-Control", "no-store").json({ user: { id: user.id, email: user.email || email } });
}));

app.post("/api/auth/password-reset/complete", csrf, supabasePasswordResetLimiter, asyncRoute(async (req, res) => {
  if (!supabaseRuntime.configured) {
    throw fail(503, "Authentication services are not configured.");
  }

  const accessToken = String(req.body?.accessToken || "");
  const password = String(req.body?.password || "");

  if (!accessToken || accessToken.length > 8192) {
    throw fail(400, "The password reset link is invalid or expired. Request a new link.");
  }
  if (password.length < 12 || password.length > 128) {
    throw fail(400, "Choose a password between 12 and 128 characters.");
  }

  try {
    await supabaseRuntime.updatePassword(accessToken, password);
  } catch {
    throw fail(400, "The password reset link is invalid or expired. Request a new link.");
  }

  res.set("Cache-Control", "no-store").json({ success: true });
}));


const supabaseMfaHandlers = createSupabaseMfaHandlers({
  createUserClient: supabaseRuntime.createUserClient || (() => {
    throw fail(503, "Staff MFA verification is temporarily unavailable.");
  }),
  setAuthCookies(res, accessToken, refreshToken, accessAge) {
    setSupabaseAuthCookie(
      res,
      SUPABASE_ACCESS_COOKIE,
      accessToken,
      accessAge || sessionAge
    );
    setSupabaseAuthCookie(
      res,
      SUPABASE_REFRESH_COOKIE,
      refreshToken,
      sessionAge
    );
  }
});

app.get(
  "/api/auth/mfa/status",
  supabaseRuntime.authenticate,
  supabaseRuntime.requirePermission("dashboard.view"),
  asyncRoute(supabaseMfaHandlers.status)
);

app.post(
  "/api/auth/mfa/setup",
  csrf,
  supabaseMfaLimiter,
  supabaseRuntime.authenticate,
  supabaseRuntime.requirePermission("dashboard.view"),
  asyncRoute(supabaseMfaHandlers.setup)
);

app.post(
  "/api/auth/mfa/challenge",
  csrf,
  supabaseMfaLimiter,
  supabaseRuntime.authenticate,
  supabaseRuntime.requirePermission("dashboard.view"),
  asyncRoute(supabaseMfaHandlers.challenge)
);

app.post(
  "/api/auth/mfa/confirm",
  csrf,
  supabaseMfaLimiter,
  supabaseRuntime.authenticate,
  supabaseRuntime.requirePermission("dashboard.view"),
  asyncRoute(supabaseMfaHandlers.confirm)
);

app.get("/api/auth/session", supabaseRuntime.authenticate, (req, res) => {
  res.set("Cache-Control", "no-store").json({
    user: { id: req.auth.user_id, email: req.auth.email }
  });
});

app.post("/api/auth/logout", csrf, supabaseRuntime.authenticate, (req, res) => {
  clearSupabaseAuthCookies(res);
  clearCookie(res, csrfCookie);
  res.set("Cache-Control", "no-store").status(204).end();
});

// Supabase-native, read-only portal. Keep this route before the legacy API transition gate.
app.get("/api/me/portal", supabaseRuntime.authenticate, asyncRoute(createSupabasePortalHandler()));
// Supabase-native staff administration. No role assignment or permission mutation routes.

app.get(
  "/api/admin/staff",
  supabaseRuntime.authenticate,
  asyncRoute(createStaffDirectoryHandler({ supabaseRuntime }))
);

app.get(
  "/api/admin/staff/audit",
  supabaseRuntime.authenticate,
  asyncRoute(createStaffAuditHandler())
);

app.post(
  "/api/admin/staff/invitations",
  csrf,
  supabaseRuntime.authenticate,
  asyncRoute(createStaffInvitationHandler({
    supabaseRuntime,
    appOrigin: config.appOrigin,
    pool
  }))
);

app.post(
  "/api/admin/staff/:userId/roles",
  csrf,
  supabaseRuntime.authenticate,
  asyncRoute(createStaffRoleAssignmentHandler({ pool, supabaseRuntime }))
);

app.delete(
  "/api/admin/staff/:userId/roles/:roleId",
  csrf,
  supabaseRuntime.authenticate,
  asyncRoute(createStaffRoleRevocationHandler({ pool, supabaseRuntime }))
);

app.post(
  "/api/admin/staff/:userId/status",
  csrf,
  supabaseRuntime.authenticate,
  asyncRoute(createStaffAccountStatusHandler({ pool, supabaseRuntime }))
);


app.get(
  "/api/admin/membership-applications",
  supabaseRuntime.authenticate,
  asyncRoute(createMembershipQueueHandler())
);
app.post(
  "/api/admin/membership-applications/:id/decision",
  csrf,
  supabaseRuntime.authenticate,
  asyncRoute(createMembershipDecisionHandler({ pool }))
);

app.use("/api", createApiTransitionGate());

app.post("/api/admin/invites", csrf, authenticate, requireRoles("admin"), asyncRoute(async (req, res) => {
  const email = validEmail(req.body.email);
  const role = String(req.body.role || "");
  if (!["finance", "loans", "management", "member"].includes(role)) throw fail(400, "Choose an allowed invitation role.");
  const token = randomToken();
  const invitation = await transaction(async (client) => {
    const user = await client.query("INSERT INTO users(email,status) VALUES($1,'invited') RETURNING id", [email]);
    await client.query("INSERT INTO user_roles(user_id,role_id,granted_by) SELECT $1,id,$2 FROM roles WHERE name=$3", [user.rows[0].id, req.auth.user_id, role]);
    const result = await client.query(
      "INSERT INTO account_invites(user_id,token_hash,expires_at,created_by) VALUES($1,$2,now()+interval '48 hours',$3) RETURNING expires_at",
      [user.rows[0].id, tokenHash(token), req.auth.user_id]
    );
    await audit(client, req, req.auth.user_id, "Account invitation created", "user", user.rows[0].id, { role });
    return { userId: user.rows[0].id, expiresAt: result.rows[0].expires_at };
  });
  res.status(201).json({ ...invitation, invitationToken: token, delivery: "Copy this token once and deliver it through an approved secure channel." });
}));

app.post("/api/member/payment-notifications", csrf, authenticate, requireRoles("member"), asyncRoute(async (req, res) => {
  const amount = toNairaDecimal(req.body.amount);
  const category = String(req.body.category || "");
  if (!["Shares", "Monthly savings", "Voluntary savings", "Solar contribution", "Loan repayment"].includes(category)) throw fail(400, "Choose a valid payment category.");
  if (category === "Loan repayment") throw fail(409, "Loan repayments are disabled until approved repayment terms and installment allocation are configured.");
  const transferDate = String(req.body.transferDate || "");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(transferDate)) throw fail(400, "Enter a valid transfer date.");
  const bank = requiredText(req.body.bank, "Bank name", 120);
  const bankReference = requiredText(req.body.bankReference, "Bank reference", 160);
  let solarGoalId = null;
  const idempotencyKey = req.get("idempotency-key") || null;
  if (idempotencyKey && (idempotencyKey.length > 120 || !/^[a-zA-Z0-9._:-]+$/.test(idempotencyKey))) throw fail(400, "Invalid idempotency key.");
  const member = await memberForUser(pool, req.auth.user_id);
  if (category === "Solar contribution") {
    const goal = await pool.query("SELECT id FROM solar_goals WHERE member_id=$1 AND status='Active' ORDER BY created_at DESC LIMIT 1", [member.id]);
    if (!goal.rowCount) throw fail(409, "Start an approved solar savings goal before notifying a contribution.");
    solarGoalId = goal.rows[0].id;
  }
  const result = await transaction(async (client) => {
    const inserted = await client.query(
      `INSERT INTO payment_notifications(member_id,solar_goal_id,category,amount,transfer_date,bank_name,bank_reference,idempotency_key)
       VALUES($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT (member_id,idempotency_key) WHERE idempotency_key IS NOT NULL
       DO NOTHING RETURNING id,reference,status,created_at,category,amount,transfer_date,bank_name,bank_reference`,
      [member.id, solarGoalId, category, amount, transferDate, bank, bankReference, idempotencyKey]
    );
    if (inserted.rowCount) {
      await audit(client, req, req.auth.user_id, "Payment notification submitted", "payment_notification", inserted.rows[0].id);
      return inserted;
    }
    const previous = await client.query(
      "SELECT id,reference,status,created_at,category,amount,transfer_date,bank_name,bank_reference,solar_goal_id FROM payment_notifications WHERE member_id=$1 AND idempotency_key=$2",
      [member.id, idempotencyKey]
    );
    const prior = previous.rows[0];
    if (!prior || prior.category !== category || prior.amount !== amount || prior.transfer_date !== transferDate ||
        prior.solar_goal_id !== solarGoalId ||
        prior.bank_name !== bank || prior.bank_reference !== bankReference) {
      throw fail(409, "That idempotency key was already used for a different payment notification.");
    }
    return previous;
  });
  res.status(201).json({ payment: result.rows[0] });
}));

app.post("/api/admin/payment-notifications/:id/verification", csrf, authenticate, requireRoles("finance"), asyncRoute(async (req, res) => {
  const decision = String(req.body.decision || "");
  const note = String(req.body.note || "").trim().slice(0, 1000);
  const clearedDate = String(req.body.clearedDate || "");
  if (!["Verified", "Awaiting clarification", "Rejected"].includes(decision)) throw fail(400, "Choose a valid verification decision.");
  if (decision !== "Verified" && !note) throw fail(400, "A reason is required.");
  if (decision === "Verified" && !/^\d{4}-\d{2}-\d{2}$/.test(clearedDate)) throw fail(400, "Record the date funds cleared.");
  const payment = await transaction(async (client) => {
    const result = await client.query("SELECT * FROM payment_notifications WHERE id=$1 FOR UPDATE", [req.params.id]);
    if (!result.rowCount) throw fail(404, "Payment notification not found.");
    const item = result.rows[0];
    if (!["Pending", "Awaiting clarification"].includes(item.status)) throw fail(409, "This payment has already been processed.");
    if (decision === "Verified") {
      const member = await memberForUser(client, (await client.query("SELECT user_id FROM members WHERE id=$1", [item.member_id])).rows[0].user_id, true);
      if (member.user_id === req.auth.user_id) throw fail(403, "A different authorized officer must verify this payment.");
      if (item.category === "Solar contribution") {
        const goal = await client.query(
          `SELECT g.status,p.price,
            coalesce((SELECT sum(other.amount) FROM payment_notifications other
              WHERE other.solar_goal_id=g.id AND other.status='Verified'),0) AS verified
           FROM solar_goals g JOIN solar_products p ON p.id=g.product_id
           WHERE g.id=$1 AND g.member_id=$2 FOR UPDATE`,
          [item.solar_goal_id, member.id]
        );
        if (!goal.rowCount || goal.rows[0].status !== "Active") throw fail(409, "This solar goal is no longer active.");
        if (Number(goal.rows[0].verified) + Number(item.amount) > Number(goal.rows[0].price)) throw fail(409, "This contribution exceeds the package's remaining amount.");
      }
      const code = item.category === "Shares" ? "3000" :
        ["Monthly savings", "Voluntary savings"].includes(item.category) ? "2100" :
        item.category === "Solar contribution" ? "2200" : "1200";
      if (item.category === "Loan repayment") {
        const balance = await client.query(
          `SELECT coalesce(sum(jl.debit-jl.credit),0) AS balance FROM journal_lines jl
           JOIN ledger_accounts la ON la.id=jl.account_id WHERE la.member_id=$1 AND la.code='1200'`,
          [member.id]
        );
        if (Number(balance.rows[0].balance) < Number(item.amount)) throw fail(409, "Repayment exceeds the member's outstanding loan balance.");
      }
      const globalAccount = await ledgerAccount(client, "1000", "Bank clearing", "asset");
      const memberAccount = await ledgerAccount(client, code, code === "3000" ? "Share capital" : code === "2100" ? "Member savings payable" : code === "2200" ? "Solar contributions payable" : "Loans receivable", code === "3000" ? "equity" : code === "1200" ? "asset" : "liability", member.id);
      const cents = BigInt(item.amount.replace(".", "")); // numeric(18,2) is returned as a decimal string.
      const creditCents = code === "1200" ? cents : cents;
      await postJournal(client, req, req.auth.user_id, "payment", item.id, `Verified ${item.category} payment`, [
        { accountId: globalAccount, debitCents: cents },
        { accountId: memberAccount, creditCents }
      ]);
      const receipt = await client.query("INSERT INTO receipts(payment_id) VALUES($1) RETURNING reference", [item.id]);
      const updated = await client.query(
        `UPDATE payment_notifications SET status='Verified',cleared_date=$1,verified_by=$2,verified_at=now(),verification_note=$3
         WHERE id=$4 RETURNING id,reference,status,cleared_date,amount,category`,
        [clearedDate, req.auth.user_id, note, item.id]
      );
      await audit(client, req, req.auth.user_id, "Payment verified", "payment_notification", item.id, { receipt: receipt.rows[0].reference });
      return { ...updated.rows[0], receipt: receipt.rows[0].reference };
    }
    const updated = await client.query(
      "UPDATE payment_notifications SET status=$1,verification_note=$2,verified_by=$3,verified_at=now() WHERE id=$4 RETURNING id,reference,status",
      [decision, note, req.auth.user_id, item.id]
    );
    await audit(client, req, req.auth.user_id, `Payment ${decision.toLowerCase()}`, "payment_notification", item.id, { note });
    return updated.rows[0];
  });
  res.json({ payment });
}));

app.post("/api/member/withdrawal-requests", csrf, authenticate, requireRoles("member"), asyncRoute(async (req, res) => {
  const amount = toNairaDecimal(req.body.amount);
  const reason = requiredText(req.body.reason, "Reason", 1000);
  const request = await transaction(async (client) => {
    const member = await memberForUser(client, req.auth.user_id, true);
    const balance = await client.query(
      `SELECT coalesce(sum(jl.credit-jl.debit),0) AS balance FROM journal_lines jl JOIN ledger_accounts la ON la.id=jl.account_id
       WHERE la.member_id=$1 AND la.code='2100'`,
      [member.id]
    );
    const pending = await client.query("SELECT coalesce(sum(amount),0) AS amount FROM withdrawal_requests WHERE member_id=$1 AND status='Pending'", [member.id]);
    if (Number(amount) + Number(pending.rows[0].amount) > Number(balance.rows[0].balance)) throw fail(409, "Requested amount exceeds available savings.");
    const result = await client.query("INSERT INTO withdrawal_requests(member_id,amount,reason) VALUES($1,$2,$3) RETURNING *", [member.id, amount, reason]);
    await audit(client, req, req.auth.user_id, "Savings withdrawal requested", "withdrawal_request", result.rows[0].id);
    return result.rows[0];
  });
  res.status(201).json({ request });
}));

app.post("/api/admin/withdrawal-requests/:id/decision", csrf, authenticate, requireRoles("finance"), asyncRoute(async (req, res) => {
  const decision = String(req.body.decision || "");
  const note = requiredText(req.body.note, "Decision reason", 1000);
  if (!["Approved", "Rejected"].includes(decision)) throw fail(400, "Choose approve or reject.");
  const request = await transaction(async (client) => {
    const result = await client.query("SELECT * FROM withdrawal_requests WHERE id=$1 FOR UPDATE", [req.params.id]);
    if (!result.rowCount) throw fail(404, "Withdrawal request not found.");
    const item = result.rows[0];
    if (item.status !== "Pending") throw fail(409, "This withdrawal was already processed.");
    if (decision === "Approved") {
      const member = await client.query("SELECT id,user_id FROM members WHERE id=$1 FOR UPDATE", [item.member_id]);
      if (member.rows[0].user_id === req.auth.user_id) throw fail(403, "A different authorized officer must approve this withdrawal.");
      const balance = await client.query("SELECT coalesce(sum(jl.credit-jl.debit),0) AS balance FROM journal_lines jl JOIN ledger_accounts la ON la.id=jl.account_id WHERE la.member_id=$1 AND la.code='2100'", [item.member_id]);
      if (Number(balance.rows[0].balance) < Number(item.amount)) throw fail(409, "Available savings changed; this request cannot be approved.");
      const memberAccount = await ledgerAccount(client, "2100", "Member savings payable", "liability", item.member_id);
      const bankAccount = await ledgerAccount(client, "1000", "Bank clearing", "asset");
      const cents = BigInt(item.amount.replace(".", ""));
      await postJournal(client, req, req.auth.user_id, "withdrawal", item.id, "Approved member savings withdrawal", [
        { accountId: memberAccount, debitCents: cents },
        { accountId: bankAccount, creditCents: cents }
      ]);
    }
    const updated = await client.query("UPDATE withdrawal_requests SET status=$1,review_note=$2,reviewed_by=$3,reviewed_at=now() WHERE id=$4 RETURNING *", [decision, note, req.auth.user_id, item.id]);
    await audit(client, req, req.auth.user_id, `Savings withdrawal ${decision.toLowerCase()}`, "withdrawal_request", item.id, { note });
    return updated.rows[0];
  });
  res.json({ request });
}));

app.post("/api/member/loan-applications", csrf, authenticate, requireRoles("member"), asyncRoute(async (req, res) => {
  const amount = toNairaDecimal(req.body.amount);
  const term = Number(req.body.termMonths);
  if (!Number.isInteger(term) || term < 1 || term > 120) throw fail(400, "Repayment period must be 1 to 120 months.");
  const loanType = requiredText(req.body.type, "Loan type", 120);
  const purpose = requiredText(req.body.purpose, "Purpose", 2000);
  const guarantor = requiredText(req.body.guarantor, "Guarantor", 250);
  const member = await memberForUser(pool, req.auth.user_id);
  const result = await pool.query(
    `INSERT INTO loan_applications(member_id,loan_type,requested_amount,term_months,purpose,guarantor)
     VALUES($1,$2,$3,$4,$5,$6) RETURNING id,reference,status,created_at`,
    [member.id, loanType, amount, term, purpose, guarantor]
  );
  await pool.query(
    "INSERT INTO audit_logs(actor_id,action,record_type,record_id) VALUES($1,'Loan application submitted','loan_application',$2)",
    [req.auth.user_id, result.rows[0].id]
  );
  res.status(201).json({ application: result.rows[0] });
}));

app.post("/api/admin/loan-applications/:id/assessment", csrf, authenticate, requireRoles("loans"), asyncRoute(async (req, res) => {
  const decision = String(req.body.decision || "");
  const note = String(req.body.note || "").trim().slice(0, 1000);
  if (!["Under review", "Awaiting additional information", "Rejected", "Approved"].includes(decision)) throw fail(400, "Choose a valid review decision.");
  if (["Awaiting additional information", "Rejected"].includes(decision) && !note) throw fail(400, "A reason is required.");
  const result = await transaction(async (client) => {
    const current = await client.query("SELECT * FROM loan_applications WHERE id=$1 FOR UPDATE", [req.params.id]);
    if (!current.rowCount) throw fail(404, "Loan application not found.");
    if (!["Submitted", "Under review", "Awaiting additional information"].includes(current.rows[0].status)) throw fail(409, "This loan application is already final.");
    if (decision === "Approved" && current.rows[0].status !== "Under review") throw fail(409, "Assess the application before approval.");
    if (decision === "Approved") throw fail(409, "Loan approval is disabled until SAMCOS configures an approved loan product, charges and repayment schedule.");
    const updated = await client.query("UPDATE loan_applications SET status=$1,review_note=$2,reviewed_by=$3,reviewed_at=now() WHERE id=$4 RETURNING *", [decision, note, req.auth.user_id, req.params.id]);
    await audit(client, req, req.auth.user_id, `Loan ${decision.toLowerCase()}`, "loan_application", req.params.id, { note });
    return updated.rows[0];
  });
  res.json({ application: result });
}));

app.post("/api/admin/loan-applications/:id/disbursement", csrf, authenticate, requireRoles("loans"), asyncRoute(async (req, res) => {
  const disbursedAt = String(req.body.disbursedAt || "");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(disbursedAt)) throw fail(400, "Record a valid disbursement date.");
  const loan = await transaction(async (client) => {
    const result = await client.query("SELECT * FROM loan_applications WHERE id=$1 FOR UPDATE", [req.params.id]);
    if (!result.rowCount) throw fail(404, "Loan application not found.");
    const application = result.rows[0];
    if (application.status !== "Approved") throw fail(409, "Only an approved loan can be disbursed.");
    if (application.reviewed_by === req.auth.user_id) throw fail(403, "A different authorized officer must disburse an approved loan.");
    const row = await client.query(
      "INSERT INTO loans(application_id,member_id,principal,outstanding,disbursed_at,status,approved_by) VALUES($1,$2,$3,$3,$4,'Active repayment',$5) RETURNING *",
      [application.id, application.member_id, application.requested_amount, disbursedAt, application.reviewed_by]
    );
    const loanAccount = await ledgerAccount(client, "1200", "Loans receivable", "asset", application.member_id);
    const bankAccount = await ledgerAccount(client, "1000", "Bank clearing", "asset");
    const cents = BigInt(application.requested_amount.replace(".", ""));
    await postJournal(client, req, req.auth.user_id, "loan_disbursement", row.rows[0].id, "Loan disbursement", [
      { accountId: loanAccount, debitCents: cents },
      { accountId: bankAccount, creditCents: cents }
    ]);
    await client.query("UPDATE loan_applications SET status='Disbursed' WHERE id=$1", [application.id]);
    await audit(client, req, req.auth.user_id, "Loan disbursed", "loan", row.rows[0].id);
    return row.rows[0];
  });
  res.status(201).json({ loan });
}));

app.get("/api/solar-products", asyncRoute(async (req, res) => {
  const result = await pool.query("SELECT id,code,name,price FROM solar_products WHERE active=true ORDER BY name");
  res.json({ products: result.rows });
}));

app.post("/api/admin/solar-products", csrf, authenticate, requireRoles("management"), asyncRoute(async (req, res) => {
  const code = requiredText(req.body.code, "Product code", 40);
  const name = requiredText(req.body.name, "Product name", 160);
  const price = toNairaDecimal(req.body.price);
  const result = await pool.query("INSERT INTO solar_products(code,name,price,active) VALUES($1,$2,$3,$4) RETURNING *", [code, name, price, req.body.active === true]);
  await pool.query("INSERT INTO audit_logs(actor_id,action,record_type,record_id) VALUES($1,'Solar product configured','solar_product',$2)", [req.auth.user_id, result.rows[0].id]);
  res.status(201).json({ product: result.rows[0] });
}));

app.post("/api/member/solar-goals", csrf, authenticate, requireRoles("member"), asyncRoute(async (req, res) => {
  const member = await memberForUser(pool, req.auth.user_id);
  const result = await transaction(async (client) => {
    const product = await client.query("SELECT id FROM solar_products WHERE id=$1 AND active=true", [req.body.productId]);
    if (!product.rowCount) throw fail(400, "Choose a currently approved solar product.");
    const existing = await client.query("SELECT id FROM solar_goals WHERE member_id=$1 AND status='Active' FOR UPDATE", [member.id]);
    if (existing.rowCount) throw fail(409, "You already have an active solar goal.");
    return client.query("INSERT INTO solar_goals(member_id,product_id) VALUES($1,$2) RETURNING *", [member.id, product.rows[0].id]);
  });
  res.status(201).json({ goal: result.rows[0] });
}));

app.post("/api/member/solar-goals/:id/allocation-requests", csrf, authenticate, requireRoles("member"), asyncRoute(async (req, res) => {
  const member = await memberForUser(pool, req.auth.user_id);
  const goal = await transaction(async (client) => {
    const result = await client.query(
      `SELECT g.*,p.price FROM solar_goals g JOIN solar_products p ON p.id=g.product_id
        WHERE g.id=$1 AND g.member_id=$2 FOR UPDATE`,
      [req.params.id, member.id]
    );
    if (!result.rowCount) throw fail(404, "Solar goal not found.");
    const item = result.rows[0];
    if (item.allocation_status !== "Not requested" || item.status !== "Active") throw fail(409, "This solar goal cannot request allocation.");
    const contributions = await client.query(
      `SELECT coalesce(sum(amount),0) AS total FROM payment_notifications
      WHERE solar_goal_id=$1 AND category='Solar contribution' AND status='Verified'`,
      [item.id]
    );
    if (Number(contributions.rows[0].total) < Number(item.price)) throw fail(409, "Full verified funding is required before requesting equipment.");
    const updated = await client.query("UPDATE solar_goals SET allocation_status='Pending management review',allocation_requested_by=$1 WHERE id=$2 RETURNING *", [req.auth.user_id, item.id]);
    await audit(client, req, req.auth.user_id, "Solar allocation requested", "solar_goal", item.id);
    return updated.rows[0];
  });
  res.json({ goal });
}));

app.post("/api/admin/solar-goals/:id/decision", csrf, authenticate, requireRoles("management"), asyncRoute(async (req, res) => {
  const decision = String(req.body.decision || "");
  const note = String(req.body.note || "").trim().slice(0, 1000);
  if (!["Approved", "Rejected", "Awaiting clarification"].includes(decision)) throw fail(400, "Choose a valid allocation decision.");
  if (decision !== "Approved" && !note) throw fail(400, "A reason is required.");
  const result = await transaction(async (client) => {
    const goal = await client.query("SELECT * FROM solar_goals WHERE id=$1 FOR UPDATE", [req.params.id]);
    if (!goal.rowCount || goal.rows[0].allocation_status !== "Pending management review") throw fail(409, "Solar request is not awaiting review.");
    if (goal.rows[0].allocation_requested_by === req.auth.user_id) throw fail(403, "A different authorized manager must review this solar request.");
    if (decision === "Approved") {
      const funded = await client.query(
        `SELECT coalesce(sum(p.amount),0) AS total,sp.price FROM solar_goals g
         JOIN solar_products sp ON sp.id=g.product_id LEFT JOIN payment_notifications p
           ON p.solar_goal_id=g.id AND p.category='Solar contribution' AND p.status='Verified'
         WHERE g.id=$1 GROUP BY sp.price`, [req.params.id]
      );
      if (Number(funded.rows[0].total) < Number(funded.rows[0].price)) throw fail(409, "Full verified funding is required for approval.");
    }
    const updated = await client.query("UPDATE solar_goals SET allocation_status=$1,allocation_note=$2,allocation_reviewed_by=$3 WHERE id=$4 RETURNING *", [decision, note, req.auth.user_id, req.params.id]);
    await audit(client, req, req.auth.user_id, `Solar allocation ${decision.toLowerCase()}`, "solar_goal", req.params.id, { note });
    return updated.rows[0];
  });
  res.json({ goal: result });
}));

app.post("/api/admin/solar-goals/:id/tracking", csrf, authenticate, requireRoles("management"), asyncRoute(async (req, res) => {
  const delivery = String(req.body.deliveryStatus || "");
  const installation = String(req.body.installationStatus || "");
  const result = await transaction(async (client) => {
    const goal = await client.query("SELECT * FROM solar_goals WHERE id=$1 FOR UPDATE", [req.params.id]);
    if (!goal.rowCount || goal.rows[0].allocation_status !== "Approved") throw fail(409, "Management must approve allocation before tracking.");
    const item = goal.rows[0];
    if (item.status === "Completed" && (item.delivery_status !== delivery || item.installation_status !== installation)) throw fail(409, "Completed installation records cannot be changed.");
    if (delivery !== item.delivery_status && (item.delivery_status === "Delivered" || !["Scheduled", "Delivered"].includes(delivery))) throw fail(400, "Delivery status cannot move backwards.");
    if (installation !== item.installation_status && (item.installation_status === "Installed" || !["Scheduled", "Installed"].includes(installation))) throw fail(400, "Installation status cannot move backwards.");
    if (installation === "Installed" && delivery !== "Delivered") throw fail(400, "Record delivery before installation.");
    const status = installation === "Installed" && delivery === "Delivered" ? "Completed" : item.status;
    const updated = await client.query("UPDATE solar_goals SET delivery_status=$1,installation_status=$2,status=$3 WHERE id=$4 RETURNING *", [delivery, installation, status, item.id]);
    await audit(client, req, req.auth.user_id, "Solar tracking updated", "solar_goal", item.id, { delivery, installation });
    return updated.rows[0];
  });
  res.json({ goal: result });
}));

app.use("/api", (req, res, next) => next(fail(404, "API route not found.")));

if (process.env.SERVE_STATIC !== "false") {
  const staticRoot = path.join(__dirname, "..", "dist");
  app.use(express.static(staticRoot, { index: "index.html", etag: true, maxAge: config.production ? "1h" : 0 }));
  app.get("*", (req, res, next) => {
    if (req.path.startsWith("/api/")) return next();
    res.sendFile(path.join(staticRoot, "index.html"));
  });
}

app.use((error, req, res, next) => {
  if (res.headersSent) return next(error);
  if (error.code === "23505") return res.status(409).json({ error: "This value conflicts with an existing record." });
  if (error.code === "22P02") return res.status(400).json({ error: "The submitted identifier or value is invalid." });
  const status = Number(error.status) || 500;
  if (status >= 500) console.error("API request failed.", { method: req.method, path: req.path, error: error.message });
  res.status(status).json({ error: status >= 500 ? "The request could not be completed." : error.message });
});

if (require.main === module) {
  const server = app.listen(config.port, "0.0.0.0", () => console.log(`SAMCOS API listening on port ${config.port}`));
  const shutdown = () => server.close(async () => { await pool.end(); process.exit(0); });
  process.on("SIGTERM", shutdown);
  process.on("SIGINT", shutdown);
}

module.exports = { app, pool, supabaseRuntime };
