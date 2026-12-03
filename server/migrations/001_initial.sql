CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE IF NOT EXISTS schema_migrations (
  name text PRIMARY KEY,
  applied_at timestamptz NOT NULL DEFAULT now()
);
CREATE SEQUENCE IF NOT EXISTS member_number_seq START WITH 10001;

CREATE TABLE users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email text NOT NULL,
  password_hash text,
  status text NOT NULL DEFAULT 'invited' CHECK (status IN ('invited', 'active', 'disabled')),
  mfa_secret_ciphertext text,
  mfa_enabled_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX users_email_unique ON users (lower(email));

CREATE TABLE roles (
  id smallserial PRIMARY KEY,
  name text NOT NULL UNIQUE CHECK (name IN ('member', 'admin', 'finance', 'loans', 'management'))
);
INSERT INTO roles (name) VALUES ('member'), ('admin'), ('finance'), ('loans'), ('management')
ON CONFLICT (name) DO NOTHING;

CREATE TABLE user_roles (
  user_id uuid NOT NULL REFERENCES users(id),
  role_id smallint NOT NULL REFERENCES roles(id),
  granted_by uuid REFERENCES users(id),
  granted_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, role_id)
);

CREATE TABLE members (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid UNIQUE REFERENCES users(id),
  member_number text UNIQUE,
  full_name text NOT NULL,
  phone text NOT NULL,
  email text NOT NULL,
  profile_ciphertext text,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'active', 'suspended', 'closed')),
  phone_verified_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX members_email_unique ON members (lower(email));

CREATE TABLE membership_applications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  reference text NOT NULL UNIQUE DEFAULT ('SAM-' || upper(substr(encode(gen_random_bytes(8), 'hex'), 1, 12))),
  full_name text NOT NULL,
  email text NOT NULL,
  phone text NOT NULL,
  application_data jsonb NOT NULL DEFAULT '{}',
  application_data_ciphertext text,
  status text NOT NULL DEFAULT 'Submitted' CHECK (status IN ('Submitted', 'Under review', 'Awaiting additional information', 'Approved', 'Rejected')),
  phone_verified_at timestamptz,
  reviewed_by uuid REFERENCES users(id),
  reviewed_at timestamptz,
  decision_note text NOT NULL DEFAULT '',
  member_id uuid UNIQUE REFERENCES members(id),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX one_open_membership_application_per_email ON membership_applications(lower(email))
WHERE status NOT IN ('Approved', 'Rejected');

