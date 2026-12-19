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
  const window = {
    SAMCOSAuth: {
      escapeHtml: (value) => String(value ?? "").replace(/[&<>"']/g, (c) => ({
        "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
      })[c]),
      request: async () => response,
      showLogin: () => {},
      showError: () => {}
    },
    SAMCOSPublicPage: () => {}
  };
  const document = { getElementById: (id) => id === "app" ? app : modalRoot };
  const source = fs.readFileSync(path.join(__dirname, "..", "..", "server-portal.js"), "utf8");
  vm.runInNewContext(source, { document, window, Intl, Date, Number, String, Promise });

  return {
    app,
    load: window.SAMCOSServerPortal.load,
    selectExperience: (key) => listeners.click({
      target: { closest: (selector) => selector === "[data-server-experience]" ? { dataset: { serverExperience: key } } : null }
    }),
    selectSection: (key) => listeners.click({
      target: { closest: (selector) => selector === "[data-server-section]" ? { dataset: { serverSection: key } } : null }
    })
  };
}

function member() {
  return {
    id: "member-1", userId: "auth-1", membershipNumber: "SAM-M-1",
    membershipType: "ordinary", status: "active", admissionDate: "2026-01-01",
    fullName: "Test Member", phone: "08000000000",
    accounts: [{ id: "account-1", reference: "ACC-1", type: "Savings", currency: "NGN", status: "active", balance: 1500 }],
    transactions: [{
      id: "tx-1", reference: "TX-1", accountId: "account-1",
      type: "credit", amount: 1500, currency: "NGN", status: "posted",
      description: "Posted deposit", postedAt: "2026-12-01T10:00:00Z"
    }]
  };
}

function response({ hasMember = true, hasStaff = false } = {}) {
  return {
    user: { id: "auth-1", email: "test@example.test" },
    profile: { full_name: "Test Member", phone: "08000000000" },
    access: {
      member: hasMember,
      staff: hasStaff,
      permissions: hasStaff ? ["dashboard.view"] : []
    },
    member: hasMember ? member() : null,
    staff: hasStaff ? { permissions: ["dashboard.view", "finance.view"] } : null
  };
}

test("member navigation shows only supported member sections", async () => {
  const portal = createPortal(response());
  await portal.load();

  assert.match(portal.app.innerHTML, /class="portal-mobile-nav" aria-label="Portal sections"/);
  assert.match(portal.app.innerHTML, /data-server-section="membership"[\s\S]*?My membership/);
  assert.match(portal.app.innerHTML, /data-server-section="accounts"[\s\S]*?Accounts/);
  assert.match(portal.app.innerHTML, /data-server-section="transactions"[\s\S]*?Transactions/);
  assert.doesNotMatch(portal.app.innerHTML, /data-server-action="payment"/);
  assert.doesNotMatch(portal.app.innerHTML, /data-server-action="loan"/);
  assert.doesNotMatch(portal.app.innerHTML, /data-server-action="solar-start"/);
});

test("staff navigation exposes only overview and technical access", async () => {
  const portal = createPortal(response({ hasMember: false, hasStaff: true }));
  await portal.load();

  assert.match(portal.app.innerHTML, /Staff portal/);
  assert.match(portal.app.innerHTML, /Technical access/);
  assert.doesNotMatch(portal.app.innerHTML, /data-server-section="loans"/);
  assert.doesNotMatch(portal.app.innerHTML, /data-server-action="invite"/);
  assert.doesNotMatch(portal.app.innerHTML, /Payment verification queue/);
});

test("staff technical access displays server-returned permissions", async () => {
  const portal = createPortal(response({ hasMember: false, hasStaff: true }));
  await portal.load();
  portal.selectSection("technical");

  assert.match(portal.app.innerHTML, /dashboard\.view/);
  assert.match(portal.app.innerHTML, /finance\.view/);
});

test("dual access allows switching between member and staff experiences", async () => {
  const portal = createPortal(response({ hasMember: true, hasStaff: true }));
  await portal.load();

  assert.match(portal.app.innerHTML, /Staff access/);
  assert.match(portal.app.innerHTML, /Member access/);

  portal.selectExperience("member");
  assert.match(portal.app.innerHTML, /My membership/);
  assert.match(portal.app.innerHTML, /ACC-1/);

  portal.selectExperience("technical");
  assert.match(portal.app.innerHTML, /Technical access/);
  assert.doesNotMatch(portal.app.innerHTML, /data-server-action="invite"/);
});

test("member view is not granted by the presence of a member object alone", async () => {
  const result = response({ hasMember: false, hasStaff: true });
  result.member = member();
  const portal = createPortal(result);
  await portal.load();

  assert.match(portal.app.innerHTML, /Staff portal/);
  assert.doesNotMatch(portal.app.innerHTML, /My membership/);
  assert.doesNotMatch(portal.app.innerHTML, /ACC-1/);
});

test("member-only access displays actual account and transaction data", async () => {
  const portal = createPortal(response());
  await portal.load();

  assert.match(portal.app.innerHTML, /SAM-M-1/);
  assert.match(portal.app.innerHTML, /ACC-1/);
  assert.match(portal.app.innerHTML, /Posted deposit/);
  assert.doesNotMatch(portal.app.innerHTML, /payment-notifications/);
});

test("switching experience returns to the overview section", async () => {
  const portal = createPortal(response({ hasMember: true, hasStaff: true }));
  await portal.load();
  portal.selectExperience("member");
  portal.selectSection("transactions");
  assert.match(portal.app.innerHTML, /TX-1/);

  portal.selectExperience("technical");
  assert.match(portal.app.innerHTML, /Staff portal/);
  assert.match(portal.app.innerHTML, /Overview/);

  portal.selectExperience("member");
  assert.match(portal.app.innerHTML, /Recent posted transactions/);
  assert.match(portal.app.innerHTML, /Overview/);
});

test("mobile navigation CSS remains available and responsive", () => {
  const css = fs.readFileSync(path.join(__dirname, "..", "..", "styles.css"), "utf8");
  assert.match(css, /\.portal-mobile-nav\s*\{\s*display:none;/);
  assert.match(css, /@media\s*\(max-width:\s*640px\)/);
  assert.match(css, /\.portal-mobile-nav\s*\{\s*display:flex;/);
  assert.match(css, /\.portal-mobile-link\.active/);
  assert.match(css, /overflow-x:auto/);
});

test("portal renderer uses Supabase access flags and does not trust legacy role arrays", () => {
  const source = fs.readFileSync(path.join(__dirname, "..", "..", "server-portal.js"), "utf8");
  assert.match(source, /portal\?\.access\?\.member/);
  assert.match(source, /portal\?\.access\?\.staff/);
  assert.doesNotMatch(source, /portal\.user\.roles/);
  assert.doesNotMatch(source, /portal\.memberState/);
  assert.doesNotMatch(source, /portal\.state/);
});
