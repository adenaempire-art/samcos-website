 "use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const {
  normalizeInvitationEmail, hasPermission, validUuid,
  createStaffInvitationHandler, createStaffRoleAssignmentHandler,
  createStaffRoleRevocationHandler, createStaffAccountStatusHandler,
  createStaffAuditHandler
} = require("../supabase-staff-admin");

const actorId = "11111111-1111-4111-8111-111111111111";
const targetId = "22222222-2222-4222-8222-222222222222";
const roleId = "33333333-3333-4333-8333-333333333333";
const baseReq = (extra = {}) => ({
  user: { id: actorId }, params: { userId: targetId, roleId },
  body: {}, ip: "127.0.0.1",
  supabaseUser: { rpc: async () => ({ data: true, error: null }), from: () => ({}) },
  ...extra
});
function response() {
  return {
    statusCode: 200, headers: {}, body: null,
    status(code) { this.statusCode = code; return this; },
    set(name, value) { this.headers[name] = value; return this; },
    json(value) { this.body = value; return this; }
  };
}
async function invoke(handler, req) {
  const res = response(); let error = null;
  await handler(req, res, value => { error = value; });
  return { res, error };
}
function transactionPool({ role = { id: roleId, name: "Accountant" }, insertRows = [{ user_id: targetId, role_id: roleId }], failAudit = false, deleteRows = [{ user_id: targetId, role_id: roleId }] } = {}) {
  const calls = [];
  const tx = {
    async query(sql, params) {
      calls.push({ sql, params });
      if (sql === "BEGIN" || sql === "COMMIT" || sql === "ROLLBACK") return { rows: [] };
      if (sql.includes("INSERT INTO public.user_roles")) return { rows: insertRows };
      if (sql.includes("DELETE FROM public.user_roles")) return { rows: deleteRows };
      if (sql.includes("INSERT INTO public.audit_logs")) {
        if (failAudit) throw new Error("audit insert failed");
        return { rows: [] };
      }
      return { rows: [] };
    },
    release() { calls.push({ sql: "RELEASE" }); }
  };
  const pool = {
    calls,
    async query(sql, params) {
      calls.push({ sql, params });
      if (sql.includes("SELECT id,name FROM public.roles")) return { rows: role ? [role] : [] };
      if (sql.includes("SELECT r.name FROM public.user_roles")) return { rows: role ? [{ name: role.name }] : [] };
      if (sql.includes("INSERT INTO public.audit_logs")) {
        if (failAudit) throw new Error("audit insert failed");
        return { rows: [] };
      }
      return { rows: [] };
    },
    async connect() { return tx; }
  };
  return pool;
}

test("staff invitation email is normalized", () => {
  assert.equal(normalizeInvitationEmail(" Staff.Member@Example.COM "), "staff.member@example.com");
});
test("invalid staff invitation email is rejected", () => {
  assert.throws(() => normalizeInvitationEmail("not-an-email"), e => e.status === 400 && e.code === "INVALID_EMAIL");
});
test("staff permission checks use the authenticated Supabase client", async () => {
  let received;
  const client = { rpc: async (...args) => { received = args; return { data: true, error: null }; } };
  assert.equal(await hasPermission(client, "staff.manage"), true);
  assert.deepEqual(received, ["has_samcos_permission", { requested_permission: "staff.manage" }]);
});
test("staff permission checks fail closed on RPC errors", async () => {
  const client = { rpc: async () => ({ data: true, error: new Error("database unavailable") }) };
  await assert.rejects(hasPermission(client, "staff.manage"), e => e.status === 503);
});
test("staff role identifiers must be UUIDs", () => {
  assert.equal(validUuid(actorId), true);
  assert.equal(validUuid("not-a-uuid"), false);
});

test("invitation audit failure reports that the invitation was still sent", async () => {
  const pool = { query: async () => { throw new Error("audit unavailable"); } };
  const runtime = { inviteUserByEmail: async email => ({ id: targetId, email }) };
  const handler = createStaffInvitationHandler({ supabaseRuntime: runtime, appOrigin: "http://localhost:3000", pool });
  const { res, error } = await invoke(handler, baseReq({ body: { email: " New.User@example.com " } }));
  assert.equal(error, null);
  assert.equal(res.statusCode, 201);
  assert.equal(res.body.invited, true);
  assert.equal(res.body.auditRecorded, false);
  assert.match(res.body.message, /invitation was sent/i);
});

