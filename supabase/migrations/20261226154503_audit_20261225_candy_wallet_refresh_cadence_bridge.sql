-- audit_20261225_candy_wallet_refresh_cadence_bridge
--
-- APPLIED 2026-12-26 7:45 AM PT (Claude Code cloud, evening-audit thread) on Trevor's "Fix it all" of ~7:43 AM PT;
-- production recorded it as version 20261226154503. The "Written" and "When applied" lines below are as queued.
-- Written 2026-12-25 ~5:15 PM PT (Claude Code cloud, evening-audit thread). Not tried: it is a production
-- write his "Apply it" of 11:10 AM did not cover.
-- When applied: name the migration audit_20261225_candy_wallet_refresh_cadence_bridge and copy this file to
-- supabase/migrations/<recorded version>_<that name>.sql.
--
-- WHY. The sentinel's Cadence Collapse arm named candy-wallet-refresh at 5:04 PM PT 12-25: "32% of baseline
-- (8/day vs 25), 12h vs 14d baseline at ratio 0.4". Re-derived live:
--   * The lane has no schedule. app/api/candy/wallet-refresh/route.ts runs one walk when a visitor opens the
--     Candy Collection tab with a wallet (and /api/wallet-backfill-candy when a signed-in user saves one).
--     cron.job holds no job for it. Its run count is visitors, not a cadence.
--   * pipeline_runs_daily, runs/failed: 12-06 6/0, 12-08 3/0, 12-09 31/5, 12-10 14/2, 12-11 22/0, 12-12 25/3,
--     12-13 22/4, 12-14 10/1, 12-16 2/0, 12-17 13/1, 12-18 75/1, 12-19 759/19, 12-20 199/4, 12-21 1733/7,
--     12-22 841/3, 12-23 448/1, 12-24 198/2, 12-25 47/0 (to 5:14 PM PT). A six-day wave that is ending.
--     133 runs in the last 40 h were for 130 different wallets: something walking wallet links, not one
--     collector refreshing. Who sent the wave was NOT established.
--   * Nothing is failing: 0 failed runs today, and 0 error or warning lines naming wallet-refresh in 12 h of
--     production logs (read 5:13 PM PT). A 429 or a 503 from the route writes no pipeline_runs row, so the
--     log read is the control for "the route is refusing people".
--   * The same thing was seen on 12-19 (cron-and-schedulers.md: "from ~38/h to ~2/h ... a one-day wallet
--     wave ending").
--   * The wave days are still entering the 14-day baseline ([today-17, today-3)), so the median keeps rising
--     and the arm will keep naming the lane on every quiet day until the last wave day (12-24) leaves the
--     window on 2027-01-11.
--
-- WHAT. One row in public.cadence_exempt_lanes, the table check_pipeline_cadence_collapse reads for lanes
-- "whose run count is DEMAND, not cadence". review_by 2027-01-11: on that day the exemption stops applying
-- by itself (the function ignores a row past its review_by and reports it as expired), so it is looked at
-- again.
--
-- WHAT IT COSTS, and the other way to do it. While the row applies, the cadence arm says nothing about this
-- lane. A walk that fails is still recorded and still counted by the failure arms. A route that REFUSES
-- before the walk (429, 503) writes no row at all, so a falling run count is the only pipeline signal of
-- that, and this row silences it until 01-11; the production log read above is the check to repeat.
-- 20260919210201 retracted an exemption on the wallet-backfill family for this reason: its drop was a dated
-- STEP that the baseline absorbed by itself, and a visible, expiring acknowledgement already explained it.
-- This one is a spike and not a step (the series above), so it fits what the table is for. If a visible
-- acknowledgement on the Sentinel check is preferred to a silent ok, apply nothing and acknowledge the
-- arm to 2027-01-11.
--
-- REVERT:
--   DELETE FROM public.cadence_exempt_lanes WHERE pipeline_pattern = 'candy-wallet-refresh';
--
-- anon-exec: n/a (no function is created or replaced)

INSERT INTO public.cadence_exempt_lanes (pipeline_pattern, reason, evidence, review_by) VALUES
  ('candy-wallet-refresh',
   'Visitor-driven: one walk per Candy Collection tab opened with a wallet (app/api/candy/wallet-refresh), no schedule. A six-day wave of wallet reads (12-19 to 12-24) is inside the 14 d baseline, so each quiet day after it reads as a collapse. Bridge only: lapses when the last wave day leaves the window.',
   'Sentinel 2026-12-25 5:04 PM PT: 8/day vs baseline 25/day, ratio 0.32. Daily runs 12-18 75, 12-19 759, 12-20 199, 12-21 1733, 12-22 841, 12-23 448, 12-24 198, 12-25 47 (to 5:14 PM PT); 0 failed on 12-25; 0 error/warning log lines naming the route in 12 h. Sender of the wave not established.',
   DATE '2027-01-11')
ON CONFLICT DO NOTHING;

DO $$
BEGIN
  IF (SELECT count(*) FROM public.cadence_exempt_lanes
        WHERE pipeline_pattern = 'candy-wallet-refresh' AND review_by = DATE '2027-01-11') <> 1 THEN
    RAISE EXCEPTION 'candy-wallet-refresh exemption row not present as written';
  END IF;
END $$;
