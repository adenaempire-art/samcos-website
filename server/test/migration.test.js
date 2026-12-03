const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const migration = fs.readFileSync(path.join(__dirname, "..", "migrations", "001_initial.sql"), "utf8");

test("database migration defines role, session, and encrypted profile storage", () => {
  for (const fragment of [
    "CREATE TABLE users",
    "CREATE TABLE user_roles",
    "CREATE TABLE sessions",
    "mfa_secret_ciphertext",
    "application_data_ciphertext",
    "profile_ciphertext",
    "CREATE TABLE members"
  ]) assert.ok(migration.includes(fragment), `Missing migration item: ${fragment}`);
});

test("indexes are created only after their referenced tables", () => {
  for (const [table, index] of [
    ["CREATE TABLE membership_applications", "CREATE UNIQUE INDEX one_open_membership_application_per_email"],
    ["CREATE TABLE solar_goals", "CREATE UNIQUE INDEX one_active_solar_goal_per_member"]
  ]) {
    assert.ok(migration.indexOf(table) >= 0, `Missing ${table}`);
    assert.ok(migration.indexOf(index) > migration.indexOf(table), `${index} must follow its table`);
  }
});

test("financial migration prevents duplicate references and unbalanced journal entries", () => {
  assert.match(migration, /verified_bank_reference_unique[\s\S]*?WHERE status = 'Verified'/);
  assert.match(migration, /CREATE CONSTRAINT TRIGGER journal_lines_balanced/);
  assert.match(migration, /total_debits <> total_credits/);
  assert.match(migration, /journal_lines_no_mutation/);
  assert.match(migration, /audit_logs_no_mutation/);
});
