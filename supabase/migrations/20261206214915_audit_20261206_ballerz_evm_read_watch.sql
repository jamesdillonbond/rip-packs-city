-- audit_20261206_ballerz_evm_read_watch
--
-- Cadence watch for the BALLERZ Flow EVM lane (pipeline `ballerz-evm-read`,
-- /api/flow-items-indexer?mode=evm, vercel.json daily at 11:37 UTC). Armed after its first two
-- real runs (1:45 and 1:48 PM PT, both ok). 1,620 min silent = one missed daily run + 3 h;
-- 3,060 min without a success = two missed days; both inside pipeline_runs' ~73 h retention.
-- Revert: DELETE FROM public.pipeline_cadence_watchlist WHERE pipeline = 'ballerz-evm-read';
-- No function is created in this file.

insert into public.pipeline_cadence_watchlist (pipeline, max_silent_minutes, severity, notes, is_active, max_minutes_without_success)
values (
  'ballerz-evm-read', 1620, 'medium',
  'Added 2026-12-06: BALLERZ on Flow EVM (bridged holders + OpenSea sales from the EVM explorer), Vercel cron daily 3:37 AM PST. Armed after 2 ok runs by hand; ok needs a complete token list and every sale priced.',
  true, 3060
)
on conflict (pipeline) do nothing;
