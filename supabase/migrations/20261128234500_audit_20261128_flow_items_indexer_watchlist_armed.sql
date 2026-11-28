-- audit_20261128_flow_items_indexer_watchlist_armed
--
-- Arms the cadence watch staged inactive in 20261128221500. The deployed lane logged 7 runs in
-- its first hour (2:23 → 3:23 PM PT 2026-11-28), 7 ok, one every 10 min, cursor advancing
-- 172,646,057 → 172,654,191.
-- Revert: UPDATE public.pipeline_cadence_watchlist SET is_active = false WHERE pipeline = 'flow-items-indexer';
-- No function is created in this file.

update public.pipeline_cadence_watchlist
set is_active = true,
    notes = 'Added 2026-11-28: MFL + BALLERZ item-grain sales ingest (one lane, both collections), Vercel cron every 10 min. ARMED 2026-11-28 ~3:45 PM PT after 7/7 ok runs in the first hour.'
where pipeline = 'flow-items-indexer';
