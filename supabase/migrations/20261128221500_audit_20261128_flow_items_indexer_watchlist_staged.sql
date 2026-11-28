-- audit_20261128_flow_items_indexer_watchlist_staged
--
-- Cadence watch for the MFL + BALLERZ live lane (/api/flow-items-indexer, vercel.json every
-- 10 min). STAGED INACTIVE, like pinnacle-sales-indexer on 2026-08-02: it is armed by a
-- later migration only after the deployed route has logged real runs, so the first read is
-- of the lane, not of a deploy that has not landed. 90 / 180 min = the sales-indexer
-- siblings' bars (9 missed ticks at this lane's 10-min cadence).
-- Revert: DELETE FROM public.pipeline_cadence_watchlist WHERE pipeline = 'flow-items-indexer';
-- No function is created in this file.

insert into public.pipeline_cadence_watchlist (pipeline, max_silent_minutes, severity, notes, is_active, max_minutes_without_success)
values (
  'flow-items-indexer', 90, 'medium',
  'Added 2026-11-28: MFL + BALLERZ item-grain sales ingest (one lane, both collections), Vercel cron every 10 min. STAGED INACTIVE until the route has logged real runs.',
  false, 180
)
on conflict (pipeline) do nothing;
