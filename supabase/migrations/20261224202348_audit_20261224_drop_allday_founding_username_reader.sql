-- Drops get_allday_founding_collector(text), created in 20261224163556 and never called. It counted every wallet an
-- account had SAVED; a profile must count only the wallets it OWNS (publicProfileOwnedAddresses). The route
-- /api/public/profile/[username]/founding reads allday_founding_collectors for the owned wallets instead.
-- Trevor said yes 2026-12-24 12:15 PM PT. Revert: re-create it from 20261224163556.
DROP FUNCTION IF EXISTS public.get_allday_founding_collector(text);
