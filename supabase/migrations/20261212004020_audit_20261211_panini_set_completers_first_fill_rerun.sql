-- audit_20261211_panini_set_completers_first_fill_rerun
-- 2026-12-11 ~4:40 PM PT (Cowork cloud). Moves the one-shot first-fill job rpc-panini-set-completers-first
-- (20261212002423; unschedule + schedule, since cron_heavy has no cron.alter_job) to 4:52 PM PST 12-11 ('52 0 12 12 *' UTC) so the index-only body (20261212003947) gets its own
-- cold run under the production role. The job is unscheduled once that run is read. No function changes here.
-- Revert: SET LOCAL ROLE cron_heavy; SELECT cron.unschedule('rpc-panini-set-completers-first'); RESET ROLE;

SET LOCAL lock_timeout = '3s';
SET LOCAL ROLE cron_heavy;
SELECT cron.unschedule('rpc-panini-set-completers-first');
SELECT cron.schedule('rpc-panini-set-completers-first', '52 0 12 12 *', $$SELECT public.refresh_panini_set_completers()$$);
RESET ROLE;