test("role assignment writes assignment and audit in one transaction", async () => {
  const pool = transactionPool();
  const runtime = { getAuthUserById: async () => ({ id: targetId, email: "staff@example.com" }) };
  const handler = createStaffRoleAssignmentHandler({ pool, supabaseRuntime: runtime });
  const { res, error } = await invoke(handler, baseReq({ body: { roleId } }));
  assert.equal(error, null);
  assert.equal(res.body.assigned, true);
  assert.ok(pool.calls.some(c => c.sql.includes("INSERT INTO public.audit_logs")));
  assert.ok(pool.calls.findIndex(c => c.sql === "BEGIN") < pool.calls.findIndex(c => c.sql.includes("INSERT INTO public.audit_logs")));
  assert.ok(pool.calls.some(c => c.sql === "COMMIT"));
});
test("duplicate role assignment does not create a second audit event", async () => {
  const pool = transactionPool({ insertRows: [] });
  const runtime = { getAuthUserById: async () => ({ id: targetId, email: "staff@example.com" }) };
  const { res, error } = await invoke(createStaffRoleAssignmentHandler({ pool, supabaseRuntime: runtime }), baseReq({ body: { roleId } }));
  assert.equal(error, null);
  assert.equal(res.body.assigned, false);
  assert.equal(pool.calls.some(c => c.sql.includes("INSERT INTO public.audit_logs")), false);
});
test("member role cannot be assigned through staff administration", async () => {
  const pool = transactionPool({ role: { id: roleId, name: "Member" } });
  const runtime = { getAuthUserById: async () => ({ id: targetId }) };
  const { error } = await invoke(createStaffRoleAssignmentHandler({ pool, supabaseRuntime: runtime }), baseReq({ body: { roleId } }));
  assert.equal(error.code, "MEMBER_ROLE_NOT_STAFF_ROLE");
  assert.equal(pool.calls.some(c => c.sql === "BEGIN"), false);
});
test("role assignment rolls back when its audit insert fails", async () => {
  const pool = transactionPool({ failAudit: true });
  const runtime = { getAuthUserById: async () => ({ id: targetId, email: "staff@example.com" }) };
  const { error } = await invoke(createStaffRoleAssignmentHandler({ pool, supabaseRuntime: runtime }), baseReq({ body: { roleId } }));
  assert.match(error.message, /audit insert failed/);
  assert.ok(pool.calls.some(c => c.sql === "ROLLBACK"));
  assert.equal(pool.calls.some(c => c.sql === "COMMIT"), false);
});
test("Super Administrator role cannot be revoked", async () => {
  const pool = transactionPool({ role: { id: roleId, name: "Super Administrator" } });
  const { error } = await invoke(createStaffRoleRevocationHandler({ pool }), baseReq());
  assert.equal(error.code, "SUPER_ADMIN_PROTECTED");
  assert.equal(pool.calls.some(c => c.sql === "BEGIN"), false);
});
test("role revocation writes audit in the same transaction", async () => {
  const pool = transactionPool();
  const { res, error } = await invoke(createStaffRoleRevocationHandler({ pool }), baseReq());
  assert.equal(error, null);
  assert.equal(res.body.revoked, true);
  assert.ok(pool.calls.some(c => c.sql.includes("INSERT INTO public.audit_logs")));
  assert.ok(pool.calls.some(c => c.sql === "COMMIT"));
});
test("role revocation rolls back when audit insert fails", async () => {
  const pool = transactionPool({ failAudit: true });
  const { error } = await invoke(createStaffRoleRevocationHandler({ pool }), baseReq());
  assert.match(error.message, /audit insert failed/);
  assert.ok(pool.calls.some(c => c.sql === "ROLLBACK"));
});
test("ordinary member account cannot be suspended or reactivated", async () => {
  const pool = transactionPool({ role: { id: roleId, name: "Member" } });
  let statusCalls = 0;
  const runtime = { getAuthUserById: async () => ({ id: targetId }), updateAuthUserStatus: async () => { statusCalls++; } };
  const { error } = await invoke(createStaffAccountStatusHandler({ pool, supabaseRuntime: runtime }), baseReq({ body: { active: false } }));
  assert.equal(error.code, "STAFF_ACCOUNT_REQUIRED");
  assert.equal(statusCalls, 0);
});
test("Super Administrator account cannot be suspended", async () => {
  const pool = transactionPool({ role: { id: roleId, name: "Super Administrator" } });
  let statusCalls = 0;
  const runtime = { getAuthUserById: async () => ({ id: targetId }), updateAuthUserStatus: async () => { statusCalls++; } };
  const { error } = await invoke(createStaffAccountStatusHandler({ pool, supabaseRuntime: runtime }), baseReq({ body: { active: false } }));
  assert.equal(error.code, "SUPER_ADMIN_PROTECTED");
  assert.equal(statusCalls, 0);
});
test("staff account status is restored if its audit write fails", async () => {
  const pool = transactionPool({ role: { id: roleId, name: "Accountant" }, failAudit: true });
  const updates = [];
  const runtime = {
    getAuthUserById: async () => ({ id: targetId, bannedUntil: null }),
    updateAuthUserStatus: async (id, active) => { updates.push(active); }
  };
  const { error } = await invoke(createStaffAccountStatusHandler({ pool, supabaseRuntime: runtime }), baseReq({ body: { active: false } }));
  assert.equal(error.code, "STAFF_AUDIT_FAILED_RESTORED");
  assert.deepEqual(updates, [false, true]);
});
test("status audit failure reports uncertainty when restoration also fails", async () => {
  const pool = transactionPool({ role: { id: roleId, name: "Accountant" }, failAudit: true });
  let count = 0;
  const runtime = {
    getAuthUserById: async () => ({ id: targetId, bannedUntil: null }),
    updateAuthUserStatus: async () => { count++; if (count === 2) throw new Error("restore failed"); }
  };
  const { error } = await invoke(createStaffAccountStatusHandler({ pool, supabaseRuntime: runtime }), baseReq({ body: { active: false } }));
  assert.equal(error.code, "STAFF_AUDIT_FAILED_STATUS_UNCERTAIN");
});
test("audit viewer denies users without audit.view", async () => {
  const req = baseReq({ supabaseUser: { rpc: async () => ({ data: false, error: null }), from: () => { throw new Error("must not query"); } } });
  const { error } = await invoke(createStaffAuditHandler(), req);
  assert.equal(error.status, 403);
});
test("audit viewer returns the latest entries to authorized users", async () => {
  const query = {
    select() { return this; }, order() { return this; }, limit() { return Promise.resolve({ data: [{ action: "staff.role.assigned" }], error: null }); }
  };
  const req = baseReq({ supabaseUser: { rpc: async () => ({ data: true, error: null }), from: () => ({ select: query.select.bind(query) }) } });
  const { res, error } = await invoke(createStaffAuditHandler(), req);
  assert.equal(error, null);
  assert.equal(res.body.entries[0].action, "staff.role.assigned");
});

