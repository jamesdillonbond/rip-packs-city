-- audit_20261211_mfl_wallet_listings_hex_guard
--
-- get_mfl_wallet_listings: match the wallet through the repo's hex-guarded lower (CASE WHEN p_address ~* '^0x' ...)
-- instead of a bare lower() (new-migrations-do-not-lowercase-a-solana-wallet). Same result for every Flow address;
-- 20261212032833's file was corrected to the same body so file and production agree.
--
-- anon-exec: unchanged (get_mfl_wallet_listings) — CREATE OR REPLACE of an existing fn; ACL preserved, verified anon=false.
-- Revert: none needed (behaviour identical for 0x addresses).

create or replace function public.get_mfl_wallet_listings(p_address text)
returns jsonb
language sql
stable
set search_path = public
as $$
  with w as (
    select max(c.walk_finished_at) as walk from mfl_open_listings_cache c
  ), l as (
    select c.listing_id, c.player_id, c.name, c.overall, c.positions, c.age, c.price_usd, c.listed_at
    from mfl_open_listings_cache c, w
    where c.seller_address = case when p_address ~* '^0x' then lower(p_address) else p_address end and c.walk_finished_at = w.walk
      and not exists (
        select 1 from flow_item_sales s
        where s.collection_id = '46701f87-dc58-4edd-b38a-7b44d7acf6d4' and s.kind = 'player'
          and s.nft_id = c.player_id and s.sold_at > c.seen_at
      )
  )
  select case when w.walk is null or w.walk < now() - interval '30 hours' then null else
    jsonb_build_object(
      'walk_finished_at', w.walk,
      'listings', coalesce((select jsonb_agg(to_jsonb(l) order by l.price_usd, l.listing_id) from l), '[]'::jsonb)
    ) end
  from w
$$;
