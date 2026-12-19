const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const server = fs.readFileSync(path.join(__dirname, "..", "index.js"), "utf8");

test("solar payment notifications resolve the member before looking up its goal", () => {
  const routeStart = server.indexOf('app.post("/api/member/payment-notifications"');
  const routeEnd = server.indexOf('app.post("/api/admin/payment-notifications/', routeStart);
  assert.ok(routeStart >= 0 && routeEnd > routeStart, "Payment notification route must exist.");

  const route = server.slice(routeStart, routeEnd);
  const memberLookup = route.indexOf("const member = await memberForUser(pool, req.auth.user_id);");
  const solarLookup = route.indexOf('if (category === "Solar contribution")');
  const solarGoalQuery = route.indexOf("WHERE member_id=$1 AND status='Active'", solarLookup);

  assert.ok(memberLookup >= 0, "Payment route must resolve the active member.");
  assert.ok(solarLookup > memberLookup, "Resolve the member before entering the solar branch.");
  assert.ok(solarGoalQuery > solarLookup, "Solar goal lookup must follow the category check.");
});
