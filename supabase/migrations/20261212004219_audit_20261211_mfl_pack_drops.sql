-- audit_20261211_mfl_pack_drops
--
-- "Packs MFL sold · 30 days" on /mfl/overview (2026-12-11): MFL's own (primary) Pack sales by Pack
-- type — price, how many, to how many buyers, how many of them are already opened, first and last
-- sale. The Top Shot / Panini pack-drop boards' counterpart for MFL.
--
-- ⚠ THE TEMPLATE COMES FROM THE MINT, NOT THE SALE ROW. 968 of 970 primary Pack sales without a
-- pack_template_id (30 days to 12-11) are Packs that were opened before the indexer read their
-- traits (no flow_items row at all); mfl_pack_mints carries the template for every minted Pack.
-- So the type is coalesce(sale.pack_template_id, mint.template_id); a sale with neither is one row
-- with a NULL template (2 sales on 12-11), labelled honestly by the page.
-- Opened = an mfl_pack_opens row inside the window (a Pack cannot be opened before it is sold).
-- Measured 12-11 ~4:45 PM PT: 1,180 sales, 11 types.
--
-- anon-exec: revoked (get_mfl_pack_drops) — service_role only, like every other flow_items reader.
-- Revert: drop function public.get_mfl_pack_drops(integer);

create or replace function public.get_mfl_pack_drops(p_days integer default 30)
returns table (
  template_id bigint,
  name text,
  pack_type text,
  sold integer,
  usd numeric,
  median_usd numeric,
  buyers integer,
  opened integer,
  first_sold_at timestamptz,
  last_sold_at timestamptz
)
language sql
stable
set search_path = public
as $$
  with w as (
    select now() - make_interval(days => greatest(1, least(coalesce(p_days, 30), 90))) as since
  ), s as (
    select coalesce(x.pack_template_id, m.template_id) as tpl, x.nft_id, x.price_usd, x.buyer_address, x.sold_at
    from flow_item_sales x
    cross join w
    left join mfl_pack_mints m on m.pack_id = x.nft_id
    where x.collection_id = '46701f87-dc58-4edd-b38a-7b44d7acf6d4'
      and x.kind = 'pack' and x.is_primary
      and x.sold_at >= w.since
  ), o as (
    select distinct p.pack_id from mfl_pack_opens p cross join w where p.opened_at >= w.since
  )
  select s.tpl, t.name, t.type,
         count(*)::integer,
         round(sum(s.price_usd), 2),
         round((percentile_cont(0.5) within group (order by s.price_usd))::numeric, 2),
         count(distinct s.buyer_address)::integer,
         count(o.pack_id)::integer,
         min(s.sold_at), max(s.sold_at)
  from s
  left join mfl_pack_templates t on t.id = s.tpl
  left join o on o.pack_id = s.nft_id
  group by s.tpl, t.name, t.type
  order by max(s.sold_at) desc
$$;

comment on function public.get_mfl_pack_drops(integer) is
  'MFL''s own (primary) Pack sales by Pack type over p_days (1–90): sold, USD, median price, buyers, opened since, first/last sale. Type from the sale row, else from mfl_pack_mints.';

revoke execute on function public.get_mfl_pack_drops(integer) from public, anon, authenticated;
grant execute on function public.get_mfl_pack_drops(integer) to service_role;
