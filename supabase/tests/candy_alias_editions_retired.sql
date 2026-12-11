-- DB invariant: retiring emptied Candy alias editions (#247) — candy_skip_alias_edition_insert() and
-- candy_delete_emptied_alias_editions(). Pinned 2026-11-13. What must hold:
--   1. an insert of an ALIAS key into Candy editions is skipped; a canonical / unaliased key and another collection's
--      row insert normally;
--   2. delete removes an alias edition nothing names (its market-daily and FMV rows first) — and ONLY that: an alias
--      still holding a card, carrying a sale, a listing, an offer or a wishlist stays; a canonical never goes;
--   3. a NO ACTION reference (here: a price_snapshots row the canonical does NOT also carry) is counted as
--      referenced, never forced, and the table that blocked is named in extra.referenced_by;
--   4. (2026-12-11) a price_snapshots bucket the CANONICAL edition also carries is a leftover duplicate and goes with
--      the alias. In production two alias editions sat behind exactly such a row, retried every 15 minutes;
--   5. (2026-12-11) the *_deleted counts mean rows that are GONE. The dependent deletes of a referenced edition roll
--      back with it, so they must not be counted: every run had reported 3 FMV and 25-31 market-daily rows "deleted"
--      that were still there.
-- candy_skip_alias_edition_insert's DDL is VERBATIM from
-- supabase/migrations/20261114013700_audit_20261113_candy_alias_editions_retired.sql and
-- candy_delete_emptied_alias_editions' from
-- supabase/migrations/20261211175119_audit_20261211_candy_alias_retire_counts_what_it_deleted.sql;
-- __tests__/db-invariants-drift-guard.test.ts fails CI on drift. Runs in a rolled-back transaction.

BEGIN;

CREATE TABLE public.editions (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), collection_id uuid, external_id text);
CREATE TABLE public.candy_edition_key_aliases (alias_key text PRIMARY KEY, canonical_key text, collection_prefix text);
CREATE TABLE public.wallet_moments_cache (collection_id uuid, edition_key text);
CREATE TABLE public.sales (collection_id uuid, edition_id uuid);
CREATE TABLE public.candy_listings (edition_id uuid);
CREATE TABLE public.candy_offers (edition_id uuid);
CREATE TABLE public.user_wishlists (edition_id uuid REFERENCES public.editions(id) ON DELETE CASCADE);
CREATE TABLE public.watchlist_items (edition_id uuid);
CREATE TABLE public.pack_drop_pool (edition_id uuid);
CREATE TABLE public.special_serial_holders (edition_id uuid);
CREATE TABLE public.candy_edition_market_daily (edition_id uuid REFERENCES public.editions(id), day date);
CREATE TABLE public.fmv_snapshots (edition_id uuid REFERENCES public.editions(id));
CREATE TABLE public.price_snapshots (edition_id uuid REFERENCES public.editions(id), bucket timestamptz, bucket_size text);
CREATE TABLE public.pipeline_log (pipeline text, extra jsonb);
CREATE FUNCTION public.log_pipeline_run(p text, s timestamptz, a int, b int, c int, ok boolean, e text, col text,
  x text, y text, extra jsonb) RETURNS void LANGUAGE sql AS $$ INSERT INTO public.pipeline_log VALUES (p, extra) $$;

-- >>> BEGIN verbatim candy alias-edition retirement >>>
CREATE OR REPLACE FUNCTION public.candy_skip_alias_edition_insert()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $fn$
begin
  if new.external_id is not null
     and exists (select 1 from public.candy_edition_key_aliases a where a.alias_key = new.external_id) then
    return null;
  end if;
  return new;
end $fn$;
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
-- <<< END verbatim candy alias-edition retirement <<<

create trigger editions_candy_skip_alias_insert_trg
  before insert on public.editions
  for each row when (new.collection_id = '209ade70-32c5-4470-bc7c-4793d660f713'::uuid)
  execute function public.candy_skip_alias_edition_insert();

INSERT INTO public.candy_edition_key_aliases VALUES
  ('c:x:empty', 'c:x:canon', 'c:x'), ('c:x:held', 'c:x:canon', 'c:x'), ('c:x:sold', 'c:x:canon', 'c:x'),
  ('c:x:listed', 'c:x:canon', 'c:x'), ('c:x:offered', 'c:x:canon', 'c:x'), ('c:x:wished', 'c:x:canon', 'c:x'),
  ('c:x:priced', 'c:x:canon', 'c:x'), ('c:x:new-alias', 'c:x:canon', 'c:x'), ('c:x:dupbucket', 'c:x:canon', 'c:x');

-- rows that already exist (inserted before their key became an alias: the trigger is created above, so bypass it)
ALTER TABLE public.editions DISABLE TRIGGER editions_candy_skip_alias_insert_trg;
INSERT INTO public.editions (collection_id, external_id)
SELECT '209ade70-32c5-4470-bc7c-4793d660f713', k FROM unnest(ARRAY['c:x:canon','c:x:empty','c:x:held','c:x:sold','c:x:listed','c:x:offered','c:x:wished','c:x:priced','c:x:dupbucket']) k;
ALTER TABLE public.editions ENABLE TRIGGER editions_candy_skip_alias_insert_trg;

