-- 2026-11-30 ~5:20 AM PT (Claude Code cloud, autonomous pass). Sentinel 4:13 AM PT: "Trust Health: INCONCLUSIVE (db
-- saturated) — canceling statement due to statement timeout".
--
-- WHY. v_rpc_trust_health measured 6.8 s; 3.9 s of it was v_offer_sanity_flags' `onchain` CTE (open Top Shot offers
-- grouped by edition: max amount, has_sub_serial, top created_at, TOP OFFER_ID). The partial covering index
-- idx_offers_open_edition_rollup (20260802144556) INCLUDEd amount / type / created_at but not offer_id — the column
-- the later `top_offer_id` lateral added — so the planner fell back to idx_offers_status_edition and fetched every
-- one of the ~42k open rows from the heap: 39,368 buffers, 7,369 DISK reads, 3,766 ms. Under an IO spell that read
-- alone pushes the sentinel past its statement budget.
--
-- HOW. Same keys and predicate, offer_id added to INCLUDE (a superset, so every reader of the old index — the
-- fmv_snapshots best-offer probes of 20261105033000 / 20261105044500 — is served by it); the old one is dropped.
-- Built first with CREATE INDEX CONCURRENTLY via execute_sql (indisvalid), the old one dropped with DROP INDEX
-- CONCURRENTLY; this file is a no-op there and replays both on a fresh database.
-- Measured after: the CTE is an Index Only Scan, 22,922 buffers, 0 disk reads, 38 ms; v_rpc_trust_health 1,320 ms
-- (181k hit / 337 read). 3.9 MB (old 4.7 MB). idx_scan on the new index climbed immediately (hot callers moved).
-- Note: offers is 70 % all-visible (8,473 / 12,052, was 89 % on 08-02), hence 25.7k heap fetches still — all hits.
--
-- REVERT (one statement each, CONCURRENTLY):
--   CREATE INDEX CONCURRENTLY idx_offers_open_edition_rollup ON public.offers (collection_id, edition_id)
--     INCLUDE (offer_amount_usd, offer_type, created_at) WHERE ((status)::text = 'open'::text);
--   DROP INDEX CONCURRENTLY IF EXISTS public.idx_offers_open_edition_rollup_v2;
SET lock_timeout = '10s';
CREATE INDEX IF NOT EXISTS idx_offers_open_edition_rollup_v2
  ON public.offers USING btree (collection_id, edition_id)
  INCLUDE (offer_amount_usd, offer_type, created_at, offer_id)
  WHERE ((status)::text = 'open'::text);
DROP INDEX IF EXISTS public.idx_offers_open_edition_rollup;
