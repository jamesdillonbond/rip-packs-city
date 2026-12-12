-- audit_20261211_panini_set_completers_pause_one_pass_job
-- 2026-12-11 ~5:25 PM PT (Cowork cloud). The one-pass refresh_panini_set_completers() cannot finish in cron_heavy's
-- 600 s (both first-fill runs died reading panini_card_serials under the evening IO spell), so its daily job would
-- spend 10 minutes of reads every night and write nothing. Both of its jobs are unscheduled until the owner-sliced
-- version (handoff docs/handoff-2026-12-11-panini-set-completers-owner-slices.md) is applied.
-- Revert: SET LOCAL ROLE cron_heavy; SELECT cron.schedule('rpc-panini-set-completers', '11 11 * * *', $$SELECT public.refresh_panini_set_completers()$$); RESET ROLE;

SET LOCAL lock_timeout = '3s';
SET LOCAL ROLE cron_heavy;
SELECT cron.unschedule('rpc-panini-set-completers');
SELECT cron.unschedule('rpc-panini-set-completers-first');
RESET ROLE;