INSERT INTO public.wallet_moments_cache VALUES ('209ade70-32c5-4470-bc7c-4793d660f713', 'c:x:held');
INSERT INTO public.sales SELECT collection_id, id FROM public.editions WHERE external_id = 'c:x:sold';
INSERT INTO public.candy_listings SELECT id FROM public.editions WHERE external_id = 'c:x:listed';
INSERT INTO public.candy_offers SELECT id FROM public.editions WHERE external_id = 'c:x:offered';
INSERT INTO public.user_wishlists SELECT id FROM public.editions WHERE external_id = 'c:x:wished';
-- 'priced': a bucket the canonical does not carry (a real reference). 'dupbucket': the same bucket the canonical has.
INSERT INTO public.price_snapshots SELECT id, '2026-11-27 22:00+00', '1h' FROM public.editions WHERE external_id = 'c:x:priced';
INSERT INTO public.price_snapshots SELECT id, '2026-11-25 04:00+00', '1h' FROM public.editions WHERE external_id IN ('c:x:dupbucket', 'c:x:canon');
INSERT INTO public.candy_edition_market_daily SELECT id, current_date FROM public.editions WHERE external_id IN ('c:x:empty', 'c:x:priced', 'c:x:dupbucket');
INSERT INTO public.fmv_snapshots SELECT id FROM public.editions WHERE external_id = 'c:x:empty';

DO $$
DECLARE r jsonb;
BEGIN
  -- 1. inserts
  INSERT INTO public.editions (collection_id, external_id) VALUES
    ('209ade70-32c5-4470-bc7c-4793d660f713', 'c:x:new-alias'),
    ('209ade70-32c5-4470-bc7c-4793d660f713', 'c:x:fresh'),
    ('95f28a17-224a-4025-96ad-adf8a4c63bfd', 'c:x:new-alias');
  PERFORM _assert_eq((SELECT count(*)::text FROM public.editions WHERE external_id = 'c:x:new-alias' AND collection_id = '209ade70-32c5-4470-bc7c-4793d660f713'), '0', 'a Candy alias key is not re-created');
  PERFORM _assert_eq((SELECT count(*)::text FROM public.editions WHERE external_id = 'c:x:fresh'), '1', 'an unaliased Candy key inserts');
  PERFORM _assert_eq((SELECT count(*)::text FROM public.editions WHERE external_id = 'c:x:new-alias' AND collection_id = '95f28a17-224a-4025-96ad-adf8a4c63bfd'), '1', 'another collection is untouched');

  -- 2 + 3. delete
  r := public.candy_delete_emptied_alias_editions(500);
  PERFORM _assert_eq((SELECT string_agg(external_id, ',' ORDER BY external_id) FROM public.editions WHERE collection_id = '209ade70-32c5-4470-bc7c-4793d660f713'),
    'c:x:canon,c:x:fresh,c:x:held,c:x:listed,c:x:offered,c:x:priced,c:x:sold,c:x:wished',
    'only the emptied alias goes (the NO ACTION-referenced one stays); canonical, held, sold, listed, offered, wished stay');
  PERFORM _assert_eq(r->>'deleted', '2', 'two deleted: the emptied alias and the one whose only price row duplicates the canonical''s');
  PERFORM _assert_eq(r->>'referenced', '1', 'the price_snapshots reference is counted, not forced');
  PERFORM _assert_eq((SELECT count(*)::text FROM public.fmv_snapshots), '0', 'its FMV row went first');
  PERFORM _assert_eq((SELECT count(*)::text FROM public.candy_edition_market_daily), '1', 'its market-daily row went; the referenced one''s rolled back with it');
  -- 4. the duplicate bucket went with its alias; the canonical keeps its own; the unmatched one is untouched
  PERFORM _assert_eq((SELECT string_agg(e.external_id, ',' ORDER BY e.external_id) FROM public.price_snapshots p JOIN public.editions e ON e.id = p.edition_id),
    'c:x:canon,c:x:priced', 'a bucket the canonical also carries goes with the alias; the canonical''s and an unmatched one stay');
  -- 5. the counts are rows that are gone: 2 market-daily rows (empty + dupbucket), never the rolled-back third
  PERFORM _assert_eq((SELECT extra->>'market_daily_deleted' FROM public.pipeline_log), '2', 'market_daily_deleted counts only rows of editions that were deleted');
  PERFORM _assert_eq((SELECT extra->>'fmv_deleted' FROM public.pipeline_log), '1', 'fmv_deleted counts only rows of editions that were deleted');
  PERFORM _assert_eq((SELECT extra->>'price_snapshots_deleted' FROM public.pipeline_log), '1', 'one duplicate price bucket deleted');
  PERFORM _assert_eq((SELECT extra->>'referenced_by' FROM public.pipeline_log), '["price_snapshots"]', 'the blocking table is named');
  PERFORM _assert_eq((SELECT extra->>'alias_editions_left' FROM public.pipeline_log), '6', 'held, sold, listed, offered, wished and priced are left');

  RAISE NOTICE '✓ candy alias editions retired: only the emptied ones';
END $$;

ROLLBACK;
