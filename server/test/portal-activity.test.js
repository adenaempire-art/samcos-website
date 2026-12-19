const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

function createPortal(response) {
  const listeners = {};
  const app = {
    innerHTML: "",
    addEventListener: (name, handler) => { listeners[name] = handler; }
  };
  const modalRoot = { innerHTML: "", addEventListener: () => {} };
  const errors = [];
  const window = {
    SAMCOSAuth: {
      escapeHtml: (value) => String(value ?? "").replace(/[&<>"']/g, (c) => ({
        "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
      })[c]),
      request: async () => response,
      showLogin: () => {},
      showError: (message) => errors.push(message)
    },
    SAMCOSPublicPage: () => {}
  };
  const document = { getElementById: (id) => id === "app" ? app : modalRoot };
  const source = fs.readFileSync(path.join(__dirname, "..", "..", "server-portal.js"), "utf8");
  vm.runInNewContext(source, { document, window, Intl, Date, Number, String, Promise });
  return {
    app,
    errors,
    load: window.SAMCOSServerPortal.load,
    clickSection: (key) => listeners.click({
      target: { closest: (selector) => selector === "[data-server-section]" ? { dataset: { serverSection: key } } : null }
    })
  };
}

function memberResponse(transactions = []) {
  return {
    user: { id: "auth-user-1", email: "member@example.test" },
    profile: { full_name: "Test Member", phone: "08000000000" },
    access: { member: true, staff: false, permissions: [] },
    member: {
      id: "member-1",
      userId: "auth-user-1",
      membershipNumber: "SAM-M-0001",
      membershipType: "ordinary",
      status: "active",
      admissionDate: "2026-01-01",
      fullName: "Test Member",
      phone: "08000000000",
      accounts: [{
        id: "account-1", reference: "ACC-001", type: "Savings",
        currency: "NGN", status: "active", balance: 4000
      }],
      transactions
    },
    staff: null
  };
}

test("Supabase portal handler reads member accounts and posted transactions", () => {
  const source = fs.readFileSync(path.join(__dirname, "..", "supabase-portal.js"), "utf8");
  assert.match(source, /member_account_balances/);
  assert.match(source, /financial_transactions/);
  assert.match(source, /posted_at/);
  assert.match(source, /account_id/);
  assert.match(source, /member_id/);
});

test("account activity renders posted credits and debits from the Supabase response", async () => {
  const portal = createPortal(memberResponse([
    {
      id: "tx-1", reference: "TX-CREDIT-1", accountId: "account-1",
      type: "credit", amount: 5000, currency: "NGN", status: "posted",
      description: "Verified savings deposit", postedAt: "2026-12-01T10:00:00Z"
    },
    {
      id: "tx-2", reference: "TX-DEBIT-1", accountId: "account-1",
      type: "debit", amount: 1000, currency: "NGN", status: "posted",
      description: "Approved withdrawal", postedAt: "2026-12-02T10:00:00Z"
    }
  ]));

  await portal.load();
  portal.clickSection("transactions");

  assert.match(portal.app.innerHTML, /Verified savings deposit/);
  assert.match(portal.app.innerHTML, /TX-CREDIT-1/);
  assert.match(portal.app.innerHTML, /Approved withdrawal/);
  assert.match(portal.app.innerHTML, /TX-DEBIT-1/);
  assert.match(portal.app.innerHTML, /Credit/);
  assert.match(portal.app.innerHTML, /Debit/);
});

test("member dashboard does not display invented balances or pending payment notifications", async () => {
  const response = memberResponse([]);
  response.state = {
    paymentNotifications: [{ reference: "PENDING-ONLY", amount: 999999 }]
  };
  const portal = createPortal(response);

  await portal.load();

  assert.match(portal.app.innerHTML, /My membership/);
  assert.match(portal.app.innerHTML, /Accounts/);
  assert.doesNotMatch(portal.app.innerHTML, /PENDING-ONLY/);
  assert.doesNotMatch(portal.app.innerHTML, /Solar contributions/);
  assert.doesNotMatch(portal.app.innerHTML, /Loan balance/);
});
