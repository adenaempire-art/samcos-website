const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const migration = fs.readFileSync(path.join(__dirname, "..", "migrations", "001_initial.sql"), "utf8");
const sessionInvalidationMigration = fs.readFileSync(
  path.join(__dirname, "..", "migrations", "002_revoke_sessions_on_user_status_change.sql"),
  "utf8"
);
const recoveryContactMigration = fs.readFileSync(
  path.join(__dirname, "..", "migrations", "003_recovery_contacts.sql"),
  "utf8"
);
const passwordRecoveryMigration = fs.readFileSync(
  path.join(__dirname, "..", "migrations", "004_password_recovery.sql"),
  "utf8"
);
const migrationRunner = fs.readFileSync(path.join(__dirname, "..", "migrate.js"), "utf8");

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

test("status-change migration contract targets schema-qualified users, function, and sessions", () => {
  assert.match(sessionInvalidationMigration, /CREATE OR REPLACE FUNCTION public\.revoke_sessions_on_user_status_change\(\)/i);
  assert.match(sessionInvalidationMigration, /CREATE TRIGGER users_status_change_revoke_sessions\s+AFTER UPDATE OF status ON public\.users/i);
  assert.match(sessionInvalidationMigration, /DELETE FROM public\.sessions WHERE user_id = NEW\.id/i);
  assert.match(sessionInvalidationMigration, /EXECUTE FUNCTION public\.revoke_sessions_on_user_status_change\(\)/i);
});

test("migration contract covers invited-to-active session revocation", () => {
  assert.match(sessionInvalidationMigration, /AFTER UPDATE OF status ON public\.users/i);
  assert.match(sessionInvalidationMigration, /OLD\.status IS DISTINCT FROM NEW\.status/i);
  assert.match(sessionInvalidationMigration, /DELETE FROM public\.sessions WHERE user_id = NEW\.id/i);
  assert.match(migration, /status text NOT NULL DEFAULT 'invited' CHECK \(status IN \('invited', 'active', 'disabled'\)\)/);
});

test("migration contract covers active-to-disabled session revocation", () => {
  assert.match(sessionInvalidationMigration, /OLD\.status IS DISTINCT FROM NEW\.status/i);
  assert.match(sessionInvalidationMigration, /DELETE FROM public\.sessions WHERE user_id = NEW\.id/i);
  assert.match(migration, /status text NOT NULL DEFAULT 'invited' CHECK \(status IN \('invited', 'active', 'disabled'\)\)/);
});

test("migration contract covers disabled-to-active session revocation", () => {
  assert.match(sessionInvalidationMigration, /OLD\.status IS DISTINCT FROM NEW\.status/i);
  assert.match(sessionInvalidationMigration, /DELETE FROM public\.sessions WHERE user_id = NEW\.id/i);
  assert.match(migration, /status text NOT NULL DEFAULT 'invited' CHECK \(status IN \('invited', 'active', 'disabled'\)\)/);
});

test("migration contract updates to unrelated user fields do not trigger session deletion", () => {
  assert.match(sessionInvalidationMigration, /AFTER UPDATE OF status ON public\.users/i);
});

test("migration contract scopes session deletion to the user whose status changed", () => {
  assert.match(sessionInvalidationMigration, /DELETE FROM public\.sessions WHERE user_id = NEW\.id/i);
  assert.doesNotMatch(sessionInvalidationMigration, /DELETE FROM public\.sessions\s*;/i);
  assert.match(migration, /CREATE TABLE sessions[\s\S]*?user_id uuid NOT NULL REFERENCES users\(id\)/);
});

test("migration contract makes deletion a no-op when the affected user has no sessions", () => {
  const functionBody = sessionInvalidationMigration.match(/BEGIN([\s\S]*?)RETURN NEW;/i);
  assert.ok(functionBody, "trigger function body must be present");
  assert.match(functionBody[1], /DELETE FROM public\.sessions WHERE user_id = NEW\.id/i);
  assert.doesNotMatch(functionBody[1], /RAISE\s+EXCEPTION|IF\s+NOT\s+FOUND/i);
});

test("migration contract deletes every session belonging to the affected user", () => {
  assert.match(sessionInvalidationMigration, /DELETE FROM public\.sessions WHERE user_id = NEW\.id/i);
  assert.doesNotMatch(sessionInvalidationMigration, /DELETE FROM public\.sessions[\s\S]*?\bLIMIT\b/i);
});

