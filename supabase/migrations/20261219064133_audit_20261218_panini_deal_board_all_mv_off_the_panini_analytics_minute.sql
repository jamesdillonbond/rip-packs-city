-- 2026-12-18 · 10:41 PM PT — job `panini-deal-board-all-mv` moves from :02/:18/:32/:48 to
-- :13/:24/:42/:54.
--
-- Why: two of its four slots (:02, :32) were the exact minutes of job 984
-- `rpc-panini-sales-analytics-refresh` (cron_heavy, '2,32 * * * *'), another Panini reader.
-- Before this job existed, 984 ran 19-54 s (12-18 5:02-7:32 PM PT). Since then its two slow
-- runs were both :02 collisions: 8:02 PM PT 160 s (this job 112 s, same minute) and 10:02 PM PT
-- 544 s (this job 178 s). The 10:02 PM PT minute also carried a Vercel burst of reader timeouts
-- (set activity, fast-break, sniper feed, collection snapshot). Two data points, not proof; the
-- move is cheap because the reader only needs a copy younger than 35 min.
-- Slot choice: sum of 24 h pg_cron seconds-per-hour over minutes m..m+2 (this job runs 1-3 min):
--   :13 286 · :24 228 · :42 278 · :54 193  vs the old :02 ~470 (incl. 984). :43 is avoided
--   (the analytics smoke already collides there). Gaps 11/18/12/19 min: worst age 19 min + a
--   3 min run = 22 < 35.
-- Still cron_heavy: unschedule + schedule under SET LOCAL ROLE (cron_heavy has no EXECUTE on
-- cron.alter_job — 42501 on the first attempt, rolled back whole). The jobid changes (1045 -> 1046). The watchlist row's notes
-- text still names the old minutes; its thresholds (45/45) are unaffected.
--
-- Revert:
--   SET LOCAL ROLE cron_heavy; SELECT cron.unschedule('panini-deal-board-all-mv');
--   SELECT cron.schedule('panini-deal-board-all-mv', '2,18,32,48 * * * *', 'SELECT public.refresh_panini_deal_board_all_mv()');
--   RESET ROLE;

DO $$
BEGIN
  IF (SELECT count(*) FROM cron.job WHERE jobname = 'panini-deal-board-all-mv' AND username = 'cron_heavy'
        AND schedule = '2,18,32,48 * * * *') <> 1 THEN
    RAISE EXCEPTION 'pre-condition: expected one cron_heavy panini-deal-board-all-mv on 2,18,32,48';
  END IF;
END $$;

SET LOCAL ROLE cron_heavy;
SELECT cron.unschedule('panini-deal-board-all-mv');
SELECT cron.schedule('panini-deal-board-all-mv', '13,24,42,54 * * * *', 'SELECT public.refresh_panini_deal_board_all_mv()');
RESET ROLE;

DO $$
BEGIN
  IF (SELECT count(*) FROM cron.job WHERE jobname = 'panini-deal-board-all-mv') <> 1
     OR (SELECT count(*) FROM cron.job WHERE jobname = 'panini-deal-board-all-mv' AND username = 'cron_heavy' AND active
           AND schedule = '13,24,42,54 * * * *' AND command = 'SELECT public.refresh_panini_deal_board_all_mv()') <> 1 THEN
    RAISE EXCEPTION 'post-condition: exactly one panini-deal-board-all-mv job, cron_heavy, new schedule, same command';
  END IF;
END $$;
