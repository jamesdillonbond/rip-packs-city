-- audit_20261213: rpc-sold-pack-opener-names (job 952) runs every 3 h instead of hourly.
--
-- Why: when the username lane is idle, run_sold_pack_opener_names() re-derives every sold pack's opener
-- from scratch to find the ones with no username. Measured 7:20 AM PT 12-13 (EXPLAIN ANALYZE of the
-- candidate query): 49 s, 226k buffers (69k from disk), 44,033 sold packs -> 5,910 openers, ZERO
-- candidates. Over 30 h it asked for 13 names in total (one run), and 1-in-12 runs hit the 120 s kill
-- (5 in 72 h). That is ~20 min of heavy IO a day for a list that changes a few times a day.
--
-- Every 3 h cuts the cost 3x and still drains 25 names per run (200/day against 13 per 30 h observed).
-- The pipeline_cadence_watchlist row (max_silent 183 min, max without success 366 min) already fits a
-- 180-min cadence, so no monitor needs re-arming. The body is untouched.
--
-- Revert: SELECT cron.alter_job(job_id := (SELECT jobid FROM cron.job WHERE jobname = 'rpc-sold-pack-opener-names'), schedule := '17 * * * *');

SELECT cron.alter_job(job_id := (SELECT jobid FROM cron.job WHERE jobname = 'rpc-sold-pack-opener-names'), schedule := '17 */3 * * *');
