-- 2026-12-23 ~5:35 PM PT (Claude Code cloud; Trevor 5:13 PM PT: "audit of the entire platform … cybersecurity …
-- fix any issues you encounter"). SECURITY: four tables the app writes ONLY with the service role still carried
-- own-row write grants and RLS write policies for `authenticated` (one of them for `anon`). Sign-up is open, so
-- anyone holding the public anon key and their own session could write these tables straight through
-- /rest/v1/<table> and skip every check the routes make.
--
--   wallet_verification_challenges  HIGH. The verify flow trusts the newest unresolved row's challenge_amount and
--     target_moment_id (app/api/profile/verify-challenge/check/route.ts), which the SERVER is meant to choose at
--     random. A member could insert a row naming someone else's wallet and a listing that wallet already has, call
--     /check, and be recorded as that wallet's verified owner (cost basis, watchlist, export, handle, giveaways).
--   trophy_moments  thumbnail_url was writable to any http(s) URL; the profile / trophy-case cards and the PDF then
--     fetch it server-side. sanitizeTrophyThumbnail runs on the route's WRITE only.
--   profile_bio     username / equipped_border / equipped_banner / avatar_url writable past the route's reserved-
--     handle list, cosmetic-ownership check and avatar host allowlist.
--   email_subscribers  `anon` could insert a row with verified = true (double opt-in skipped; send-digest mails
--     every verified row) or with unsubscribed_at pre-set.
--
-- Read first, 12-23 ~5:30 PM PT: every `.from("<table>")` on these four in app/, lib/, components/, scripts/ and
-- supabase/functions/ goes through supabaseAdmin (service role); no anon / authenticated-executable function writes
-- any of them (pg_proc scan, 0 rows); 0 wallets are verified by more than one account, all 405 stored trophy
-- thumbnails are on the expected hosts. SELECT grants and the read policies are untouched, so public profile and
-- trophy reads through the anon client keep working.
--
-- REVERT (restores the previous state exactly as read from pg_policy / role_table_grants):
--   GRANT INSERT, UPDATE, DELETE ON public.wallet_verification_challenges, public.trophy_moments, public.profile_bio TO authenticated;
--   GRANT INSERT ON public.email_subscribers TO anon, authenticated;
--   CREATE POLICY "Users can create their own challenges" ON public.wallet_verification_challenges FOR INSERT TO public WITH CHECK ((SELECT auth.uid()) = user_id);
--   CREATE POLICY trophy_moments_insert_own ON public.trophy_moments FOR INSERT TO public WITH CHECK ((user_id = (SELECT auth.uid())) AND (case_id IS NULL));
--   CREATE POLICY trophy_moments_update_own ON public.trophy_moments FOR UPDATE TO public USING (user_id = (SELECT auth.uid())) WITH CHECK ((user_id = (SELECT auth.uid())) AND (case_id IS NULL));
--   CREATE POLICY trophy_moments_delete_own ON public.trophy_moments FOR DELETE TO public USING (user_id = (SELECT auth.uid()));
--   CREATE POLICY profile_bio_insert_own ON public.profile_bio FOR INSERT TO public WITH CHECK (user_id = (SELECT auth.uid()));
--   CREATE POLICY profile_bio_update_own ON public.profile_bio FOR UPDATE TO public USING (user_id = (SELECT auth.uid())) WITH CHECK (user_id = (SELECT auth.uid()));
--   CREATE POLICY profile_bio_delete_own ON public.profile_bio FOR DELETE TO public USING (user_id = (SELECT auth.uid()));
--   CREATE POLICY email_subscribers_anon_insert ON public.email_subscribers FOR INSERT TO anon WITH CHECK (((length(email) >= 5) AND (length(email) <= 320)) AND (email ~~ '%@%.%'::text) AND ((wallet_address IS NULL) OR (length(wallet_address) <= 32)) AND ((verification_token IS NULL) OR (length(verification_token) <= 256)) AND ((collection_ids IS NULL) OR (cardinality(collection_ids) <= 50)) AND ((deal_tiers IS NULL) OR (cardinality(deal_tiers) <= 20)));

SET LOCAL lock_timeout = '3s';

DROP POLICY IF EXISTS "Users can create their own challenges" ON public.wallet_verification_challenges;
DROP POLICY IF EXISTS trophy_moments_insert_own ON public.trophy_moments;
DROP POLICY IF EXISTS trophy_moments_update_own ON public.trophy_moments;
DROP POLICY IF EXISTS trophy_moments_delete_own ON public.trophy_moments;
DROP POLICY IF EXISTS profile_bio_insert_own ON public.profile_bio;
DROP POLICY IF EXISTS profile_bio_update_own ON public.profile_bio;
DROP POLICY IF EXISTS profile_bio_delete_own ON public.profile_bio;
DROP POLICY IF EXISTS email_subscribers_anon_insert ON public.email_subscribers;

REVOKE INSERT, UPDATE, DELETE ON public.wallet_verification_challenges FROM PUBLIC, anon, authenticated;
REVOKE INSERT, UPDATE, DELETE ON public.trophy_moments FROM PUBLIC, anon, authenticated;
REVOKE INSERT, UPDATE, DELETE ON public.profile_bio FROM PUBLIC, anon, authenticated;
REVOKE INSERT, UPDATE, DELETE ON public.email_subscribers FROM PUBLIC, anon, authenticated;

-- Post-conditions, read through has_table_privilege (never the ACL text): no write is left for either role, the
-- service role still has all three, and the public reads are still granted.
DO $$
DECLARE
  t text;
  r text;
  p text;
BEGIN
  FOREACH t IN ARRAY ARRAY['wallet_verification_challenges','trophy_moments','profile_bio','email_subscribers'] LOOP
    FOREACH p IN ARRAY ARRAY['INSERT','UPDATE','DELETE'] LOOP
      FOREACH r IN ARRAY ARRAY['anon','authenticated'] LOOP
        IF has_table_privilege(r, format('public.%I', t), p) THEN
          RAISE EXCEPTION 'revoke did not land: % still has % on %', r, p, t;
        END IF;
      END LOOP;
      IF NOT has_table_privilege('service_role', format('public.%I', t), p) THEN
        RAISE EXCEPTION 'service_role lost % on % — the app writes through it', p, t;
      END IF;
    END LOOP;
    IF EXISTS (
      SELECT 1 FROM pg_policies
      WHERE schemaname = 'public' AND tablename = t AND cmd IN ('INSERT','UPDATE','DELETE','ALL')
    ) THEN
      RAISE EXCEPTION 'a write policy is still defined on %', t;
    END IF;
  END LOOP;
  IF NOT has_table_privilege('anon', 'public.profile_bio', 'SELECT')
     OR NOT has_table_privilege('anon', 'public.trophy_moments', 'SELECT') THEN
    RAISE EXCEPTION 'a public read grant was removed — profile and trophy pages read through the anon client';
  END IF;
END $$;
