const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const server = fs.readFileSync(path.join(__dirname, "..", "index.js"), "utf8");
const portal = fs.readFileSync(path.join(__dirname, "..", "supabase-portal.js"), "utf8");

test("member portal is mounted behind Supabase authentication", () => {
  assert.match(
    server,
    /app\.get\("\/api\/me\/portal",\s*supabaseRuntime\.authenticate,\s*asyncRoute\(createSupabasePortalHandler\(\)\)\)/
  );
});

test("Supabase portal route is mounted before the legacy API transition gate", () => {
  const portalRoute = server.indexOf('app.get("/api/me/portal"');
  const gate = server.indexOf('app.use("/api", createApiTransitionGate())');

  assert.ok(portalRoute >= 0, "Supabase portal route must exist");
  assert.ok(gate > portalRoute, "Portal route must be mounted before the legacy API gate");
});

test("portal access is based on Supabase identity and server-side permissions", () => {
  assert.match(portal, /req\.user\?\.\s*id/);
  assert.match(portal, /req\.supabaseUser/);
  assert.match(portal, /has_samcos_permission/);
  assert.match(portal, /STAFF_PERMISSION_KEYS/);
});

test("member access requires an active member linked by authenticated user ID", () => {
  assert.match(portal, /\.eq\("user_id",\s*userId\)/);
  assert.match(portal, /\.eq\("membership_status",\s*"active"\)/);
});

test("legacy role-based portal handler is not used by the active portal route", () => {
  const portalRoute = server.indexOf('app.get("/api/me/portal"');
  const gate = server.indexOf('app.use("/api", createApiTransitionGate())');
  const route = server.slice(portalRoute, gate);

  assert.match(route, /createSupabasePortalHandler/);
  assert.doesNotMatch(route, /getPortalAccess|req\.auth\.roles/);
});
