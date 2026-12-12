-- audit_20261211_mfl_daily_activity
--
-- MFL "Day by day · 30 days" on /mfl/overview (2026-12-11, Trevor: "keep pushing … features from
-- other collections we have yet to bring over"). The other collections' Analytics pages chart
-- sales by day; MFL had only 30-day totals. One row per Pacific day, oldest first, every day
-- present (a day with no sale is a real zero, not a gap):
--   player_usd / club_usd     secondary + primary sales of Players / Clubs
--   pack_resale_usd           sealed Packs sold collector to collector
--   pack_primary_usd          Packs sold by MFL itself
--   sales / buyers            sale count and distinct buyers that day
--   openings / openers        Pack openings (mfl_pack_opens) and distinct openers
-- One-cent wallet-to-wallet transfers are left out, exactly as get_flow_item_overview does
-- (not is_primary and price_usd <= 0.02), so the bars add up to the "Last 30 days" totals.
-- Measured 12-11 4:30 PM PT: 1,779 buffers (9,332 sales + 12,294 openings over 30 days).
--
-- anon-exec: revoked (get_mfl_daily_activity) — service_role only, like every other flow_items reader.
-- Revert: drop function public.get_mfl_daily_activity(integer);

create or replace function public.get_mfl_daily_activity(p_days integer default 30)
returns table (
  day date,
  player_usd numeric,
  club_usd numeric,
  pack_resale_usd numeric,
  pack_primary_usd numeric,
  sales integer,
  buyers integer,
  openings integer,
  openers integer
)
language sql
stable
set search_path = public
as $$
  with b as (
    select greatest(1, least(coalesce(p_days, 30), 90)) as n,
           (now() at time zone 'America/Los_Angeles')::date as today
  ), days as (
    select (b.today - g)::date as d
    from b cross join lateral generate_series(0, b.n - 1) as g
  ), lo as (
    select ((b.today - (b.n - 1))::timestamp at time zone 'America/Los_Angeles') as since from b
  ), s as (
    select (x.sold_at at time zone 'America/Los_Angeles')::date as d, x.kind, x.is_primary, x.price_usd, x.buyer_address
    from flow_item_sales x, lo
    where x.collection_id = '46701f87-dc58-4edd-b38a-7b44d7acf6d4'
      and x.sold_at >= lo.since
      and not (not x.is_primary and x.price_usd <= 0.02)
  ), sd as (
    select d,
           round(coalesce(sum(price_usd) filter (where kind = 'player'), 0), 2) as player_usd,
           round(coalesce(sum(price_usd) filter (where kind = 'club'), 0), 2) as club_usd,
           round(coalesce(sum(price_usd) filter (where kind = 'pack' and not is_primary), 0), 2) as pack_resale_usd,
           round(coalesce(sum(price_usd) filter (where kind = 'pack' and is_primary), 0), 2) as pack_primary_usd,
           count(*)::integer as sales,
           count(distinct buyer_address)::integer as buyers
    from s group by d
  ), o as (
    select (p.opened_at at time zone 'America/Los_Angeles')::date as d, count(*)::integer as openings, count(distinct p.opener)::integer as openers
    from mfl_pack_opens p, lo
    where p.opened_at >= lo.since
    group by 1
  )
  select days.d,
         coalesce(sd.player_usd, 0), coalesce(sd.club_usd, 0), coalesce(sd.pack_resale_usd, 0), coalesce(sd.pack_primary_usd, 0),
         coalesce(sd.sales, 0), coalesce(sd.buyers, 0), coalesce(o.openings, 0), coalesce(o.openers, 0)
  from days left join sd on sd.d = days.d left join o on o.d = days.d
  order by days.d
$$;

comment on function public.get_mfl_daily_activity(integer) is
  'MFL sales (USD by Players / Clubs / Pack resale / Packs sold by MFL) and Pack openings per Pacific day, last p_days (1–90), every day present. One-cent transfers out, as get_flow_item_overview.';

revoke execute on function public.get_mfl_daily_activity(integer) from public, anon, authenticated;
grant execute on function public.get_mfl_daily_activity(integer) to service_role;
