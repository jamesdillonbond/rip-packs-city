-- PENDING (held for Trevor's confirmation at apply time, 2026-12-24 8:42 AM PT; nothing was applied).
-- Apply as migration `audit_20261224_drop_allday_founding_username_reader`, then move this file to supabase/migrations/
-- under the version Supabase assigns.
--
-- Drops get_allday_founding_collector(text), created minutes earlier in 20261224163556 and never called. It counted every
-- wallet an account had SAVED; a profile must count only the wallets it OWNS (publicProfileOwnedAddresses, the rule its
-- Portfolio FMV uses), or a stranger's saved address could earn someone the badge. The route
-- /api/public/profile/[username]/founding reads allday_founding_collectors for the owned wallets instead.
-- Harmless until then: service_role only (anon EXECUTE false, read 8:42 AM PT), no caller in the repo.
DROP FUNCTION IF EXISTS public.get_allday_founding_collector(text);
