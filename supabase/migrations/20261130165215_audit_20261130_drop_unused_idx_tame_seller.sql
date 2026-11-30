-- audit_20261130_drop_unused_idx_tame_seller
--
-- 2026-11-30 (PT, ~8:52 AM; Claude Code cloud, autonomous pass). topshot_atlas_market_events is the hottest write
-- table in the IO ranking (atlas_market_drain upserts 200-row pages every 2 min; 38.7 M updates since 08-11, only
-- 17.8 k of them HOT — so nearly every update writes a new entry into EVERY index). idx_tame_seller (33 MB), created
-- speculatively with the table in 20260906203504, has idx_scan = 0 since the stats reset on 2026-08-11. Readers
-- checked: no function or view filters this table by seller_address (the one prosrc hit, sync_ts_listings_from_atlas,
-- is an `seller_address = EXCLUDED.seller_address` assignment into ts_listings), no app/scripts/edge-fn query does.
-- Dropped with DROP INDEX CONCURRENTLY via execute_sql; this file is a no-op there and replays it.
-- idx_tame_sales (53 MB, 1,306 scans, last 2026-11-14) is NOT dropped: it was used this month.
--
-- REVERT (one statement): CREATE INDEX CONCURRENTLY idx_tame_seller ON public.topshot_atlas_market_events
--   (seller_address) WHERE seller_address IS NOT NULL AND seller_address <> '';
SET lock_timeout = '10s';
DROP INDEX IF EXISTS public.idx_tame_seller;
