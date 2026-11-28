-- audit_20261128_display_name_fill_only_null
--
-- The wallet_usernames trigger fills a profile's display name from its Dapper handle. Since
-- 20261109060000 it ALSO overwrote any all-lowercase display name, on the theory that lowercase
-- meant "the system wrote the slug, nobody chose this". Measured 2026-11-28, that theory no longer
-- holds for any row, and the branch can only do harm:
--   * No writer produces a system lowercase name. save_user_wallet stores the caller's value or NULL;
--     signup leaves it NULL (the NULL branch below still fills it).
--   * The one batch that did write lowercase names (the 11-08 backfill, 09:06:43.528743 PT) left
--     two whose handles differ in case: mavhill / awesemo, re-cased by hand 11-28 (ledger).
--   * The other 14 all-lowercase names all match a handle that is itself lowercase: nothing to re-case.
-- So the lowercase branch's only remaining effect is re-casing a name a user typed on purpose, the
-- next time their wallet's handle row is written. Trevor 11-28: "Leave that profile the way that
-- user wanted it" / "Do what you think is best". Now it fills only an EMPTY name.
--
-- Revert: re-apply the function body from 20261109060000_audit_20261109_display_name_signup_trigger.sql.

-- anon-exec: already-revoked — measured 2026-11-28 before this snapshot: proacl {postgres=X, service_role=X}, anon=false, authenticated=false; a SECURITY DEFINER trigger function, fired only by trg_wallet_usernames_fill_display_name. CREATE OR REPLACE keeps that ACL (fill_display_name_from_wallet_username)
SET lock_timeout = '3s';

CREATE OR REPLACE FUNCTION public.fill_display_name_from_wallet_username()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public','pg_temp'
AS $fn$
BEGIN
  IF NEW.username IS NULL THEN
    RETURN NEW;
  END IF;

  -- Fill only a display name nobody has set. A non-NULL value, whatever its case, is a choice.
  UPDATE public.user_profiles up
     SET display_name = NEW.username, updated_at = now()
    FROM public.saved_wallets s
   WHERE s.wallet_addr = NEW.wallet_addr
     AND s.user_id = up.id
     AND up.display_name IS NULL
     AND (up.username IS NULL OR lower(up.username) = lower(NEW.username));

  UPDATE public.profile_bio pb
     SET display_name = NEW.username, updated_at = now()
    FROM public.saved_wallets s
   WHERE s.wallet_addr = NEW.wallet_addr
     AND s.user_id = pb.user_id
     AND pb.display_name IS NULL
     AND (pb.username IS NULL OR lower(pb.username) = lower(NEW.username));

  RETURN NEW;
END;
$fn$;
