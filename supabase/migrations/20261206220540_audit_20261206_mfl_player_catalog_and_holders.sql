-- audit_20261206_mfl_player_catalog_and_holders
--
-- Two reads RPC could not make before 2026-12-06, both verified against the deployed contract
-- (0x8ebcbfd516b1da27 MFLPlayer, read 12-06):
--
--  1. EVERY Player's traits, with no holder. `MFLPlayer.getPlayerData(id)` and
--     `MFLPlayer.resolveViewFromData(Type<MetadataViews.Traits>(), playerData:)` are public, so a
--     Player's name, rating, positions and stats are readable for any id. RPC knew 149,836 of
--     421,335 Players (only those it saw sold or pulled). lib/flow-items/mfl-catalog.ts walks the
--     id space (1..~412k and a block at 700,001+; 500 ids per script, ~4 s) and calls
--     mfl_player_catalog_apply. A rating that differs from the stored one is logged in
--     mfl_player_rating_changes with WHEN the old value was last read, so a reader can tell a
--     change seen within a week from one first noticed after months.
--  2. WHICH Players each wallet holds. Collection.getIDs() is public; one script answers for 1,000
--     addresses in ~3 s, the distributor's 91k ids included. The daily squad census now stores them
--     in mfl_wallet_holdings.player_ids (sorted), so "who holds this Player" is one GIN probe.
--
-- ⚠ holders are those in wallets RPC knows (flow_wallet_candidates) — "found", never "all".
-- ⚠ traits_read_at is advanced on EVERY offered row (a row written is a row verified): ~60k row
--   writes a day at the daily slice. Deliberate — it is what dates a rating change.
--
-- anon-exec: revoked (mfl_player_catalog_apply) — service_role only; a writer.
-- anon-exec: revoked (mfl_wallet_holdings_apply) — service_role only; a writer.
-- anon-exec: revoked (get_mfl_player_holder) — service_role only; it reads mfl_wallet_holdings, which has no anon policy.
-- Revert: drop function public.get_mfl_player_holder(bigint); drop function public.mfl_wallet_holdings_apply(jsonb, timestamptz);
--         drop function public.mfl_player_catalog_apply(jsonb, timestamptz); drop table public.mfl_player_rating_changes;
--         drop index public.mfl_wallet_holdings_player_ids; alter table public.mfl_wallet_holdings drop column player_ids;
--         (catalog rows: delete from flow_items where kind = 'player' and holder_checked_at is null and created_at >= '2026-12-06 22:00+00')

set local lock_timeout = '3s';

alter table public.mfl_wallet_holdings add column if not exists player_ids bigint[] not null default '{}';
create index if not exists mfl_wallet_holdings_player_ids on public.mfl_wallet_holdings using gin (player_ids);

create table if not exists public.mfl_player_rating_changes (
  id bigint generated always as identity primary key,
  player_id bigint not null,
  old_overall integer not null,
  new_overall integer not null,
  old_read_at timestamptz,
  seen_at timestamptz not null
);
create index if not exists mfl_player_rating_changes_seen on public.mfl_player_rating_changes (seen_at desc);
create index if not exists mfl_player_rating_changes_player on public.mfl_player_rating_changes (player_id, seen_at desc);
alter table public.mfl_player_rating_changes enable row level security;
revoke all on public.mfl_player_rating_changes from anon, authenticated;

