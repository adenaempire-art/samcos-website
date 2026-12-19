const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const server = fs.readFileSync(path.join(__dirname, "..", "index.js"), "utf8");
const gateSource = fs.readFileSync(path.join(__dirname, "..", "api-transition-gate.js"), "utf8");

test("HTTP portal route requires Supabase authentication", () => {
  assert.match(
    server,
    /app\.get\("\/api\/me\/portal",\s*supabaseRuntime\.authenticate,\s*asyncRoute\(createSupabasePortalHandler\(\)\)\)/
  );
});

test("legacy API routes remain behind the transition gate", () => {
  const gate = server.indexOf('app.use("/api", createApiTransitionGate())');
  assert.ok(gate >= 0, "Legacy API transition gate must be mounted");

  const inviteRoute = server.indexOf('app.post("/api/admin/invites"');
  if (inviteRoute >= 0) {
    assert.ok(inviteRoute > gate, "Legacy invitation route must remain behind the gate");
  }
});

test("transition gate returns a generic 503 response", () => {
  assert.match(gateSource, /status\(503\)/);
  assert.match(gateSource, /API_TRANSITION_IN_PROGRESS/);
  assert.match(gateSource, /architecture transition/i);
});

test("legacy API gate does not expose internal implementation details", () => {
  assert.match(
    gateSource,
    /return res\.status\(503\)\.json\(\{\s*code:\s*"API_TRANSITION_IN_PROGRESS",\s*error:/s
  );
  assert.doesNotMatch(gateSource, /stack|DATABASE_URL|SUPABASE_SECRET_KEY|password/i);
});