test("migration contract preserves sessions when status is unchanged", () => {
  assert.match(
    sessionInvalidationMigration,
    /IF OLD\.status IS DISTINCT FROM NEW\.status THEN\s+DELETE FROM public\.sessions WHERE user_id = NEW\.id;\s+END IF;/i
  );
});

test("status-change migration contract uses hardened function privileges and search path", () => {
  assert.match(sessionInvalidationMigration, /LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog;/i);
  assert.match(sessionInvalidationMigration, /REVOKE EXECUTE ON FUNCTION public\.revoke_sessions_on_user_status_change\(\) FROM PUBLIC;/i);
});

test("status-change migration contract is applied within the migration transaction", () => {
  assert.match(migrationRunner, /await client\.query\("BEGIN"\)[\s\S]*?await client\.query\("COMMIT"\)/);
  assert.match(migrationRunner, /await client\.query\("ROLLBACK"\)/);
  assert.match(migrationRunner, /await transaction\(async \(client\) => \{\s+await client\.query\(sql\);/);
});

test("recovery migration binds email verification to the exact login email", () => {
  assert.match(recoveryContactMigration, /email_verified_value text/);
  assert.match(recoveryContactMigration, /email_verified_value = email/);
  assert.match(recoveryContactMigration, /OLD\.email IS DISTINCT FROM NEW\.email/);
  assert.match(recoveryContactMigration, /NEW\.email_verified_at := NULL/);
  assert.match(recoveryContactMigration, /NEW\.email_verified_value := NULL/);
  assert.match(recoveryContactMigration, /BEFORE UPDATE OF email ON public\.users/);
});

test("recovery migration enforces globally unique verified phone ownership", () => {
  assert.match(recoveryContactMigration, /CREATE TABLE public\.user_verified_phones/);
  assert.match(recoveryContactMigration, /phone_e164 text NOT NULL UNIQUE/);
  assert.match(recoveryContactMigration, /CHECK \(phone_e164 ~ '\^\[\+\]\[1-9\]\[0-9\]\{7,14\}\$'\)/);
});

test("recovery migration stores challenge digests and limits active challenges", () => {
  assert.match(recoveryContactMigration, /CREATE TABLE public\.pending_recovery_contacts/);
  assert.match(recoveryContactMigration, /CREATE TABLE public\.contact_verification_challenges/);
  assert.match(recoveryContactMigration, /secret_digest text NOT NULL UNIQUE/);
  assert.match(recoveryContactMigration, /contact_value_snapshot text NOT NULL/);
  assert.match(recoveryContactMigration, /one_active_challenge_per_pending_contact/);
  assert.match(recoveryContactMigration, /attempt_count integer NOT NULL DEFAULT 0 CHECK \(attempt_count >= 0\)/);
  assert.match(recoveryContactMigration, /contact_verification_rate_limits/);
  assert.match(recoveryContactMigration, /sessions_user_id_idx/);
  assert.match(recoveryContactMigration, /contact_verification_challenge_matches_pending_contact/);
  assert.match(recoveryContactMigration, /LANGUAGE plpgsql SET search_path = pg_catalog/i);
  assert.match(recoveryContactMigration, /REVOKE EXECUTE ON FUNCTION public\.validate_contact_verification_challenge\(\) FROM PUBLIC/i);
});

test("password recovery migration constrains challenge ownership, state, expiry, and active challenges", () => {
  assert.match(passwordRecoveryMigration, /user_id uuid NOT NULL REFERENCES public\.users\(id\) ON DELETE CASCADE/);
  assert.match(passwordRecoveryMigration, /secret_digest text NOT NULL UNIQUE/);
  assert.match(passwordRecoveryMigration, /state IN \('dispatching', 'accepted', 'failed', 'consumed', 'superseded', 'expired', 'locked'\)/);
  assert.match(passwordRecoveryMigration, /one_active_password_recovery_challenge/);
  assert.match(passwordRecoveryMigration, /CREATE INDEX password_recovery_challenges_expiry_idx/);
  assert.match(passwordRecoveryMigration, /REVOKE ALL ON public\.password_recovery_challenges FROM PUBLIC/);
  assert.match(passwordRecoveryMigration, /GRANT SELECT, INSERT, UPDATE, DELETE ON public\.password_recovery_challenges TO samcos_app/);
  assert.match(migrationRunner, /await transaction\(async \(client\) => \{\s+await client\.query\(sql\);/);
  assert.match(migrationRunner, /await client\.query\("COMMIT"\)/);
});
