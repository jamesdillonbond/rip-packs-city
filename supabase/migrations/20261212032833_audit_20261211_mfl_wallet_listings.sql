-- audit_20261211_mfl_wallet_listings
--
-- MFL binder: the Players a wallet has listed (2026-12-11), from mfl_open_listings_cache (the latest
-- complete listings census, 20261212015218). Returns null when that census is missing or more than
-- 30 hours old (the binder then says it can't tell, never "nothing listed"); otherwise
-- { walk_finished_at, listings: [...] } — this seller's listings from that census, cheapest first,
-- dropping any Player sold since the walk saw it. The census covers listings created in the 3 days
-- before the walk, so older listings are not in it; the binder says so.
--
-- anon-exec: revoked (get_mfl_wallet_listings) — service_role only, like every other flow_items reader.
-- Hex-guarded lower (the repo idiom): a Flow address is case-insensitive hex; anything else is matched as given.
-- Revert: drop function public.get_mfl_wallet_listings(text); drop index public.mfl_open_listings_cache_seller_idx;

set local lock_timeout = '3s';

create index if not exists mfl_open_listings_cache_seller_idx on public.mfl_open_listings_cache (seller_address);

create or replace function public.get_mfl_wallet_listings(p_address text)
returns jsonb
language sql
stable
set search_path = public
-- solana-lower: flow-only (MFL wallets are Flow hex addresses; the listings census stores them lowercased)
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

revoke execute on function public.get_mfl_wallet_listings(text) from public, anon, authenticated;
grant execute on function public.get_mfl_wallet_listings(text) to service_role;
