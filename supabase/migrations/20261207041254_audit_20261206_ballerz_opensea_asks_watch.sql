-- audit_20261206_ballerz_opensea_asks_watch
--
-- Cadence watch for the BALLERZ OpenSea asks step (pipeline `ballerz-opensea-asks`, run inside
-- /api/flow-items-indexer?mode=evm, vercel.json daily at 11:37 UTC). Armed after its first ok
-- run from production with OPENSEA_API_KEY set (8:12 PM PT 12-06: 4 listings read, 1 ask
-- written). Same bars as `ballerz-evm-read`: 1,620 min silent = one missed daily run + 3 h;
-- 3,060 min without a success = two missed days; both inside pipeline_runs' ~73 h retention.
-- Revert: DELETE FROM public.pipeline_cadence_watchlist WHERE pipeline = 'ballerz-opensea-asks';
-- No function is created in this file.

insert into public.pipeline_cadence_watchlist (pipeline, max_silent_minutes, severity, notes, is_active, max_minutes_without_success)
values (
  'ballerz-opensea-asks', 1620, 'medium',
  'Added 2026-12-06: OpenSea asking prices for BALLERZ on Flow EVM (OpenSea API, key in OPENSEA_API_KEY), run inside the daily ?mode=evm call at 3:37 AM PST. Armed after its first ok run from production (8:12 PM PT). Readers stop serving an ask 50 h after it was last seen.',
  true, 3060
)
on conflict (pipeline) do nothing;
