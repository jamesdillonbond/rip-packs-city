-- audit_20261216_moment_id_editions_job_leaves_the_2_23_am_band — 2026-12-16 ~4:11 PM PT (Claude Code cloud;
-- Trevor "Keep going").
-- APPLIED 2026-12-16 4:11 PM PT as version 20261217001108; jobid 968 read back `8 13 * * *`, cron_heavy, active.
--
-- WHY. jobid 968 `rpc-topshot-moment-id-editions` (daily full rebuild of topshot_moment_id_editions, 600 s cron_heavy
-- budget) was killed at 600 s on 12-13 and took 568 s on 12-15. Median of the 15 runs since 12-01 ~190 s. Since 12-14 it
-- shares its minute with jobid 1033 `rpc-heavy-wallet-pack-history-cache` (`23 */2 * * *`, so 10:23 UTC too). On
-- 12-15 at 10:23 UTC, 1033 was killed at 600 s while 968 ran 568 s. Inbox 2026-12-13T1635Z item 2.
-- SLOT MEASURED (cron.job_run_details, 4 days, every job but 968): UTC hour 10 = 8,459 busy cron-s/day, one of the six
-- busiest; hour 13 = 5,779. Other-job seconds overlapping a 420 s window from the start minute: 10:23 = 1,449 s/day,
-- 13:08 = 492 s/day (2.9x less). 13:51 scored lower (446) but was rejected: `rpc-weekly-wmc-prune` (13:54, deletes
-- from wallet_moments_cache, which this build reads) and the kill-prone `rpc-thp-leg-impossible-parallel` (13:52)
-- sit inside its window. 13:08 has only hourly lanes near it. No reader depends on this table landing by 10:30 UTC.
--
-- WHAT. Same job name (jobid kept), same one-statement command, same owner; schedule `23 10 * * *` (2:23 AM PT) ->
-- `8 13 * * *` (5:08 AM PT).
--
-- anon-exec: unchanged (refresh_topshot_moment_id_editions) — schedule only; no function changed.
-- Revert: SET LOCAL ROLE cron_heavy; SELECT cron.schedule('rpc-topshot-moment-id-editions', '23 10 * * *',
--           'SELECT public.refresh_topshot_moment_id_editions();'); RESET ROLE;

SET LOCAL lock_timeout = '3s';

DO $mig$
BEGIN
  IF (SELECT count(*) FROM cron.job WHERE jobname = 'rpc-topshot-moment-id-editions' AND jobid = 968
        AND username = 'cron_heavy' AND schedule = '23 10 * * *' AND active
        AND command = 'SELECT public.refresh_topshot_moment_id_editions();') <> 1 THEN
    RAISE EXCEPTION 'jobid 968 is not the job this migration was written against: re-read cron.job';
  END IF;
END
$mig$;

SET LOCAL ROLE cron_heavy;
SELECT cron.schedule('rpc-topshot-moment-id-editions', '8 13 * * *',
  'SELECT public.refresh_topshot_moment_id_editions();');
RESET ROLE;

DO $mig$
BEGIN
  IF (SELECT count(*) FROM cron.job WHERE jobname = 'rpc-topshot-moment-id-editions' AND jobid = 968
        AND username = 'cron_heavy' AND schedule = '8 13 * * *' AND active
        AND command = 'SELECT public.refresh_topshot_moment_id_editions();') <> 1
     OR (SELECT count(*) FROM cron.job WHERE jobname = 'rpc-topshot-moment-id-editions') <> 1 THEN
    RAISE EXCEPTION 'post-condition: jobid 968 did not move to 8 13 * * * exactly once';
  END IF;
END
$mig$;
