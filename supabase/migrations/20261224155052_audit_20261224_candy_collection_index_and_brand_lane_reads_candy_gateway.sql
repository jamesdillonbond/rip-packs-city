-- audit_20261224_candy_collection_index_and_brand_lane_reads_candy_gateway
--
-- Trevor, 2026-12-24 7:44 AM PT: keep building Candy — features, roadmap, research, parity — and "a smooth UI for
-- navigating all of the Candy collections".
--
-- 1. get_candy_collection_index() — ONE row per Candy collection that has a card page: league / brand, line, season,
--    cards on chain, cards priced, lowest CONFIRMED ask, 90 days of sales, and one representative card's art. Read by
--    lib/candy/collection-index.ts (30-minute shared cache) → /candy-mlb/collections, the brand pages and the
--    previous / next bar on set pages. Before this, nothing listed the ~396 collections in one place.
--    · lowest_ask_usd is min(candy_listing_floor.confirmed_floor_usd): asks re-seen in 12 h and under the troll cap,
--      the same floor an edition page prints. NULL = no confirmed ask, never 0.
--    · collector_held / candy_held come from the census (mv_candy_edition_holders). A collection whose cards are ALL in
--      Candy's own wallets has not been sold yet: true of exactly two today (2026 MLB Postseason ICONs, 2026 MLB Award
--      Winners, both minted 12-22/23, first sale announced for "the new year").
--    · cover = the highest-priced card, else the widest printing; ties by external_id, so it is stable between reads.
--      The collection-level image in Candy's metadata is NOT used: it is one brand picture shared by every collection.
--    · test / prototype collections are left out; a collection with no catalogued card is counted, not listed.
--    Measured 12-24 8:20 AM PT: 62.8k buffers, 1.2 s cold.
-- 2. candy_collections_brand_step() — the ONLY change is the URI filter: Candy's December collections carry
--    https://candy.permaweb.services/<tx> instead of https://arweave.net/<tx>, so the two new sets were never asked for
--    their brand (brand_attempts 0). Both are the publisher's own document hosts. Everything else is byte-for-byte
--    20261127002221.
--
-- anon-exec: revoked (get_candy_collection_index) — server-only, service_role reads it.
-- anon-exec: unchanged (candy_collections_brand_step) — CREATE OR REPLACE of an existing fn; ACL preserved, verified below.
--
-- Rollback: DROP FUNCTION public.get_candy_collection_index();  -- code first
--           re-apply candy_collections_brand_step from 20261127002221.

CREATE OR REPLACE FUNCTION public.get_candy_collection_index()
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
  with ed as materialized (
    select e.id, e.set_id, e.set_name, e.external_id, e.thumbnail_url, e.circulation_count
    from public.editions e
    where e.collection_id = '209ade70-32c5-4470-bc7c-4793d660f713'
  ), sl as (
    select s.edition_id, count(*) n, sum(s.price_usd) usd, max(s.sold_at) last_at
    from public.sales s
    where s.collection_id = '209ade70-32c5-4470-bc7c-4793d660f713' and s.sold_at > now() - interval '90 days'
    group by 1
  ), fl as (
    select edition_id, confirmed_floor_usd from public.candy_listing_floor where confirmed_floor_usd > 0
  ), j as (
    select ed.set_id, ed.set_name, ed.thumbnail_url, f.fmv_usd, sl.n, sl.usd, sl.last_at, fl.confirmed_floor_usd,
           h.collector_held, h.candy_held,
           row_number() over (partition by ed.set_id
             order by (ed.thumbnail_url is null), f.fmv_usd desc nulls last, ed.circulation_count desc nulls last, ed.external_id) rn
    from ed
    left join public.candy_fmv_current f on f.edition_id = ed.id and f.fmv_usd > 0
    left join sl on sl.edition_id = ed.id
    left join fl on fl.edition_id = ed.id
    left join public.mv_candy_edition_holders h on h.edition_key = ed.external_id
  ), es as (
    select set_id, min(set_name) set_name, count(*) editions, count(fmv_usd) priced,
           count(confirmed_floor_usd) listed, min(confirmed_floor_usd) lowest_ask, coalesce(sum(n), 0) sales,
           sum(usd) usd, max(last_at) last_at, sum(collector_held) collector_held, sum(candy_held) candy_held,
           max(thumbnail_url) filter (where rn = 1) cover
    from j group by 1
  ), cc as (
    select c.name, c.property_slug, c.program, c.discovered_at, coalesce(c.current_size, 0) cards,
           nullif(regexp_replace(lower(es.set_name), '[^a-z0-9]+', '-', 'g'), '') set_slug, es.*
    from public.candy_collections c left join es on es.set_id = c.set_id
    where c.kind <> 'test'
  )
  select jsonb_build_object(
    'computed_at', now(),
    'without_cards', (select count(*) from cc where editions is null or set_slug is null),
    'brands', coalesce((select jsonb_agg(jsonb_build_object('slug', p.slug, 'name', p.name, 'heading', p.heading) order by p.sort_order)
                        from public.publisher_properties p
                        where p.publisher = 'candy' and exists (select 1 from cc where cc.property_slug = p.slug and cc.set_slug is not null)), '[]'::jsonb),
    'collections', coalesce((select jsonb_agg(jsonb_build_object(
        'name', cc.name, 'set_slug', cc.set_slug, 'brand', cc.property_slug, 'line', cc.program,
        'cards', cc.cards, 'editions', cc.editions, 'priced', cc.priced, 'listed', cc.listed,
        'lowest_ask_usd', cc.lowest_ask, 'sales_90d', cc.sales, 'volume_90d_usd', cc.usd, 'last_sale_at', cc.last_at,
        'collector_held', cc.collector_held, 'candy_held', cc.candy_held,
        'discovered_at', cc.discovered_at, 'cover', cc.cover) order by cc.name, cc.set_slug)
      from cc where cc.editions is not null and cc.set_slug is not null), '[]'::jsonb))
