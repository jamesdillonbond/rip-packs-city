-- 2026-12-11 9:51 AM PT (Cowork cloud, night audit continued; Trevor: "Keep going").
--
-- FOUND while reading why Candy's edition count fell by 18 (it was the daily alias dedupe: 18 aliases added at
-- 6:08 AM PT 12-10, 18 alias editions deleted at 6:22 AM; not a fault). The same log showed something that was:
-- `candy-alias-editions-retired` (job rpc-candy-alias-editions-retired, every 15 minutes) reported
--     fmv_deleted = 3, market_daily_deleted = 25 (27, 29, 31 on later days), alias_editions_left = 2
-- on EVERY run for at least 60 hours. Two things were wrong.
--
-- 1. THE COUNTS WERE OF ROWS THAT WERE STILL THERE. Each candidate is handled in its own BEGIN/EXCEPTION block:
--    delete its market-daily rows, its FMV rows, then the edition. v_daily and v_fmv were added to straight after
--    their deletes. When the edition delete then failed on a NO ACTION foreign key, the block rolled all three
--    deletes back, and the counts stayed. So 96 runs a day each reported 3 + ~30 rows deleted that had not been
--    (the write-side honesty rule: a count means rows WRITTEN). The counts are now added only after the edition
--    itself is gone.
--
-- 2. THE TWO EDITIONS COULD NEVER GO. Both are referenced by one price_snapshots row (NO ACTION), a table the
--    function neither checked nor cleared: an hourly price bucket computed from a sale while that sale still sat
--    on the alias edition. The sale has since moved to the canonical edition and the hourly job recomputed the
--    bucket there: measured 12-11, both canonicals carry the SAME (bucket, bucket_size) and the sale behind it.
--    So the alias's row is a proven duplicate. The function now deletes an alias edition's price_snapshots row
--    when, and only when, its canonical edition carries the same bucket. Any other price row is still a NO ACTION
--    reference: counted as `referenced`, never forced (the 11-13 rule, kept and still pinned).
--
-- Also new: extra.referenced_by names the table(s) that blocked (TABLE_NAME from the foreign-key error), so the
-- next blocker is read from one row instead of found by hand; extra.price_snapshots_deleted.
--
-- anon-exec: unchanged (candy_delete_emptied_alias_editions) — CREATE OR REPLACE of an existing fn; ACL preserved, verified anon=false, authenticated=false, service_role=true after apply.
--
-- Before apply: live prosrc == the 20261114013700 body (md5 of the whitespace-normalised body 9db4e4fe…, 2,594
-- chars, both sides). After apply: live == this file's body (d9e28a35…, 3,967 chars); SECURITY DEFINER and
-- search_path unchanged. Pin: supabase/tests/candy_alias_editions_retired.sql (rules 4 and 5 added; run against a
-- local Postgres 16, and red with either change undone).
--
-- Revert: CREATE OR REPLACE the function from supabase/migrations/20261114013700_audit_20261113_candy_alias_editions_retired.sql
--   (and point the pin and the drift-guard registry back at it). Deleted rows are not restored: each was an
--   emptied duplicate, its price bucket a copy of one the canonical carries.

CREATE OR REPLACE FUNCTION public.candy_delete_emptied_alias_editions(p_limit integer default 500)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $fn$
declare
  c_candy constant uuid := '209ade70-32c5-4470-bc7c-4793d660f713';
  v_started timestamptz := clock_timestamp();
  v_candidates int := 0;
  v_deleted int := 0;
  v_referenced int := 0;
  v_daily int := 0;
  v_fmv int := 0;
  v_price int := 0;
  v_d int;
  v_f int;
  v_p int;
  v_tbl text;
  v_blockers text[] := '{}';
  r record;
begin
  for r in
    select e.id, a.canonical_key
      from public.editions e
      join public.candy_edition_key_aliases a on a.alias_key = e.external_id
     where e.collection_id = c_candy
       and not exists (select 1 from public.wallet_moments_cache w
                        where w.collection_id = c_candy and w.edition_key = e.external_id)
       and not exists (select 1 from public.sales s where s.collection_id = c_candy and s.edition_id = e.id)
       and not exists (select 1 from public.candy_listings x where x.edition_id = e.id)
       and not exists (select 1 from public.candy_offers x where x.edition_id = e.id)
       and not exists (select 1 from public.user_wishlists x where x.edition_id = e.id)
       and not exists (select 1 from public.watchlist_items x where x.edition_id = e.id)
       and not exists (select 1 from public.pack_drop_pool x where x.edition_id = e.id)
       and not exists (select 1 from public.special_serial_holders x where x.edition_id = e.id)
     order by e.id
     limit greatest(coalesce(p_limit, 500), 0)
  loop
    v_candidates := v_candidates + 1;
    begin
      delete from public.candy_edition_market_daily where edition_id = r.id;
      get diagnostics v_d = row_count;
      delete from public.fmv_snapshots where edition_id = r.id;
      get diagnostics v_f = row_count;
      -- An hourly price bucket the CANONICAL edition also carries is the leftover of a sale that has since moved
      -- there (the hourly job recomputed it under the canonical). Only such a proven duplicate goes; any other
      -- price row stays a NO ACTION reference and is counted below, never forced.
      delete from public.price_snapshots p
       where p.edition_id = r.id
         and exists (select 1 from public.price_snapshots q
                       join public.editions c on c.id = q.edition_id
                      where c.collection_id = c_candy and c.external_id = r.canonical_key
                        and q.bucket = p.bucket and q.bucket_size = p.bucket_size);
      get diagnostics v_p = row_count;
      delete from public.editions where id = r.id;
      -- Counted only once the edition itself is gone: a foreign-key failure rolls the three deletes above back,
      -- and a count added before it would report rows as deleted that are still there.
      v_deleted := v_deleted + 1;
      v_daily := v_daily + v_d;
      v_fmv := v_fmv + v_f;
      v_price := v_price + v_p;
    exception when foreign_key_violation then
      get stacked diagnostics v_tbl = table_name;
      v_referenced := v_referenced + 1;
      if v_tbl is not null and v_tbl <> '' and not (v_tbl = any (v_blockers)) then
        v_blockers := v_blockers || v_tbl;
      end if;
    end;
  end loop;

  perform public.log_pipeline_run(
    'candy-alias-editions-retired', v_started, v_candidates, v_deleted, v_referenced, true, null, 'candy_mlb', null, null,
    jsonb_build_object('candidates', v_candidates, 'deleted', v_deleted, 'referenced', v_referenced,
                       'referenced_by', to_jsonb(v_blockers),
                       'market_daily_deleted', v_daily, 'fmv_deleted', v_fmv, 'price_snapshots_deleted', v_price,
                       'limit', p_limit,
                       'alias_editions_left', (select count(*) from public.editions e
                                                 join public.candy_edition_key_aliases a on a.alias_key = e.external_id
                                                where e.collection_id = c_candy)));
  return jsonb_build_object('ok', true, 'candidates', v_candidates, 'deleted', v_deleted, 'referenced', v_referenced);
end $fn$;
