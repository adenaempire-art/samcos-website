CREATE OR REPLACE FUNCTION public.revoke_sessions_on_user_status_change()
RETURNS trigger AS $$
BEGIN
  IF OLD.status IS DISTINCT FROM NEW.status THEN
    DELETE FROM public.sessions WHERE user_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog;

REVOKE EXECUTE ON FUNCTION public.revoke_sessions_on_user_status_change() FROM PUBLIC;

CREATE TRIGGER users_status_change_revoke_sessions
AFTER UPDATE OF status ON public.users
FOR EACH ROW
EXECUTE FUNCTION public.revoke_sessions_on_user_status_change();
