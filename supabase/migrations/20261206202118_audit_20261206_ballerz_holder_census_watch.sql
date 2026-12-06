-- audit_20261206_ballerz_holder_census_watch
--
-- Cadence watch for the BALLERZ holder census (pipeline `ballerz-holder-census`,
-- /api/flow-items-indexer?mode=census, vercel.json daily at 11:17 UTC). The lane shipped
-- 2026-12-06 with no watch: a cron that stopped firing would have left holders a day, then
-- a week, stale with nothing reporting it. ARMED at once: the route has logged three real
-- runs (all ok) and the bars are in whole days, so the first read cannot be of a deploy that
-- has not landed. 1,620 min silent = one missed daily run + 3 h; 3,060 min without a success
-- = two missed days. Both sit inside pipeline_runs' ~73 h retention.
-- Revert: DELETE FROM public.pipeline_cadence_watchlist WHERE pipeline = 'ballerz-holder-census';
-- No function is created in this file.

insert into public.pipeline_cadence_watchlist (pipeline, max_silent_minutes, severity, notes, is_active, max_minutes_without_success)
values (
  'ballerz-holder-census', 1620, 'medium',
  'Added 2026-12-06: BALLERZ holder census (Gaia getIDs over flow_wallet_candidates), Vercel cron daily 3:17 AM PST. Armed at once after 3 ok runs by hand; ok is derived from the writes.',
  true, 3060
)
on conflict (pipeline) do nothing;
