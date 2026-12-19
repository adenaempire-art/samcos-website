const test = require("node:test");
const assert = require("node:assert/strict");
const { createApiTransitionGate } = require("../api-transition-gate");

test("legacy API transition gate returns HTTP 503", () => {
  let statusCode;
  let responseBody;

  const response = {
    status(code) {
      statusCode = code;
      return this;
    },
    json(body) {
      responseBody = body;
      return this;
    }
  };

  createApiTransitionGate()({ path: "/auth/login", method: "POST" }, response);

  assert.equal(statusCode, 503);
  assert.equal(responseBody.code, "API_TRANSITION_IN_PROGRESS");
  assert.match(responseBody.error, /architecture transition/i);
});

test("legacy API transition gate does not disclose internal details", () => {
  let responseBody;

  const response = {
    status() {
      return this;
    },
    json(body) {
      responseBody = body;
      return this;
    }
  };

  createApiTransitionGate()({ path: "/me/portal" }, response);

  assert.deepEqual(Object.keys(responseBody).sort(), ["code", "error"]);
});