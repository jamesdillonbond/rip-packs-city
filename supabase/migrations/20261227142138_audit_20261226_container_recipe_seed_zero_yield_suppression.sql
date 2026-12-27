-- audit_20261226_container_recipe_seed_zero_yield_suppression -- BUILT 2026-12-26 ~4:08 PM PT (Claude Code
-- cloud, evening-audit thread). APPLIED 2026-12-27 6:21 AM PT as version 20261227142138 by the Cowork audit
-- thread (Trevor 6:20 AM PT, asked whether to apply the queued changes: "Do what you think is best"). Handoff
-- queue item 56. Read back: 1 row, reason 780 characters, added_by as written below.
--
-- WHAT. The Sentinel's Zero-Yield Lanes arm named `topshot-container-recipe-seed` at the 4:04 PM PT sweep on
-- 12-26 (last_find 12-19, 162 runs and 0 written in the 7-day window, 9 found in the 30-day baseline).
--
-- WHY IT IS A CORRECT ZERO. The lane (/api/cron/topshot-container-recipe-seed, Vercel, :20 hourly) reports
-- rows_found = the Top Shot boxes and cases first seen in the last 30 days that have NO recipe. It has work only
-- on the day Dapper lists a new box or case. The last one was the Origins Premium Box (9058), first seen 12-18;
-- it aged out of the arm's 7-day window on 12-26. Read on production 12-26 ~4:08 PM PT (read-only):
--   every run of the last 7 days: ok, rows_found 0 (pipeline_runs_daily: 24 of 24 ok each day, 18 of 18 today);
--   the last run (3:20 PM PT): containers 3, pending 0, seeded [], 187 ms;
--   independently, from pack_distributions and pack_container_recipes: every dist typed box or case first seen in
--   the last 45 days has a recipe (9058: 2 lines, 8967: 2, 8968: 3, 8934: 2, 8933: 3). The rows without one are
--   toppers (pack_type pack) and 8119 "Origins Box (Direct Purchase)", a one-slot item, not a box of packs.
--
-- WHAT STILL WATCHES THE LANE once the arm stops naming it:
--   pipeline_cadence_watchlist (150 min silent / 300 min without success, 20261208020121) for a seeder that stops
--   or keeps failing, and the trust arm topshot_container_missing_recipe_count (in v_rpc_trust_health) for the outcome: a box or case
--   with no recipe. A zero from this lane cannot hide either.
--
-- Same shape as the 12-23 candy-wallet-auto-review and 10-30 pinnacle-pack-dist-names-onchain rows. Data only,
-- no schema change. On apply: record under the version apply_migration returns, move this file to
-- supabase/migrations/<version>_audit_20261226_container_recipe_seed_zero_yield_suppression.sql.
--
-- REVERT: DELETE FROM public.pipeline_zero_yield_suppressions WHERE pipeline = 'topshot-container-recipe-seed';

INSERT INTO public.pipeline_zero_yield_suppressions (pipeline, reason, added_by) VALUES
('topshot-container-recipe-seed',
 'IDLE BETWEEN DROPS, measured 2026-12-26 ~4:08 PM PT. Event-driven seeder: rows_found = Top Shot boxes/cases first seen in the last 30 days with no recipe, and there is one only on the day Dapper lists a new box or case (last: Origins Premium Box 9058, first seen 12-18). Every run of the last 7 days ok with rows_found 0; last run containers 3, pending 0. Independent read: every box/case dist first seen in the last 45 days has a pack_container_recipes row. Still watched by pipeline_cadence_watchlist (silence, failure) and the trust arm topshot_container_missing_recipe_count (a container with no recipe). RE-CHECK CONDITION: remove this row if the lane''s rows_found comes to mean something other than containers awaiting a recipe, or if either of those two watches is removed.',
 'claude-code-cloud 2026-12-26 evening-audit')
ON CONFLICT (pipeline) DO NOTHING;

DO $chk$
BEGIN
  IF (SELECT count(*) FROM public.pipeline_zero_yield_suppressions
       WHERE pipeline = 'topshot-container-recipe-seed') <> 1 THEN
    RAISE EXCEPTION 'suppression row not written';
  END IF;
  IF (SELECT count(*) FROM public.pipeline_cadence_watchlist
       WHERE pipeline = 'topshot-container-recipe-seed' AND is_active) <> 1 THEN
    RAISE EXCEPTION 'the cadence watch this suppression relies on is missing or inactive';
  END IF;
  IF pg_get_viewdef('public.v_rpc_trust_health'::regclass) NOT ILIKE '%topshot_container_missing_recipe_count%' THEN
    RAISE EXCEPTION 'the trust arm this suppression relies on is no longer in v_rpc_trust_health';
  END IF;
END $chk$;
