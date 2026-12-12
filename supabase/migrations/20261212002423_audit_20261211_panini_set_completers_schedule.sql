-- audit_20261211_panini_set_completers_schedule
-- 2026-12-11 ~4:30 PM PT (Cowork cloud). Schedules refresh_panini_set_completers() (20261212002349) as cron_heavy:
--   rpc-panini-set-completers        '11 11 * * *' UTC = 3:11 AM PST daily, after rpc-entity-top-fans-panini (2:15 AM)
--                                    on the quietest minute of that hour (1 other job, measured 12-11).
--   rpc-panini-set-completers-first  '33 0 12 12 *' UTC = one tick at 4:33 PM PST 12-11 for the first fill; unscheduled
--                                    by the next migration once it has run (it would otherwise recur yearly).
-- One-statement commands (cron budget comes from the ROLE, cron_heavy = 600 s). No function is created or replaced here.
-- Revert: SET LOCAL ROLE cron_heavy; SELECT cron.unschedule('rpc-panini-set-completers'); RESET ROLE;

SET LOCAL lock_timeout = '3s';

SET LOCAL ROLE cron_heavy;
SELECT cron.schedule('rpc-panini-set-completers', '11 11 * * *', $$SELECT public.refresh_panini_set_completers()$$);
SELECT cron.schedule('rpc-panini-set-completers-first', '33 0 12 12 *', $$SELECT public.refresh_panini_set_completers()$$);
RESET ROLE;

DO $mig$
BEGIN
  IF (SELECT count(*) FROM cron.job WHERE jobname = 'rpc-panini-set-completers' AND username = 'cron_heavy'
        AND schedule = '11 11 * * *' AND active AND command = 'SELECT public.refresh_panini_set_completers()') <> 1 THEN
    RAISE EXCEPTION 'post-condition: rpc-panini-set-completers did not land exactly once as cron_heavy';
  END IF;
END
$mig$;