create or replace function public.mfl_player_catalog_apply(p_rows jsonb, p_now timestamptz)
returns jsonb
language sql
security invoker
set search_path = public
as $$
  with incoming as (
    select (r->>'nft_id')::bigint as nft_id,
           r->>'name' as name,
           r->>'image_url' as image_url,
           r->'traits' as traits,
           (r->>'overall')::integer as overall,
           case when jsonb_typeof(r->'positions') = 'array' then array(select jsonb_array_elements_text(r->'positions')) else null end as positions
    from jsonb_array_elements(p_rows) r
  ), changes as (
    insert into mfl_player_rating_changes (player_id, old_overall, new_overall, old_read_at, seen_at)
    select i.nft_id, f.overall, i.overall, f.traits_read_at, p_now
    from incoming i
    join flow_items f on f.collection_id = '46701f87-dc58-4edd-b38a-7b44d7acf6d4' and f.kind = 'player' and f.nft_id = i.nft_id
    where f.overall is not null and i.overall is not null and f.overall <> i.overall
    returning 1
  ), up as (
    insert into flow_items (collection_id, kind, nft_id, name, image_url, traits, overall, positions, traits_read_at, updated_at)
    select '46701f87-dc58-4edd-b38a-7b44d7acf6d4', 'player', i.nft_id, i.name, i.image_url, i.traits, i.overall, i.positions, p_now, p_now
    from incoming i
    on conflict (collection_id, kind, nft_id) do update
      set name = excluded.name, image_url = excluded.image_url, traits = excluded.traits, overall = excluded.overall,
          positions = excluded.positions, traits_read_at = excluded.traits_read_at, updated_at = excluded.updated_at
    returning (xmax = 0) as inserted
  )
  select jsonb_build_object(
    'offered', (select count(*) from incoming),
    'written', (select count(*) from up),
    'inserted', (select count(*) from up where inserted),
    'rating_changes', (select count(*) from changes))
$$;

create or replace function public.mfl_wallet_holdings_apply(p_rows jsonb, p_checked_at timestamptz)
returns integer
language sql
security invoker
set search_path = public
as $$
  with up as (
    insert into mfl_wallet_holdings (address, players, clubs, packs, player_ids, checked_at)
    select r->>'address', (r->>'players')::integer, (r->>'clubs')::integer, (r->>'packs')::integer,
           coalesce(array(select (e)::bigint from jsonb_array_elements_text(r->'player_ids') e order by (e)::bigint), '{}'),
           p_checked_at
    from jsonb_array_elements(p_rows) r
    on conflict (address) do update
      set players = excluded.players, clubs = excluded.clubs, packs = excluded.packs,
          player_ids = case when mfl_wallet_holdings.player_ids = excluded.player_ids then mfl_wallet_holdings.player_ids else excluded.player_ids end,
          checked_at = excluded.checked_at
    returning 1
  )
  select count(*)::integer from up
$$;

create or replace function public.get_mfl_player_holder(p_player_id bigint)
returns jsonb
language sql
stable
security invoker
set search_path = public
as $$
  select jsonb_build_object(
    'address', w.address,
    'checked_at', w.checked_at,
    'username', (select u.username from wallet_usernames u where u.wallet_addr = w.address limit 1),
    'kind', case
      when w.address in ('0xff8d2bbed8164db0', '0x15e71a9f7fe7d53d') then 'mfl'
      when w.address in ('0x6fec8986261ecf49') then 'unidentified'
      when exists (select 1 from flowty_excluded_addresses x where lower(x.address) = w.address) then 'system'
      else 'collector' end)
  from mfl_wallet_holdings w
  where w.player_ids @> array[p_player_id]
  order by w.checked_at desc
  limit 1
$$;

comment on function public.get_mfl_player_holder(bigint) is
  'The wallet RPC last FOUND holding an MFL Player (daily squad census, wallets RPC knows only). NULL = not found in any wallet RPC knows — not "nobody holds it".';

revoke execute on function public.mfl_player_catalog_apply(jsonb, timestamptz) from public, anon, authenticated;
grant execute on function public.mfl_player_catalog_apply(jsonb, timestamptz) to service_role;
revoke execute on function public.mfl_wallet_holdings_apply(jsonb, timestamptz) from public, anon, authenticated;
grant execute on function public.mfl_wallet_holdings_apply(jsonb, timestamptz) to service_role;
revoke execute on function public.get_mfl_player_holder(bigint) from public, anon, authenticated;
grant execute on function public.get_mfl_player_holder(bigint) to service_role;
