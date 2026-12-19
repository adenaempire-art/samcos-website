ALTER TABLE public.users
  ADD COLUMN email_verified_at timestamptz,
  ADD COLUMN email_verified_value text,
  ADD CONSTRAINT users_email_verification_consistent
    CHECK (
      (email_verified_at IS NULL AND email_verified_value IS NULL) OR
      (email_verified_at IS NOT NULL AND email_verified_value = email)
    );

CREATE OR REPLACE FUNCTION public.invalidate_changed_login_email_verification()
RETURNS trigger AS $$
BEGIN
  IF OLD.email IS DISTINCT FROM NEW.email THEN
    NEW.email_verified_at := NULL;
    NEW.email_verified_value := NULL;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SET search_path = pg_catalog;

REVOKE EXECUTE ON FUNCTION public.invalidate_changed_login_email_verification() FROM PUBLIC;

CREATE TRIGGER users_email_change_invalidate_verification
BEFORE UPDATE OF email ON public.users
FOR EACH ROW
EXECUTE FUNCTION public.invalidate_changed_login_email_verification();

CREATE TABLE public.user_verified_phones (
  user_id uuid PRIMARY KEY REFERENCES public.users(id) ON DELETE CASCADE,
  phone_e164 text NOT NULL UNIQUE,
  verified_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (phone_e164 ~ '^[+][1-9][0-9]{7,14}$')
);

CREATE TABLE public.pending_recovery_contacts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  channel text NOT NULL CHECK (channel IN ('email', 'phone')),
  intent text NOT NULL DEFAULT 'initial_setup' CHECK (intent IN ('initial_setup', 'replacement')),
  contact_value text NOT NULL,
  normalized_value text NOT NULL,
  replaces_value text,
  state text NOT NULL DEFAULT 'pending'
    CHECK (state IN ('pending', 'verified', 'failed', 'expired', 'superseded', 'cancelled')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz,
  CHECK (
    (channel = 'email' AND contact_value = normalized_value) OR
    (channel = 'phone' AND normalized_value ~ '^[+][1-9][0-9]{7,14}$')
  )
);
CREATE UNIQUE INDEX pending_recovery_contact_per_user_channel
  ON public.pending_recovery_contacts(user_id, channel)
  WHERE state = 'pending';
CREATE INDEX pending_recovery_contacts_user_state_idx
  ON public.pending_recovery_contacts(user_id, state);

CREATE TABLE public.contact_verification_challenges (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  pending_contact_id uuid NOT NULL REFERENCES public.pending_recovery_contacts(id) ON DELETE CASCADE,
  channel text NOT NULL CHECK (channel IN ('email', 'phone')),
  contact_value_snapshot text NOT NULL,
  secret_digest text NOT NULL UNIQUE,
  state text NOT NULL DEFAULT 'dispatching'
    CHECK (state IN ('dispatching', 'accepted', 'failed', 'consumed', 'superseded', 'expired', 'locked')),
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  provider_accepted_at timestamptz,
  provider_message_id text,
  attempt_count integer NOT NULL DEFAULT 0 CHECK (attempt_count >= 0),
  consumed_at timestamptz,
  superseded_at timestamptz,
  failed_at timestamptz,
  CHECK (expires_at > created_at),
  CHECK (secret_digest ~ '^[0-9a-f]{64}$'),
  CHECK (state NOT IN ('accepted', 'consumed') OR provider_accepted_at IS NOT NULL),
  CHECK ((state = 'consumed') = (consumed_at IS NOT NULL)),
  CHECK ((state = 'superseded') = (superseded_at IS NOT NULL)),
  CHECK ((state = 'failed') = (failed_at IS NOT NULL))
);

CREATE OR REPLACE FUNCTION public.validate_contact_verification_challenge()
RETURNS trigger AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM public.pending_recovery_contacts p
    WHERE p.id = NEW.pending_contact_id
      AND p.channel = NEW.channel
      AND p.normalized_value = NEW.contact_value_snapshot
      AND p.state = 'pending'
  ) THEN
    RAISE EXCEPTION 'Contact verification challenge does not match a pending contact.';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SET search_path = pg_catalog;

REVOKE EXECUTE ON FUNCTION public.validate_contact_verification_challenge() FROM PUBLIC;

CREATE TRIGGER contact_verification_challenge_matches_pending_contact
BEFORE INSERT OR UPDATE OF pending_contact_id,channel,contact_value_snapshot
ON public.contact_verification_challenges
FOR EACH ROW
EXECUTE FUNCTION public.validate_contact_verification_challenge();
CREATE UNIQUE INDEX one_active_challenge_per_pending_contact
  ON public.contact_verification_challenges(pending_contact_id)
  WHERE state IN ('dispatching', 'accepted');
CREATE INDEX contact_verification_challenges_expiry_idx
  ON public.contact_verification_challenges(expires_at);

CREATE TABLE public.contact_verification_rate_limits (
  bucket_hash text PRIMARY KEY,
  window_started_at timestamptz NOT NULL,
  request_count integer NOT NULL CHECK (request_count > 0),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX sessions_user_id_idx ON public.sessions(user_id);

REVOKE ALL ON public.user_verified_phones FROM PUBLIC;
REVOKE ALL ON public.pending_recovery_contacts FROM PUBLIC;
REVOKE ALL ON public.contact_verification_challenges FROM PUBLIC;
REVOKE ALL ON public.contact_verification_rate_limits FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.invalidate_changed_login_email_verification() FROM PUBLIC;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'samcos_app') THEN
    REVOKE ALL ON public.user_verified_phones FROM samcos_app;
    REVOKE ALL ON public.pending_recovery_contacts FROM samcos_app;
    REVOKE ALL ON public.contact_verification_challenges FROM samcos_app;
    REVOKE ALL ON public.contact_verification_rate_limits FROM samcos_app;
    GRANT SELECT, INSERT, UPDATE, DELETE ON public.user_verified_phones TO samcos_app;
    GRANT SELECT, INSERT, UPDATE, DELETE ON public.pending_recovery_contacts TO samcos_app;
    GRANT SELECT, INSERT, UPDATE, DELETE ON public.contact_verification_challenges TO samcos_app;
    GRANT SELECT, INSERT, UPDATE, DELETE ON public.contact_verification_rate_limits TO samcos_app;
    GRANT EXECUTE ON FUNCTION public.invalidate_changed_login_email_verification() TO samcos_app;
    GRANT EXECUTE ON FUNCTION public.validate_contact_verification_challenge() TO samcos_app;
  END IF;
END;
$$;
