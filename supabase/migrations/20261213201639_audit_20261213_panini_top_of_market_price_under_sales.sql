-- audit_20261213_panini_top_of_market_price_under_sales
-- 2026-12-13, an hour after 20261213192952. The first cut listed a card on a COUNT of sales alone, so a /2 card
-- priced $5,021 whose last counted sale was $8 in 2022 sat on a board that says sales stand behind each price.
-- Now a card is listed only when its published price is at or under the median of its last 3 counted sales:
-- the rule that already governs every Panini price above $10,000 (panini_sales_backed_price), applied to every
-- row. At apply: 228 cards had 3+ counted sales, 167 of them priced at or under that median (50th at $2,723).
-- Payload gains median3_usd per card and with_sales (the count before the price test). Body otherwise unchanged.
-- Revert: re-apply refresh_panini_top_of_market from 20261213192952.
-- anon-exec: unchanged (refresh_panini_top_of_market) — CREATE OR REPLACE of an existing fn; ACL preserved, verified has_function_privilege('anon', ..., 'EXECUTE') = false.

create or replace function public.refresh_panini_top_of_market()
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  c_panini constant uuid := 'd1a0a7f5-609a-49f4-a1a7-4eaac55b020b';
  c_floor constant numeric := 1000;   -- candidates: published price at or above this
  c_min_sales constant int := 3;      -- counted sales needed to be listed
  c_limit constant int := 50;
  v_payload jsonb;
begin
  with flagged as materialized (
    select lower(b.wallet_key) as k from big_spender_wallets b where b.reciprocal_flag
  ), cand as materialized (
    select c.edition_id, c.fmv_usd, c.computed_at
    from edition_fmv_current c
    where c.collection_id = c_panini and c.fmv_usd >= c_floor
  ), scored as (
    select cand.fmv_usd, cand.computed_at as priced_at, e.external_id, e.player_name, e.set_name,
           s.sales, s.last_usd, s.last_at, s.median3
    from cand
    join editions e on e.id = cand.edition_id
    cross join lateral (
      with q as (
        select ps.amount_usd, ps.sold_at
          from panini_sales ps
         where ps.edition_external_id = e.external_id
           and ps.amount_usd > 0
           and not exists (select 1 from flagged f where f.k in (lower(ps.buyer), lower(ps.seller)))
      )
      select (select count(*) from q) as sales,
             (select q.amount_usd from q order by q.sold_at desc limit 1) as last_usd,
             (select max(q.sold_at) from q) as last_at,
             (select (percentile_cont(0.5) within group (order by t.amount_usd::float8))::numeric
                from (select q.amount_usd from q order by q.sold_at desc limit 3) t) as median3
    ) s
  ), ranked as (
    select sc.*, row_number() over (order by sc.fmv_usd desc, sc.sales desc, sc.external_id) as rk
    from scored sc
    where sc.sales >= c_min_sales and sc.fmv_usd <= sc.median3
  ), cards as (
    select r.rk, r.external_id, r.player_name, r.set_name, r.fmv_usd, r.priced_at, r.sales, r.last_usd, r.last_at, r.median3,
           pe.mint_cap, p.name as product, p.slug as product_slug, p.sport,
           m.low_ask_usd, m.listed_count, m.ask_confirmed_at
    from ranked r
    left join panini_editions pe on pe.external_id = r.external_id
    left join lateral (
      select pr.name, pr.slug, pr.sport
      from panini_product_rollup pr
      where pe.product_set_id = any (pr.product_set_ids)
      order by cardinality(pr.product_set_ids) desc, pr.computed_at desc
      limit 1
    ) p on true
    left join mv_panini_market_board m on m.external_id = r.external_id
    where r.rk <= c_limit
  ), pend as (
    select count(*) as n
    from (select ps.edition_external_id as x from panini_sales ps where ps.amount_usd > 10000 group by 1 having count(*) >= 2) k
    join editions e on e.collection_id = c_panini and e.external_id = k.x
    left join edition_fmv_current c on c.edition_id = e.id
    where c.fmv_usd is null and panini_sales_backed_price(k.x) > 10000
  )
  select jsonb_build_object(
    'cards', (select coalesce(jsonb_agg(jsonb_build_object(
                'rank', c.rk, 'external_id', c.external_id, 'player', c.player_name, 'set', c.set_name,
                'fmv_usd', round(c.fmv_usd, 2), 'priced_at', c.priced_at,
                'sales', c.sales, 'last_sale_usd', c.last_usd, 'last_sale_at', c.last_at, 'median3_usd', round(c.median3, 2),
                'mint_cap', c.mint_cap, 'product', c.product, 'product_slug', c.product_slug, 'sport', c.sport,
                'low_ask_usd', c.low_ask_usd, 'listed', c.listed_count, 'ask_confirmed_at', c.ask_confirmed_at)
              order by c.rk), '[]'::jsonb) from cards c),
    'candidates', (select count(*) from scored),
    'with_sales', (select count(*) from scored where sales >= c_min_sales),
    'backed', (select count(*) from ranked),
    'over_10k', (select count(*) from ranked where fmv_usd > 10000),
    'pending_over_10k', (select n from pend),
    'floor_usd', c_floor,
    'min_sales', c_min_sales,
    'prices_refreshed_at', (select max(refreshed_at) from edition_fmv_current where collection_id = c_panini)
  ) into v_payload;

  insert into panini_top_of_market_board (id, payload, computed_at)
  values (1, v_payload, now())
  on conflict (id) do update set payload = excluded.payload, computed_at = excluded.computed_at;

  return jsonb_build_object('ok', true, 'cards', jsonb_array_length(v_payload->'cards'), 'backed', v_payload->'backed');
end;
$$;