$function$;

REVOKE ALL ON FUNCTION public.get_candy_collection_index() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_candy_collection_index() TO service_role;
COMMENT ON FUNCTION public.get_candy_collection_index() IS
  'Every Candy collection with a card page: brand, line, cards, lowest confirmed ask, 90-day sales, cover art (2026-12-24). Read by lib/candy/collection-index.ts.';

CREATE OR REPLACE FUNCTION public.candy_collections_brand_step()
returns jsonb
language plpgsql security definer
set search_path = pg_catalog, public
as $fn$
declare
  v_started timestamptz := clock_timestamp();
  v_collected int := 0;
  v_failed int := 0;
  v_no_symbol int := 0;
  v_requested int := 0;
  v_left int := 0;
  r record;
begin
  if not pg_try_advisory_xact_lock(hashtext('candy_collections_brand_step')::bigint) then
    return jsonb_build_object('skipped', 'locked');
  end if;

  -- 1. collect finished responses
  with done as (
    select c.address, h.status_code, h.timed_out, h.error_msg,
           case when h.status_code = 200 and h.content is not null
                     and pg_input_is_valid(h.content, 'jsonb')
                then h.content::jsonb end as doc
    from public.candy_collections c
    join net._http_response h on h.id = c.brand_request_id
    where c.brand_request_id is not null
  ), upd as (
    update public.candy_collections c
    set brand_symbol = coalesce(nullif(btrim(d.doc->>'symbol'), ''), c.brand_symbol),
        brand_description = coalesce(nullif(btrim(d.doc->>'description'), ''), c.brand_description),
        brand_checked_at = clock_timestamp(),
        brand_request_id = null,
        -- a document that was read and carries no symbol is an answer, not a failure: stop asking for it
        brand_attempts = case when d.doc is not null and nullif(btrim(d.doc->>'symbol'), '') is null then 5 else c.brand_attempts end,
        brand_error = case
          when nullif(btrim(d.doc->>'symbol'), '') is not null then null
          when d.doc is not null then 'no symbol in metadata'
          when d.timed_out then 'timed out'
          else left(coalesce(d.error_msg, 'http ' || coalesce(d.status_code::text, '?')), 200) end
    from done d
    where d.address = c.address
    returning (nullif(btrim(d.doc->>'symbol'), '') is not null) as ok, (d.doc is not null) as was_read
  )
  select count(*) filter (where ok), count(*) filter (where not ok and not was_read), count(*) filter (where not ok and was_read)
    into v_collected, v_failed, v_no_symbol from upd;

  -- a request whose response aged out of pg_net (6 h) is released for a retry
  update public.candy_collections
  set brand_request_id = null, brand_error = 'response not found'
  where brand_request_id is not null and brand_requested_at < now() - interval '2 hours';

  -- 2. request the next batch; only the publisher's own document is ever fetched (arweave.net or Candy's gateway)
  for r in
    select address, uri from public.candy_collections
    where brand_symbol is null and brand_request_id is null and brand_attempts < 5
      and uri ~ '^https://(arweave\.net|candy\.permaweb\.services)/[A-Za-z0-9_-]{43}$'
    order by brand_attempts, address
    limit 120
  loop
    update public.candy_collections
    set brand_request_id = net.http_get(r.uri, timeout_milliseconds => 20000),
        brand_requested_at = clock_timestamp(),
        brand_attempts = brand_attempts + 1
    where address = r.address;
    v_requested := v_requested + 1;
  end loop;

  select count(*) into v_left from public.candy_collections where brand_symbol is null;

  perform public.log_pipeline_run(
    'candy-collection-brand',
    v_failed = 0,
    jsonb_build_object('collected', v_collected, 'failed', v_failed, 'no_symbol_in_document', v_no_symbol,
                       'requested', v_requested, 'without_symbol', v_left,
                       'ms', (extract(epoch from clock_timestamp() - v_started) * 1000)::int));

  return jsonb_build_object('collected', v_collected, 'failed', v_failed, 'no_symbol_in_document', v_no_symbol,
                            'requested', v_requested, 'without_symbol', v_left);
end;
$fn$;

DO $mig$
BEGIN
  IF has_function_privilege('anon', 'public.get_candy_collection_index()', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.get_candy_collection_index()', 'EXECUTE')
     OR has_function_privilege('anon', 'public.candy_collections_brand_step()', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.candy_collections_brand_step()', 'EXECUTE') THEN
    RAISE EXCEPTION 'anon/authenticated EXECUTE on a Candy index / brand function';
  END IF;
END
$mig$;
