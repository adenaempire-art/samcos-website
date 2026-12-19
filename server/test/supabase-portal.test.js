const test = require("node:test");
const assert = require("node:assert/strict");
const { STAFF_PERMISSION_KEYS, createSupabasePortalHandler } = require("../supabase-portal");

function createClient({ permissions = [], member = null, profile = null, accounts = [], transactions = [], permissionError = null } = {}) {
  const calls = [];
  const client = {
    async rpc(name, args) {
      calls.push({ type: "rpc", name, args });
      if (permissionError) return { data: null, error: permissionError };
      return { data: permissions.includes(args.requested_permission), error: null };
    },
    from(table) {
      const query = { table, filters: [], selected: "", sort: null, limitValue: null };
      const builder = {
        select(columns) { query.selected = columns; return builder; },
        eq(column, value) { query.filters.push(["eq", column, value]); return builder; },
        in(column, value) { query.filters.push(["in", column, value]); return builder; },
        not(column, operator, value) { query.filters.push(["not", column, operator, value]); return builder; },
        order(column, options) { query.sort = [column, options]; return builder; },
        limit(value) { query.limitValue = value; return builder; },
        async maybeSingle() {
          calls.push(query);
          return { data: table === "profiles" ? profile : member, error: null };
        },
        then(resolve, reject) {
          calls.push(query);
          const data = table === "member_account_balances" ? accounts : transactions;
          return Promise.resolve({ data, error: null }).then(resolve, reject);
        }
      };
      return builder;
    }
  };
  return { client, calls };
}

function response() {
  return {
    headers: {}, body: null, statusCode: 200,
    set(name, value) { this.headers[name] = value; return this; },
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; }
  };
}

async function invoke(client) {
  const res = response();
  let nextError = null;
  await createSupabasePortalHandler()(
    { user: { id: "auth-uuid-1", email: "person@example.com" }, supabaseUser: client },
    res,
    (error) => { nextError = error || null; }
  );
  return { res, nextError };
}

test("staff permissions are checked against the fixed SAMCOS permission allowlist", async () => {
  const { client, calls } = createClient({ permissions: ["dashboard.view", "finance.view"] });
  const result = await invoke(client);
  assert.equal(result.nextError, null);
  assert.equal(result.res.body.access.staff, true);
  assert.deepEqual(result.res.body.staff.permissions, ["dashboard.view", "finance.view"]);
  assert.equal(calls.filter((call) => call.type === "rpc").length, STAFF_PERMISSION_KEYS.length);
  assert.ok(calls.every((call) => call.type !== "rpc" || call.name === "has_samcos_permission"));
});

test("member portal loads only the authenticated user's active linked member and owned accounts", async () => {
  const member = { id: "member-1", user_id: "auth-uuid-1", membership_number: "SAM-M-2026-000001", membership_type: "ordinary", membership_status: "active", admission_date: "2026-01-01" };
  const { client, calls } = createClient({
    member,
    profile: { id: "auth-uuid-1", full_name: "Test Member", phone: "08000000000" },
    accounts: [{ account_id: "account-1", account_reference: "ACC-1", account_type: "regular_savings", currency: "NGN", account_status: "active", total_credits: 100, total_debits: 20, current_balance: 80 }],
    transactions: [{ id: "tx-1", transaction_reference: "TX-1", account_id: "account-1", transaction_type: "credit", amount: 100, currency: "NGN", status: "posted", description: "Deposit", posted_at: "2026-01-02" }]
  });
  const result = await invoke(client);
  assert.equal(result.nextError, null);
  assert.equal(result.res.body.access.member, true);
  assert.equal(result.res.body.member.membershipNumber, "SAM-M-2026-000001");
  assert.equal(result.res.body.member.accounts[0].balance, 80);
  assert.deepEqual(calls.find((call) => call.table === "members").filters, [
    ["eq", "user_id", "auth-uuid-1"], ["eq", "membership_status", "active"]
  ]);
  assert.deepEqual(calls.find((call) => call.table === "member_account_balances").filters, [["eq", "member_id", "member-1"]]);
  assert.deepEqual(calls.find((call) => call.table === "financial_transactions").filters[0], ["in", "account_id", ["account-1"]]);
  assert.equal(result.res.headers["Cache-Control"], "no-store");
});

test("dual member and staff access are returned separately", async () => {
  const { client } = createClient({
    permissions: ["dashboard.view", "members.view"],
    member: { id: "member-1", user_id: "auth-uuid-1", membership_number: "M-1", membership_status: "active" }
  });
  const result = await invoke(client);
  assert.equal(result.res.body.access.member, true);
  assert.equal(result.res.body.access.staff, true);
  assert.equal(result.res.body.member.id, "member-1");
  assert.ok(result.res.body.staff.permissions.includes("members.view"));
});

test("inactive or unlinked users without staff dashboard permission are denied", async () => {
  const { client } = createClient({ member: null });
  const result = await invoke(client);
  assert.equal(result.nextError.status, 403);
  assert.equal(result.nextError.code, "PORTAL_ACCESS_DENIED");
});

test("permission RPC errors fail closed", async () => {
  const { client } = createClient({ permissionError: { message: "database unavailable" } });
  const result = await invoke(client);
  assert.equal(result.nextError.status, 503);
  assert.equal(result.nextError.code, "PERMISSION_CHECK_UNAVAILABLE");
});
