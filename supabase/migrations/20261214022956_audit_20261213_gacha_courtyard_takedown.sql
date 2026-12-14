-- audit_20261213_gacha_courtyard_takedown
--
-- 2026-12-13 ~6:45 PM PT (Cowork cloud; Trevor chose "Take the board down"). Courtyard's Terms of Service
-- (last updated 2024-12-23) bar automated access it has not authorised (§14.8) and data gathering / public display of
-- its content (§11.1). The /insights/gacha board read api.courtyard.io every 15 minutes and republished its odds,
-- stated values and showcase cards. RPC's 2026-11-22 physical-cards research had already recorded that Courtyard data
-- needs a data partnership (lib/physical/courtyard-trades.ts header); the board was built without re-reading that.
--
-- This migration: stops the reader, and removes every anon / authenticated read of the stored Courtyard data (the view
-- and the three tables were readable through PostgREST, so dropping the page alone would still have published it).
-- The tables stay, service-role only, for a later decision. Collector Crypt was NOT built: its terms ban automated
-- access and republishing too. The replacement direction is on-chain data only (public chain, no platform API).
--
-- Revert (only with written permission from Courtyard):
--   GRANT SELECT ON public.gacha_machines, public.gacha_machine_snapshots, public.gacha_machine_cards,
--     public.v_insights_gacha_machines TO anon, authenticated;
--   re-create the three *_read policies from 20261214003645; re-schedule 'rpc-gacha-courtyard-refresh' from that file.
SET LOCAL lock_timeout = '3s';

SELECT cron.unschedule('rpc-gacha-courtyard-refresh')
 WHERE EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'rpc-gacha-courtyard-refresh');

REVOKE ALL ON public.v_insights_gacha_machines FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.gacha_machines FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.gacha_machine_snapshots FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.gacha_machine_cards FROM PUBLIC, anon, authenticated;
DROP POLICY IF EXISTS gacha_machines_read ON public.gacha_machines;
DROP POLICY IF EXISTS gacha_machine_snapshots_read ON public.gacha_machine_snapshots;
DROP POLICY IF EXISTS gacha_machine_cards_read ON public.gacha_machine_cards;

COMMENT ON VIEW public.v_insights_gacha_machines IS 'NOT PUBLIC since 2026-12-13 takedown (Courtyard ToS §11.1/§14.8). Service role only. audit_20261213.';
COMMENT ON TABLE public.gacha_machines IS 'Courtyard gacha machines collected 2026-12-13 from api.courtyard.io; reader stopped and public read revoked the same evening (Courtyard ToS §11.1/§14.8). Service role only. audit_20261213.';
