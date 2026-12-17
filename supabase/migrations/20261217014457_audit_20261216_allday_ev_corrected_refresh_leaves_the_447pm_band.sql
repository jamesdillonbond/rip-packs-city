-- audit_20261216_allday_ev_corrected_refresh_leaves_the_447pm_band
-- APPLIED 2026-12-16 5:44 PM PT (Claude Code cloud, attended; Trevor: "Keep going").
-- Inbox 2026-12-17T0136Z item 1 (daytime monitor 12-16 5:30 PM PT).
--
-- WHY. pg_cron jobid 65 `rpc-allday-ev-corrected-refresh` (cron_heavy, 600 s; REFRESH MATERIALIZED VIEW
-- CONCURRENTLY mv_allday_pack_ev_corrected) ran `47 */6 * * *`. Over 14 days, by UTC slot (n = 14 each):
--   00:47 (4:47 PM PT)  p50 237 s, max 600, 3 KILLS + a 593 s run
--   06:47               p50 103 s, max 259, 0 fails
--   12:47               p50 206 s, max 566, 0 fails
--   18:47               p50  83 s, max 297, 0 fails
-- Every failure is the 00:47 slot. On kill days the MV keeps the 10:47 AM data until 10:47 PM (~12 h); no rows lost.
-- Other pg_cron work overlapping a 10-min window (7-day mean busy job-minutes/day, jobs other than 65):
--   current :47 at 0/6/12/18 UTC = 59.4 / 41.7 / 44.7 / 41.0 (186.8)
--   :50 at 23/5/11/17 UTC        = 32.1 / 33.7 / 40.7 / 29.1 (135.7)
-- :48 scored 133.7 but is the exact minute of `rpc-thp-leg-pack-ev` (`48 5,11,17,23`, p50 13 s), so :50.
-- The new 23:50 UTC slot is 3:50 PM PT, before the 4:45-5:30 PM PT seeded-wallet band the filing names
-- (external callers; not visible in cron.job_run_details). Spacing stays 6 h.
--
-- WHAT. Same job name (jobid 65 kept), same command, same owner; schedule `47 */6 * * *` ->
-- `50 5,11,17,23 * * *` (3:50 / 9:50 AM and PM PT).
--
-- anon-exec: unchanged — schedule only; no function changed.
-- Revert: SET LOCAL ROLE cron_heavy; SELECT cron.schedule('rpc-allday-ev-corrected-refresh', '47 */6 * * *',
--           'REFRESH MATERIALIZED VIEW CONCURRENTLY public.mv_allday_pack_ev_corrected'); RESET ROLE;
-- Watch: the 3:50 PM PT ticks 12-17..12-19 — a kill there means the READ is the lever, not the slot.

SET LOCAL lock_timeout = '3s';

DO $mig$
BEGIN
  IF (SELECT count(*) FROM cron.job WHERE jobname = 'rpc-allday-ev-corrected-refresh' AND jobid = 65
        AND username = 'cron_heavy' AND schedule = '47 */6 * * *' AND active
        AND command = 'REFRESH MATERIALIZED VIEW CONCURRENTLY public.mv_allday_pack_ev_corrected') <> 1 THEN
    RAISE EXCEPTION 'jobid 65 is not the job this migration was written against: re-read cron.job';
  END IF;
END
$mig$;

SET LOCAL ROLE cron_heavy;
SELECT cron.schedule('rpc-allday-ev-corrected-refresh', '50 5,11,17,23 * * *',
  'REFRESH MATERIALIZED VIEW CONCURRENTLY public.mv_allday_pack_ev_corrected');
RESET ROLE;

DO $mig$
BEGIN
  IF (SELECT count(*) FROM cron.job WHERE jobname = 'rpc-allday-ev-corrected-refresh' AND jobid = 65
        AND username = 'cron_heavy' AND schedule = '50 5,11,17,23 * * *' AND active
        AND command = 'REFRESH MATERIALIZED VIEW CONCURRENTLY public.mv_allday_pack_ev_corrected') <> 1
     OR (SELECT count(*) FROM cron.job WHERE jobname = 'rpc-allday-ev-corrected-refresh') <> 1 THEN
    RAISE EXCEPTION 'post-condition: jobid 65 did not move to 50 5,11,17,23 * * * exactly once';
  END IF;
END
$mig$;
