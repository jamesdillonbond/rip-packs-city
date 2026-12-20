-- audit_20261219_sales_edition_sold_cover_for_team_detail
--
-- RECORD of two indexes built on 2026-12-19 (~7:30 PM PT) through execute_sql, one statement each:
--   CREATE INDEX CONCURRENTLY idx_sales_2027_edition_sold_cover ON public.sales_2027 (edition_id, sold_at DESC) INCLUDE (price_usd, collection_id);
--   CREATE INDEX CONCURRENTLY idx_sales_2026_edition_sold_cover ON public.sales_2026 (edition_id, sold_at DESC) INCLUDE (price_usd, collection_id);
-- Both indisvalid AND indisready; 2026 = 105 MB, 2027 = empty. Against production this file is a no-op
-- (catalog-checked). On a fresh database it builds whichever of the two partitions exists.
--
-- WHY: the /teams/<league>/<team> franchise hub bounds each collection panel's get_team_detail() call at
-- 10 s (lib/franchise-hub.ts). The Top Shot panel failed 19 times in the 23 h of retained Vercel logs to
-- 12-19 7:30 PM PT (Raptors, Timberwolves, Suns, Spurs, Lakers, Warriors, Blazers …), spread across the day,
-- not only the storage-stall windows. pg_stat_statements: 119,726 calls, mean 1.25 s, max 25 s,
-- 521 disk reads/call. Cold measurement (Timberwolves): 1.8 s, 989 disk reads; the 30-day sales leg alone was
-- 829 of them (Raptors: 1.94 s), one heap fetch per sale because sales_2026_edition_id_sold_at_idx carries
-- neither price_usd nor collection_id. At this tier's ~2 ms/read that is ~2 s; under IO pressure it passes 10 s.
-- After: that leg is an Index Only Scan on the new index (Suns: 318 heap fetches for 3,715 rows, 0 reads,
-- 11 ms). Full function, different team (Hornets, cold): 252 reads, 0.24 s. ⚠ Different-team comparison,
-- not a same-team control. Judge on pg_stat_statements reads/call for get_team_detail and on the
-- franchise-panel bound lines in Vercel logs.
--
-- STANDALONE (not attached to the partitioned parent idx_sales_edition) on purpose: that parent's 2026 child
-- serves ~223M scans and cannot be swapped without dropping the parent. Same shape as the existing
-- standalone idx_sales_2026_ts_edition_median. sales_2027 gets it now so the 30-day window keeps an
-- index-only plan when it crosses Jan 1. ⚠ A sales_2028 partition will need its own.
--
-- Revert (one statement each, no prefix — see database.md):
--   DROP INDEX CONCURRENTLY IF EXISTS public.idx_sales_2026_edition_sold_cover;
--   DROP INDEX CONCURRENTLY IF EXISTS public.idx_sales_2027_edition_sold_cover;
set local lock_timeout = '10s';

do $$
begin
  if to_regclass('public.sales_2026') is not null
     and to_regclass('public.idx_sales_2026_edition_sold_cover') is null then
    create index idx_sales_2026_edition_sold_cover
      on public.sales_2026 using btree (edition_id, sold_at desc) include (price_usd, collection_id);
  end if;
  if to_regclass('public.sales_2027') is not null
     and to_regclass('public.idx_sales_2027_edition_sold_cover') is null then
    create index idx_sales_2027_edition_sold_cover
      on public.sales_2027 using btree (edition_id, sold_at desc) include (price_usd, collection_id);
  end if;
end
$$;
