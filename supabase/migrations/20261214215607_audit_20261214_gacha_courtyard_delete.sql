-- audit_20261214_gacha_courtyard_delete
--
-- 2026-12-14 ~2:10 PM PT (Claude Duet thread; Trevor answered "Fix and delete" at 1:52 PM PT). Permanently deletes
-- the Courtyard API data collected on 2026-12-13 by 20261214003645 (api.courtyard.io, barred by Courtyard ToS
-- §11.1/§14.8) and already taken private by 20261214022956. RPC's rule since 12-13: public chain data only; a
-- platform's data comes back only with its written permission. Nothing in the app, tests or other DB objects
-- depended on these objects (checked 12-14: no FKs in, no other views or functions, no cron job, no repo code).
--
-- Counts before delete: gacha_machines 120, gacha_machine_snapshots 212, gacha_machine_cards 5,901, gacha_fetches 1,
-- pipeline_runs 'gacha-courtyard-refresh' 7, pipeline_runs_daily 'gacha-courtyard-refresh' 1.
--
-- Revert: none by design. The data is gone; re-collecting it needs Courtyard's written permission first.
SET LOCAL lock_timeout = '3s';

DROP VIEW IF EXISTS public.v_insights_gacha_machines;
DROP FUNCTION IF EXISTS public.refresh_gacha_courtyard();
DROP FUNCTION IF EXISTS public.gacha_odds_stats(jsonb, numeric);
DROP TABLE IF EXISTS public.gacha_machine_cards;
DROP TABLE IF EXISTS public.gacha_machine_snapshots;
DROP TABLE IF EXISTS public.gacha_machines;
DROP TABLE IF EXISTS public.gacha_fetches;
DELETE FROM public.pipeline_runs WHERE pipeline = 'gacha-courtyard-refresh';
DELETE FROM public.pipeline_runs_daily WHERE pipeline = 'gacha-courtyard-refresh';
