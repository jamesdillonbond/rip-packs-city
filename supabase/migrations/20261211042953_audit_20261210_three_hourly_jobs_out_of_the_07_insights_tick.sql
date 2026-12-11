-- 2026-12-10 (Cowork cloud, 8:30 PM PT; Trevor: "work autonomously ... Fix any issues you encounter").
--
-- Sentinel, 8:23 PM PT: `pgcron_startup_timeout` HIGH, 8 jobs in the single minute 8:07 PM PT. The 12-10 handoff
-- had counted two such minutes (3:07 and 8:07 PM PT) and asked for one look if a third appeared. Read over 14 days
-- of cron.job_run_details there are SEVEN, every one at minute :07 of some hour:
--   11-27 1:07 PM (5 jobs), 12-06 12:07 PM (2), 12-06 7:07 PM (5), 12-07 1:07 AM (14), 12-07 11:07 PM (13),
--   12-10 3:07 PM (3), 12-10 8:07 PM (8). (Other minutes in the window: 02:23/02:26 on 11-29/11-30, 04:04 on 12-04
--   and 17:14/17:29 on 12-07 are single episodes with their own causes; none repeats.)
--
-- What a startup timeout is here, measured on the 8:07 PM PT episode from the Postgres log
-- (2026-12-11 04:06:40Z to 04:07:30Z):
--   * pg_cron opened 30 connections between 04:07:00.04 and 04:07:05.82.
--   * The statements they carried did not START executing for 6 to 10 s: `backfill_wmc_fmv_confidence` was launched
--     at :00.04 and its auto_explain duration puts its start at :07.0; `roll_pack_ask_hourly_low` launched :02.56,
--     started :08.3; `rollup_pipeline_gaps(3)` launched :00.66, started :10.1. A new backend was taking that long
--     to come up.
--   * pg_cron gives a connection 10 s. The eight launched last (:03.87 to :05.82) crossed it and were failed at
--     :15.8 to :16.6 without running.
--   * In the same seconds: the Vercel cron `/api/cron/refresh-insights-cache` (vercel.json `7,22,37,52 * * * *`)
--     landed its burst of 13+ concurrent PostgREST board reads at about :07:11 (each 12 to 16 s; normally under
--     2 s), on top of four jobs still running from :06 (`panini-product-rollup` 77 s, `rpc-ts-listings-atlas-sync`
--     99 s, `rpc-price-recent-topshot-rips` 51 s, `rpc-wmc-fmv-reconcile-saved` 43 s) and two wallet RPCs of 18 s
--     and 24 s.
-- So the instance is briefly out of CPU at :07 and backend startup is what gives. It is not a statement timeout,
-- not a lock (no lock-wait lines), and not the seeded-wallet pass.
--
-- Why :07 and not :22 / :37 / :52, which carry the same insights tick and the same `7,22,37,52` pg_cron group
-- (jobs 77, 596, 527, 878): only :06/:07 also carries the HOURLY fixed-minute jobs. Work started per minute of the
-- hour (48 h, seconds of job runtime begun in that minute, per hour): :06 = 207, :07 = 244. Of that, three jobs
-- have no reason to be there:
--   982 panini-product-rollup           `6 * * * *`    cron_heavy  avg 61 s, max 136 s
--   960 rpc-refresh-insights-trophies   `6 * * * *`    postgres    avg 22 s, max 39 s
--   235 rpc-refresh-market-index-daily  `7 */2 * * *`  postgres    avg 59 s, max 221 s (REFRESH MV CONCURRENTLY)
--
-- This migration moves those three to minutes measured quiet over the same 48 h, none of them an insights tick or
-- the minute before one, none a seed-wallet-refresh cohort minute (:45, :59, :13, :27):
--   982 -> `28 * * * *`     (:28 = 36 s/h. Four minutes after `rpc-panini-products-bridge` at :24, whose `editions` / `sets` rows it reads.)
--   960 -> `44 * * * *`     (:44 = 32 s/h, the quietest minute of the hour.)
--   235 -> `34 */2 * * *`   (:34 = 42 s/h, :35 = 32 s/h.)
-- About 110 s of job runtime an hour leaves the :06/:07 pair (451 -> about 340 s/h, level with :16/:17).
-- Schedule only: same job ids, commands and roles. One-off gaps on the change: 982 runs 82 min after its last run
-- (8:06 -> 9:28 PM PT; the watch allows 120), 960 38 min, 235 27 min.
--
-- Not changed, on purpose: the insights tick itself (a vercel.json change, and the three other ticks are clean);
-- `rpc-pipeline-gap-hourly-rollup` at :07 (9 s); the */5 and */10 interval jobs that pass through :06/:07.
--
-- Falsifier: `job startup timeout` rows at minute :07 in cron.job_run_details. Seven episodes in the 14 days
-- before this. If two or more appear at :07 in the 14 days after (to 12-24), this was not the lever: revert and
-- look at spreading the insights tick's reads instead.
--
-- Read back after apply (20261211042953, 8:29:53 PM PT): 982 `28 * * * *` cron_heavy active, 960 `44 * * * *`,
-- 235 `34 */2 * * *`, same ids and commands; the watchlist note reads minute 28.
--
-- Revert: SET LOCAL ROLE cron_heavy; SELECT cron.schedule('panini-product-rollup', '6 * * * *', 'SELECT public.refresh_panini_product_rollup()'); RESET ROLE;
--         (job 982 is owned by cron_heavy since 20261206222737: postgres gets "does not exist or you don't own it"
--          from cron.alter_job, and cron_heavy has no EXECUTE on cron.alter_job, so its owner re-schedules by name)
--         SELECT cron.alter_job(960, schedule := '6 * * * *');
--         SELECT cron.alter_job(235, schedule := '7 */2 * * *');
--         UPDATE public.pipeline_cadence_watchlist SET notes = 'pg_cron 6 * * * * (hourly). refresh_panini_product_rollup — /panini-blockchain/product/* pages read only the newest run. audit_20261027.' WHERE pipeline = 'panini-product-rollup';


