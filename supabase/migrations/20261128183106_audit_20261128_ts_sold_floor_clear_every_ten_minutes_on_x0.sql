-- audit_20261128_ts_sold_floor_clear_every_ten_minutes_on_x0
--
-- WHAT. pg_cron rpc-ts-sold-floor-clear (jobid 825): 4,10,14,24,30,34,44,50,54 -> 0,10,20,30,40,50 (every 10 min on
-- :x0). Still all EVEN minutes (the 11-26 deadlock fix holds), max gap unchanged at 10 min, function and arguments
-- untouched. 9 ticks an hour -> 6.
--
-- WHY. The 11-26 move (20261126150605) took the six odd-minute ticks off atlas_market_drain's minutes to stop a deadlock
-- — and landed them on :x4, where two heavy 4-59/5 lanes start: rpc-ts-edition-verify-undercut (625) and
-- rpc-wallet-pack-pulls-lane (619, ~27 s a call). It fixed the deadlocks and doubled the cost of those ticks
-- (pipeline_runs ts-sold-floor-clear, extra.duration_ms, 72 h to 11-28 ~10:30 AM PT):
--     slots                       p50 before 11-26 move   p50 after   failures before -> after
--     :10/:30/:50 (never moved)   12.6 s (n 61)            14.7 s (n 154)   0 -> 0
--     the six moved slots         15.5 s (n 124)           32.1 s (n 308)   3 -> 2
-- The never-moved :10/:30/:50 ticks are the control: they cost ~15 s in the same window. The :x0 minutes are the
-- lightest even-minute family in pg_cron starts (~20-22 starts/hour vs 28-33 at :x4). Expected: ~6 x 15 s = ~90 s of
-- database time an hour, vs ~6 x 32 + 3 x 15 = ~237 s today. It was the #1 query by disk blocks read over the 24 h
-- to 8:05 AM PT 11-28 (pg_stat_statements: 216 calls, 33 s / 38,523 blocks read per call).
-- Cost to freshness: a sold floor waits at most 10 min (unchanged) and ~5 min on average (was ~3.3). Verify capacity
-- 54 -> 36 re-checks an hour; the eligible verify queue read 0 rows at ~10:25 AM PT. The cadence watchlist allows 25
-- silent minutes / 45 without a success.
--
-- REVERT: SELECT cron.alter_job(825, schedule := '4,10,14,24,30,34,44,50,54 * * * *'); and restore the watchlist note's
-- leading "at 4,10,14,24,30,34,44,50,54 (even minutes, off the atlas_market_drain odd minutes, 2026-11-26)".

DO $$
BEGIN
  IF (SELECT schedule FROM cron.job WHERE jobid = 825 AND jobname = 'rpc-ts-sold-floor-clear') IS DISTINCT FROM '4,10,14,24,30,34,44,50,54 * * * *' THEN
    RAISE EXCEPTION 'rpc-ts-sold-floor-clear schedule changed since it was read; re-derive before moving it';
  END IF;
END $$;

SELECT cron.alter_job(825, schedule := '0,10,20,30,40,50 * * * *');

UPDATE public.pipeline_cadence_watchlist
   SET notes = replace(notes, 'rpc-ts-sold-floor-clear at 4,10,14,24,30,34,44,50,54 (even minutes, off the atlas_market_drain odd minutes, 2026-11-26):',
                              'rpc-ts-sold-floor-clear at 0,10,20,30,40,50 (even minutes, off the atlas_market_drain odd minutes 2026-11-26, and off the 4-59/5 lanes 2026-11-28):')
 WHERE pipeline = 'ts-sold-floor-clear';