CREATE TABLE account_invites (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id),
  token_hash text NOT NULL UNIQUE,
  expires_at timestamptz NOT NULL,
  used_at timestamptz,
  created_by uuid REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE sessions (
  token_hash text PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users(id),
  mfa_verified boolean NOT NULL DEFAULT false,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX sessions_expiry_idx ON sessions (expires_at);

CREATE TABLE solar_products (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text NOT NULL UNIQUE,
  name text NOT NULL,
  price numeric(18,2) NOT NULL CHECK (price > 0),
  active boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE solar_goals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  member_id uuid NOT NULL REFERENCES members(id),
  product_id uuid NOT NULL REFERENCES solar_products(id),
  status text NOT NULL DEFAULT 'Active' CHECK (status IN ('Active', 'Completed', 'Cancelled')),
  allocation_status text NOT NULL DEFAULT 'Not requested' CHECK (allocation_status IN ('Not requested', 'Pending management review', 'Approved', 'Rejected', 'Awaiting clarification')),
  delivery_status text NOT NULL DEFAULT 'Not scheduled' CHECK (delivery_status IN ('Not scheduled', 'Scheduled', 'Delivered')),
  installation_status text NOT NULL DEFAULT 'Not scheduled' CHECK (installation_status IN ('Not scheduled', 'Scheduled', 'Installed')),
  allocation_note text NOT NULL DEFAULT '',
  allocation_requested_by uuid REFERENCES users(id),
  allocation_reviewed_by uuid REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX one_active_solar_goal_per_member ON solar_goals(member_id) WHERE status='Active';

CREATE TABLE payment_notifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  reference text NOT NULL UNIQUE DEFAULT ('PAY-' || upper(substr(encode(gen_random_bytes(8), 'hex'), 1, 12))),
  member_id uuid NOT NULL REFERENCES members(id),
  solar_goal_id uuid REFERENCES solar_goals(id),
  category text NOT NULL CHECK (category IN ('Shares', 'Monthly savings', 'Voluntary savings', 'Solar contribution', 'Loan repayment')),
  amount numeric(18,2) NOT NULL CHECK (amount > 0),
  transfer_date date NOT NULL,
  bank_name text NOT NULL,
  bank_reference text NOT NULL,
  evidence_filename text,
  idempotency_key text,
  status text NOT NULL DEFAULT 'Pending' CHECK (status IN ('Pending', 'Awaiting clarification', 'Verified', 'Rejected')),
  verification_note text NOT NULL DEFAULT '',
  cleared_date date,
  verified_by uuid REFERENCES users(id),
  verified_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX payment_idempotency_unique ON payment_notifications (member_id, idempotency_key) WHERE idempotency_key IS NOT NULL;
CREATE UNIQUE INDEX verified_bank_reference_unique ON payment_notifications (lower(btrim(bank_reference))) WHERE status = 'Verified';

CREATE TABLE loan_applications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  reference text NOT NULL UNIQUE DEFAULT ('LOAN-' || upper(substr(encode(gen_random_bytes(8), 'hex'), 1, 12))),
  member_id uuid NOT NULL REFERENCES members(id),
  loan_type text NOT NULL,
  requested_amount numeric(18,2) NOT NULL CHECK (requested_amount > 0),
  term_months integer NOT NULL CHECK (term_months BETWEEN 1 AND 120),
  purpose text NOT NULL,
  guarantor text NOT NULL,
  status text NOT NULL DEFAULT 'Submitted' CHECK (status IN ('Submitted', 'Under review', 'Awaiting additional information', 'Approved', 'Rejected', 'Disbursed')),
  review_note text NOT NULL DEFAULT '',
  reviewed_by uuid REFERENCES users(id),
  reviewed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE loans (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  application_id uuid NOT NULL UNIQUE REFERENCES loan_applications(id),
  member_id uuid NOT NULL REFERENCES members(id),
  principal numeric(18,2) NOT NULL CHECK (principal > 0),
  outstanding numeric(18,2) NOT NULL CHECK (outstanding >= 0),
  disbursed_at timestamptz NOT NULL,
  status text NOT NULL CHECK (status IN ('Active repayment', 'Completed')),
  approved_by uuid NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE withdrawal_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  reference text NOT NULL UNIQUE DEFAULT ('WD-' || upper(substr(encode(gen_random_bytes(8), 'hex'), 1, 12))),
  member_id uuid NOT NULL REFERENCES members(id),
  amount numeric(18,2) NOT NULL CHECK (amount > 0),
  reason text NOT NULL,
  status text NOT NULL DEFAULT 'Pending' CHECK (status IN ('Pending', 'Approved', 'Rejected')),
  review_note text NOT NULL DEFAULT '',
  reviewed_by uuid REFERENCES users(id),
  reviewed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE ledger_accounts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text NOT NULL,
  name text NOT NULL,
  classification text NOT NULL CHECK (classification IN ('asset', 'liability', 'equity', 'income', 'expense')),
  member_id uuid REFERENCES members(id),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX ledger_global_code_unique ON ledger_accounts (code) WHERE member_id IS NULL;
CREATE UNIQUE INDEX ledger_member_code_unique ON ledger_accounts (member_id, code) WHERE member_id IS NOT NULL;

INSERT INTO ledger_accounts (code, name, classification) VALUES
  ('1000', 'Bank clearing', 'asset'),
  ('1200', 'Loans receivable', 'asset'),
  ('2100', 'Member savings payable', 'liability'),
  ('2200', 'Solar contributions payable', 'liability'),
  ('3000', 'Share capital', 'equity')
ON CONFLICT DO NOTHING;

CREATE TABLE journals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  reference text NOT NULL UNIQUE DEFAULT ('JRN-' || upper(substr(encode(gen_random_bytes(8), 'hex'), 1, 12))),
  source_type text NOT NULL,
  source_id uuid NOT NULL,
  description text NOT NULL,
  posted_by uuid NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (source_type, source_id)
);

CREATE TABLE journal_lines (
  id bigserial PRIMARY KEY,
  journal_id uuid NOT NULL REFERENCES journals(id),
  account_id uuid NOT NULL REFERENCES ledger_accounts(id),
  debit numeric(18,2) NOT NULL DEFAULT 0 CHECK (debit >= 0),
  credit numeric(18,2) NOT NULL DEFAULT 0 CHECK (credit >= 0),
  CHECK ((debit > 0 AND credit = 0) OR (credit > 0 AND debit = 0))
);

CREATE TABLE receipts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  reference text NOT NULL UNIQUE DEFAULT ('RCPT-' || upper(substr(encode(gen_random_bytes(8), 'hex'), 1, 12))),
  payment_id uuid NOT NULL UNIQUE REFERENCES payment_notifications(id),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE audit_logs (
  id bigserial PRIMARY KEY,
  actor_id uuid REFERENCES users(id),
  action text NOT NULL,
  record_type text NOT NULL,
  record_id text NOT NULL,
  details jsonb NOT NULL DEFAULT '{}',
  ip_address inet,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX audit_logs_created_idx ON audit_logs (created_at DESC);

CREATE TABLE system_settings (
  key text PRIMARY KEY,
  value jsonb NOT NULL,
  updated_by uuid REFERENCES users(id),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE OR REPLACE FUNCTION prevent_immutable_record_change() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'This record is immutable; use an authorized reversal or adjustment.';
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER audit_logs_no_mutation BEFORE UPDATE OR DELETE ON audit_logs
FOR EACH ROW EXECUTE FUNCTION prevent_immutable_record_change();
CREATE TRIGGER journal_lines_no_mutation BEFORE UPDATE OR DELETE ON journal_lines
FOR EACH ROW EXECUTE FUNCTION prevent_immutable_record_change();
CREATE TRIGGER journals_no_mutation BEFORE UPDATE OR DELETE ON journals
FOR EACH ROW EXECUTE FUNCTION prevent_immutable_record_change();

CREATE OR REPLACE FUNCTION ensure_journal_balanced() RETURNS trigger AS $$
DECLARE
  target_id uuid;
  line_count bigint;
  total_debits numeric(18,2);
  total_credits numeric(18,2);
BEGIN
  IF TG_TABLE_NAME = 'journals' THEN
    target_id := NEW.id;
  ELSIF TG_OP = 'DELETE' THEN
    target_id := OLD.journal_id;
  ELSE
    target_id := NEW.journal_id;
  END IF;
  SELECT count(*), coalesce(sum(debit),0), coalesce(sum(credit),0)
    INTO line_count,total_debits,total_credits FROM journal_lines WHERE journal_id=target_id;
  IF line_count < 2 OR total_debits <= 0 OR total_debits <> total_credits THEN
    RAISE EXCEPTION 'Journal % must have at least two lines and balanced debits and credits.', target_id;
  END IF;
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;
CREATE CONSTRAINT TRIGGER journal_lines_balanced
AFTER INSERT OR UPDATE OR DELETE ON journal_lines
DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION ensure_journal_balanced();
CREATE CONSTRAINT TRIGGER journals_balanced
AFTER INSERT ON journals
DEFERRABLE INITIALLY DEFERRED FOR EACH ROW
EXECUTE FUNCTION ensure_journal_balanced();
