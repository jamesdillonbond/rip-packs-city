-- audit_20261213_panini_top_of_market
-- 2026-12-13 (Cowork cloud; Trevor: "Build it now"). Panini Top of Market: the 50 highest published Panini
-- prices that at least 3 counted sales stand behind. Held back on 12-06 because no price above $10,000 had
-- published under the sales-backed rule (20261206175927, 20261206192754); the 12-13 week read found 8.
--
-- A counted sale is the rule's own: amount > 0 and neither account flagged for circular trading
-- (big_spender_wallets.reciprocal_flag), the same predicate as panini_sales_backed_price. Cards with fewer
-- than 3 counted sales are left off however high their price reads (229 of the 576 editions at $1,000+ have
-- no counted sale at all on 12-13: 1/1s priced off an ask). `pending_over_10k` counts cards whose counted
-- sales back a price above $10,000 but which carry no published price yet (not re-read since the rule).
--
-- Reads edition_fmv_current (the hourly latest-price cache), panini_sales, panini_editions,
-- panini_product_rollup and mv_panini_market_board (asks confirmed in the last 7 days). ~17k buffers.
-- One jsonb row, rebuilt hourly at :45 as cron_heavy through a logged wrapper (pipeline panini-top-of-market).
--
-- Revert: SET LOCAL ROLE cron_heavy; SELECT cron.unschedule('rpc-panini-top-of-market'); RESET ROLE;
--   DROP FUNCTION public.run_panini_top_of_market_logged(); DROP FUNCTION public.refresh_panini_top_of_market();
--   DROP TABLE public.panini_top_of_market_board;
--   DELETE FROM public.pipeline_cadence_watchlist WHERE pipeline = 'panini-top-of-market';

create table if not exists public.panini_top_of_market_board (
  id smallint primary key default 1 check (id = 1),
  payload jsonb not null,
  computed_at timestamptz not null default now()
);
alter table public.panini_top_of_market_board enable row level security;
revoke all on public.panini_top_of_market_board from anon, authenticated;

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
           s.sales, s.last_usd, s.last_at
    from cand
    join editions e on e.id = cand.edition_id
    cross join lateral (
      select count(*) as sales,
             (array_agg(q.amount_usd order by q.sold_at desc))[1] as last_usd,
             max(q.sold_at) as last_at
      from (select ps.amount_usd, ps.sold_at
              from panini_sales ps
             where ps.edition_external_id = e.external_id
               and ps.amount_usd > 0
               and not exists (select 1 from flagged f where f.k in (lower(ps.buyer), lower(ps.seller)))) q
    ) s
  ), ranked as (
    select sc.*, row_number() over (order by sc.fmv_usd desc, sc.sales desc, sc.external_id) as rk
    from scored sc
    where sc.sales >= c_min_sales
  ), cards as (
    select r.rk, r.external_id, r.player_name, r.set_name, r.fmv_usd, r.priced_at, r.sales, r.last_usd, r.last_at,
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
                'sales', c.sales, 'last_sale_usd', c.last_usd, 'last_sale_at', c.last_at,
                'mint_cap', c.mint_cap, 'product', c.product, 'product_slug', c.product_slug, 'sport', c.sport,
                'low_ask_usd', c.low_ask_usd, 'listed', c.listed_count, 'ask_confirmed_at', c.ask_confirmed_at)
              order by c.rk), '[]'::jsonb) from cards c),
    'candidates', (select count(*) from scored),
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

create or replace function public.run_panini_top_of_market_logged()
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_started timestamptz := clock_timestamp();
  v_out jsonb;
  v_ok boolean := true;
  v_err text;
begin
  begin
    v_out := refresh_panini_top_of_market();
  exception when query_canceled or others then
    v_ok := false;
    v_err := SQLSTATE || ': ' || SQLERRM;
  end;
  perform log_pipeline_run('panini-top-of-market', v_started,
                           case when v_ok then nullif(v_out->>'backed', '')::int end,
                           case when v_ok then nullif(v_out->>'cards', '')::int end, NULL,
                           v_ok, v_err, 'panini_blockchain', NULL, NULL,
                           jsonb_build_object('duration_ms', (extract(epoch from clock_timestamp() - v_started) * 1000)::int));
  return coalesce(v_out, jsonb_build_object('ok', false, 'error', v_err));
end;
$$;

-- anon-exec: revoked (refresh_panini_top_of_market) — new SECURITY DEFINER writer; revoked from PUBLIC, anon, authenticated.
-- anon-exec: revoked (run_panini_top_of_market_logged) — new SECURITY DEFINER wrapper; revoked from PUBLIC, anon, authenticated.
revoke execute on function public.refresh_panini_top_of_market() from public, anon, authenticated;
revoke execute on function public.run_panini_top_of_market_logged() from public, anon, authenticated;
grant execute on function public.refresh_panini_top_of_market() to service_role, cron_heavy;
grant execute on function public.run_panini_top_of_market_logged() to service_role, cron_heavy;

comment on function public.refresh_panini_top_of_market() is
  'Panini Top of Market (2026-12-13): the 50 highest published Panini prices with at least 3 counted sales (no account flagged for circular trading), into panini_top_of_market_board (one jsonb row). pg_cron rpc-panini-top-of-market (cron_heavy, hourly at :45) through run_panini_top_of_market_logged().';

set local role cron_heavy;
select cron.schedule('rpc-panini-top-of-market', '45 * * * *', $c$SELECT public.run_panini_top_of_market_logged()$c$);
reset role;

insert into public.pipeline_cadence_watchlist (pipeline, max_silent_minutes, max_minutes_without_success, severity, is_active, notes)
values ('panini-top-of-market', 150, 300, 'info', true, 'pg_cron rpc-panini-top-of-market (cron_heavy, hourly at :45) -> run_panini_top_of_market_logged() (2026-12-13). Board /insights/panini-top-of-market shows its rebuild time.')
on conflict (pipeline) do nothing;

do $mig$
begin
  if (select count(*) from cron.job where jobname = 'rpc-panini-top-of-market' and username = 'cron_heavy' and active
        and command = 'SELECT public.run_panini_top_of_market_logged()') <> 1 then
    raise exception 'post-condition: rpc-panini-top-of-market must call its logged wrapper as cron_heavy';
  end if;
end
$mig$;
