"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { createMembershipRegistrationHandler } = require("../membership-registration");

test("failed registration deletes Auth identity and cleans profile and roles after archive migration", async () => {
  const calls = [];
  let transactionCount = 0;
  const handler = createMembershipRegistrationHandler({
    signUp: async () => ({ data: { user: { id: "11111111-1111-4111-8111-111111111111", identities: [{}] }, session: null }, error: null }),
    deleteAuthUser: async (id) => calls.push(["auth-delete", id]),
    transaction: async (callback) => {
      transactionCount += 1;
      if (transactionCount === 1) throw new Error("application transaction failed");
      return callback({ query: async (sql, params) => { calls.push(["sql", sql, params]); return { rows: [] }; } });
    }
  });
  const response = { statusCode: 200, body: null, status(code) { this.statusCode = code; return this; }, json(body) { this.body = body; return this; } };
  await handler({ body: { fullName: "Test Person", email: "test@example.com", phone: "+2348000000000", password: "long-test-password-123", dateOfBirth: "1990-01-01", declarationAccepted: true, gender: "Other", occupation: "Tester", nextOfKin: "Test Contact", identificationType: "National ID", identificationNumber: "TEST-123", address: "Test Address" }, ip: "127.0.0.1" }, response);
  assert.equal(response.statusCode, 500);
  assert.deepEqual(calls[0], ["auth-delete", "11111111-1111-4111-8111-111111111111"]);
  assert.match(calls[1][1], /DELETE FROM public\.user_roles/);
  assert.match(calls[2][1], /DELETE FROM public\.profiles/);
});