test("member role cannot be revoked through staff administration", async () => {
  const pool = transactionPool({ role: { id: roleId, name: "Member" } });
  const { error } = await invoke(createStaffRoleRevocationHandler({ pool }), baseReq());
  assert.equal(error.code, "MEMBER_ROLE_NOT_STAFF_ROLE");
  assert.equal(pool.calls.some(c => c.sql === "BEGIN"), false);
});
test("staff account status updates and audits an eligible staff account", async () => {
  const pool = transactionPool({ role: { id: roleId, name: "Accountant" } });
  const updates = [];
  const runtime = {
    getAuthUserById: async () => ({ id: targetId, bannedUntil: null }),
    updateAuthUserStatus: async (id, active) => { updates.push({ id, active }); }
  };
  const { res, error } = await invoke(createStaffAccountStatusHandler({ pool, supabaseRuntime: runtime }), baseReq({ body: { active: false } }));
  assert.equal(error, null);
  assert.equal(res.body.changed, true);
  assert.deepEqual(updates, [{ id: targetId, active: false }]);
  assert.ok(pool.calls.some(c => c.sql.includes("INSERT INTO public.audit_logs")));
});

test("role assignment rejects an Auth account that cannot be found", async () => {
  const pool = transactionPool();
  const runtime = { getAuthUserById: async () => null };
  const { error } = await invoke(createStaffRoleAssignmentHandler({ pool, supabaseRuntime: runtime }), baseReq({ body: { roleId } }));
  assert.equal(error.code, "STAFF_ACCOUNT_NOT_FOUND");
  assert.equal(pool.calls.some(c => c.sql === "BEGIN"), false);
});