DO $mig$
DECLARE
  v_n int;
BEGIN
  SELECT count(*) INTO v_n FROM cron.job
   WHERE active AND (
         (jobid = 982 AND jobname = 'panini-product-rollup' AND username = 'cron_heavy'
            AND schedule = '6 * * * *' AND command = 'SELECT public.refresh_panini_product_rollup()')
      OR (jobid = 960 AND jobname = 'rpc-refresh-insights-trophies' AND username = 'postgres'
            AND schedule = '6 * * * *' AND command = 'SELECT public.refresh_insights_trophies()')
      OR (jobid = 235 AND jobname = 'rpc-refresh-market-index-daily' AND username = 'postgres'
            AND schedule = '7 */2 * * *'
            AND command = 'SET statement_timeout = ''600s''; REFRESH MATERIALIZED VIEW CONCURRENTLY public.mv_topshot_market_index_daily;'));
  IF v_n <> 3 THEN
    RAISE EXCEPTION 'out-of-the-07-tick: expected the three active jobs 982 / 960 / 235 on their :06 / :06 / :07 schedules, found % match(es)', v_n;
  END IF;
END
$mig$;

SELECT cron.alter_job(960, schedule := '44 * * * *');
SELECT cron.alter_job(235, schedule := '34 */2 * * *');

-- Job 982 is owned by cron_heavy (20261206222737). postgres cannot alter it ("does not exist or you don't own it")
-- and cron_heavy has no EXECUTE on cron.alter_job, so its owner re-schedules it by name: cron.schedule() with an
-- existing (jobname, username) updates that job in place and keeps its jobid (asserted below).
SET LOCAL ROLE cron_heavy;
SELECT cron.schedule('panini-product-rollup', '28 * * * *', $$SELECT public.refresh_panini_product_rollup()$$);
RESET ROLE;

DO $mig$
DECLARE
  v_n int;
BEGIN
  SELECT count(*) INTO v_n FROM cron.job
   WHERE active AND (
         (jobid = 982 AND jobname = 'panini-product-rollup' AND username = 'cron_heavy'
            AND schedule = '28 * * * *' AND command = 'SELECT public.refresh_panini_product_rollup()')
      OR (jobid = 960 AND jobname = 'rpc-refresh-insights-trophies' AND username = 'postgres'
            AND schedule = '44 * * * *' AND command = 'SELECT public.refresh_insights_trophies()')
      OR (jobid = 235 AND jobname = 'rpc-refresh-market-index-daily' AND username = 'postgres'
            AND schedule = '34 */2 * * *'
            AND command = 'SET statement_timeout = ''600s''; REFRESH MATERIALIZED VIEW CONCURRENTLY public.mv_topshot_market_index_daily;'));
  IF v_n <> 3 THEN
    RAISE EXCEPTION 'out-of-the-07-tick: the schedule changes did not land as written (% of 3)', v_n;
  END IF;
  IF (SELECT count(*) FROM cron.job WHERE jobname = 'panini-product-rollup') <> 1 THEN
    RAISE EXCEPTION 'out-of-the-07-tick: panini-product-rollup is not exactly one job after the re-schedule';
  END IF;
END
$mig$;

UPDATE public.pipeline_cadence_watchlist
   SET notes = 'pg_cron 28 * * * * (hourly; moved 2026-12-10 from :06, where it ran into the :07 insights-cache read burst and cost other jobs their startup). refresh_panini_product_rollup — /panini-blockchain/product/* pages read only the newest run. audit_20261027.'
 WHERE pipeline = 'panini-product-rollup';
