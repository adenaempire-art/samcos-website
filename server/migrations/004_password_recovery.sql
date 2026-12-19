CREATE TABLE public.password_recovery_challenges (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  channel text NOT NULL CHECK (channel IN ('email', 'phone')),
  contact_value_snapshot text NOT NULL,
  secret_digest text NOT NULL UNIQUE CHECK (secret_digest ~ '^[0-9a-f]{64}$'),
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
  CHECK (state NOT IN ('accepted', 'consumed') OR provider_accepted_at IS NOT NULL),
  CHECK ((state = 'consumed') = (consumed_at IS NOT NULL)),
  CHECK ((state = 'superseded') = (superseded_at IS NOT NULL)),
  CHECK ((state = 'failed') = (failed_at IS NOT NULL))
);

CREATE UNIQUE INDEX one_active_password_recovery_challenge
  ON public.password_recovery_challenges(user_id, channel)
  WHERE state IN ('dispatching', 'accepted');
CREATE INDEX password_recovery_challenges_expiry_idx
  ON public.password_recovery_challenges(expires_at);
CREATE INDEX password_recovery_challenges_contact_idx
  ON public.password_recovery_challenges(channel, contact_value_snapshot, created_at DESC)
  WHERE state = 'accepted';

REVOKE ALL ON public.password_recovery_challenges FROM PUBLIC;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'samcos_app') THEN
    REVOKE ALL ON public.password_recovery_challenges FROM samcos_app;
    GRANT SELECT, INSERT, UPDATE, DELETE ON public.password_recovery_challenges TO samcos_app;
  END IF;
END;
$$;
