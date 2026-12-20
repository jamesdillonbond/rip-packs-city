-- audit_20261219_atlas_open_offers_cover_includes_listing_resource_id
--
-- RECORD of an index change made on 2026-12-19 (~6:44 PM PT) through execute_sql, one statement each:
--   CREATE INDEX CONCURRENTLY idx_tame_open_offers_by_edition_cover_rid …   (indisvalid AND indisready, 7.3 MB)
--   DROP INDEX CONCURRENTLY IF EXISTS public.idx_tame_open_offers_by_edition_cover;   (was 14 MB, bloated)
-- Against production this file is a no-op (catalog-checked). On a fresh database it builds the new index and
-- drops the old one, so the schema matches production.
--
-- WHY: pg_cron job 942 (`rpc-edition-offer-seen-stamp`, :08/:38) runs an UPDATE of edition_offers whose
-- NOT EXISTS leg looks up open Atlas offers by (product, atlas_edition_id) and compares listing_resource_id.
-- The old covering index (20261127003011) INCLUDEd only price_cents and offer_type, so that leg did a plain Index
-- Scan and fetched the heap for every open offer of the edition (~23k heap visits, 2,852 loops). Measured
-- 12-19 ~6:44 PM PT: 138k buffers, 16.5k disk reads, 28.1 s, 24.1 s of it in that leg. The job averaged 35 s and
-- 17,171 disk reads a call (pg_stat_statements); it held edition_offers row locks the whole time and failed 5 of
-- 48 runs in 24 h (4 statement timeouts, 1 deadlock).
-- After: both legs are Index Only Scans on the new index. 127.5k buffers (−8 %), heap fetches on that leg
-- 2,725 instead of ~23k. ⚠ The 0.33 s re-run was partly warm cache. Judge the change on the job's
-- disk reads per call, not on that timing.
--
-- Same leading keys and partial predicate as the old index, with a superset of its INCLUDE columns, so the
-- 5-minute sync_edition_offers_from_atlas() step (b) read keeps its index-only plan.
--
-- Revert (one statement each, no prefix — see database.md):
--   CREATE INDEX CONCURRENTLY idx_tame_open_offers_by_edition_cover ON public.topshot_atlas_market_events
--     USING btree (product, atlas_edition_id, last_seen_at) INCLUDE (price_cents, offer_type)
--     WHERE ((kind = 'offer'::text) AND (NOT completed));
--   DROP INDEX CONCURRENTLY IF EXISTS public.idx_tame_open_offers_by_edition_cover_rid;
set local lock_timeout = '10s';

do $$
begin
  if to_regclass('public.idx_tame_open_offers_by_edition_cover_rid') is null then
    create index idx_tame_open_offers_by_edition_cover_rid
      on public.topshot_atlas_market_events using btree (product, atlas_edition_id, last_seen_at)
      include (price_cents, offer_type, listing_resource_id)
      where ((kind = 'offer'::text) and (not completed));
  end if;
  if to_regclass('public.idx_tame_open_offers_by_edition_cover') is not null then
    drop index public.idx_tame_open_offers_by_edition_cover;
  end if;
end
$$;
