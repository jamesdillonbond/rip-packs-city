-- 2026-12-23 ~5:55 PM PT (Claude Code cloud; same audit pass and same class as
-- 20261224013703_audit_20261223_revoke_direct_writes_on_server_written_tables). user_profiles carried INSERT / UPDATE /
-- DELETE for `authenticated` with own-row policies, while every app write goes through the service role (nine files,
-- all supabaseAdmin) or a service-only SECURITY DEFINER function. A signed-in member could PATCH their own row with
-- no filter (EXPLAIN as the role, never executed: allowed) and set `username` or `topshot_username` to another
-- member's handle. lib/concierge/identity.ts reads that row as the caller's identity for accounts with no allow_list
-- row, so the concierge would then show them that member's feedback status (get_my_feedback_status) and log their
-- conversations under that member's name. Nobody had: no user_profiles.username is shared with a different account's
-- profile_bio handle (checked before applying).
--
-- No SELECT grant or read policy existed for either role and none is added.
--
-- REVERT:
--   GRANT INSERT, UPDATE, DELETE ON public.user_profiles TO authenticated;
--   CREATE POLICY user_profiles_auth_insert ON public.user_profiles FOR INSERT TO public WITH CHECK ((SELECT auth.uid()) = id);
--   CREATE POLICY user_profiles_auth_update ON public.user_profiles FOR UPDATE TO public USING ((SELECT auth.uid()) = id);

SET LOCAL lock_timeout = '3s';

DROP POLICY IF EXISTS user_profiles_auth_insert ON public.user_profiles;
DROP POLICY IF EXISTS user_profiles_auth_update ON public.user_profiles;

REVOKE INSERT, UPDATE, DELETE ON public.user_profiles FROM PUBLIC, anon, authenticated;

DO $$
DECLARE
  r text;
  p text;
BEGIN
  FOREACH p IN ARRAY ARRAY['INSERT','UPDATE','DELETE'] LOOP
    FOREACH r IN ARRAY ARRAY['anon','authenticated'] LOOP
      IF has_table_privilege(r, 'public.user_profiles', p) THEN
        RAISE EXCEPTION 'revoke did not land: % still has % on user_profiles', r, p;
      END IF;
    END LOOP;
    IF NOT has_table_privilege('service_role', 'public.user_profiles', p) THEN
      RAISE EXCEPTION 'service_role lost % on user_profiles — the app writes through it', p;
    END IF;
  END LOOP;
  IF EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'user_profiles' AND cmd IN ('INSERT','UPDATE','DELETE','ALL')
  ) THEN
    RAISE EXCEPTION 'a write policy is still defined on user_profiles';
  END IF;
END $$;
