-- ⛔ NOT APPLIED. Queued 2026-12-24 by the MFL navigation pass (Claude cloud, attended: Trevor).
--
-- `apply_migration` was refused by the session's auto-mode check ("Destructive or Unwanted Actions"): it changes a live table and replaces live production functions.
-- Trevor approved it 2026-12-24 9:55 AM PT. The second try (~10:05 AM PT) timed out: the database connector asked for a
-- confirmation and nobody answered. Read afterwards: nothing below is live.
--
-- TO SHIP IT: 1. re-read the live bodies of the functions it replaces (`prosrc`) against the ones named in the revert
-- line, since another session may have changed them. 2. `apply_migration`, name `audit_20261224_mfl_club_catalog_and_pack_types`, with the text below this
-- header. 3. Move the file to `supabase/migrations/<recorded version>_<that name>.sql` and delete it here.
-- 4. Then write the Club walker that calls mfl_club_catalog_apply (not built: see the MFL plan, Next). Do not overwrite
-- Club divisions any other way first: the change log here is the only record of a promotion or relegation.
-- Tested on a scratch Postgres 16 on 12-24 (what it asserts: docs/strategy/collections/mfl.md, 12-24 section).

-- audit_20261224_mfl_club_catalog_and_pack_types
--
-- MFL's Clubs and Pack types, browsable (Trevor, 2026-12-24: "a smooth UI for navigating all of the MFL collections").
--   * Every Club read from MFL's contract with no holder (MFLClub.getClubData, lib/flow-items/mfl-clubs.ts):
--     RPC knew 3,556 of 11,537. mfl_club_catalog_apply writes flow_items and logs a changed division
--     (mfl_club_division_changes: promotion / relegation at a season turn).
--   * mfl_wallet_holdings.club_ids: WHICH Clubs a wallet holds (the daily squad census already read the count).
--     get_mfl_club_owner now takes the newest of: a sale's buyer, the holder read, the census.
--   * mfl_pack_type_stats: one row per Pack type (re-releases merged), refreshed once a day after the Club walk: what MFL
--     charges, sealed resale, openings, the ratings that came out, best pulls, latest sales.
--
-- anon-exec: service_role only (mfl_club_catalog_apply, mfl_wallet_holdings_apply, get_mfl_club_owner,
--   refresh_mfl_pack_type_stats) — revoked from public, anon, authenticated below.
-- Revert: re-apply mfl_wallet_holdings_apply (20261206220540) and get_mfl_club_owner (20261212020341); drop functions
--   mfl_club_catalog_apply(jsonb, timestamptz), refresh_mfl_pack_type_stats(); drop tables mfl_club_division_changes, mfl_pack_type_stats;
--   alter table mfl_wallet_holdings drop column club_ids. (The added flow_items Club rows are real Clubs and can stay.)

set local lock_timeout = '3s';

create table if not exists public.mfl_club_division_changes (
  club_id bigint not null,
  old_division integer not null,
  new_division integer not null,
  old_read_at timestamptz,
  seen_at timestamptz not null,
  primary key (club_id, seen_at)
);
alter table public.mfl_club_division_changes enable row level security;
revoke all on public.mfl_club_division_changes from public, anon, authenticated;
grant select, insert on public.mfl_club_division_changes to service_role;
comment on table public.mfl_club_division_changes is 'An MFL Club whose division differed from the last read. The change happened between old_read_at and seen_at; MFL promotes and relegates at a season turn.';

create or replace function public.mfl_club_catalog_apply(p_rows jsonb, p_now timestamptz)
returns jsonb
language sql
set search_path = public
as $$
  with incoming as (
    select (r->>'nft_id')::bigint as nft_id, r->>'name' as name, r->>'image_url' as image_url,
           r->'traits' as traits, (r->>'division')::integer as division
    from jsonb_array_elements(p_rows) r
  ), changes as (
    insert into mfl_club_division_changes (club_id, old_division, new_division, old_read_at, seen_at)
    select i.nft_id, f.division, i.division, f.traits_read_at, p_now
    from incoming i
    join flow_items f on f.collection_id = '46701f87-dc58-4edd-b38a-7b44d7acf6d4' and f.kind = 'club' and f.nft_id = i.nft_id
    where f.division is not null and i.division is not null and f.division <> i.division
    on conflict (club_id, seen_at) do nothing
    returning 1
  ), up as (
    insert into flow_items (collection_id, kind, nft_id, name, image_url, traits, division, traits_read_at, updated_at)
    select '46701f87-dc58-4edd-b38a-7b44d7acf6d4', 'club', i.nft_id, i.name, i.image_url, i.traits, i.division, p_now, p_now
    from incoming i
    on conflict (collection_id, kind, nft_id) do update
      set name = excluded.name, image_url = excluded.image_url, traits = excluded.traits,
          division = coalesce(excluded.division, flow_items.division),
          traits_read_at = excluded.traits_read_at, updated_at = excluded.updated_at
      -- the walk is daily and most Clubs never change: an unchanged row is re-stamped every third day, not rewritten daily
      where (flow_items.name, flow_items.image_url, flow_items.traits, flow_items.division)
              is distinct from (excluded.name, excluded.image_url, excluded.traits, coalesce(excluded.division, flow_items.division))
         or flow_items.traits_read_at is null or flow_items.traits_read_at < p_now - interval '3 days'
    returning (xmax = 0) as inserted
  )
  select jsonb_build_object(
    'offered', (select count(*) from incoming),
    'inserted', (select count(*) from up where inserted),
    'updated', (select count(*) from up where not inserted),
    'division_changes', (select count(*) from changes))
$$;

alter table public.mfl_wallet_holdings add column if not exists club_ids bigint[];
create index if not exists mfl_wallet_holdings_club_ids_gin on public.mfl_wallet_holdings using gin (club_ids) where club_ids is not null and club_ids <> '{}';
comment on column public.mfl_wallet_holdings.club_ids is 'Which MFL Clubs the wallet held at the last census (2026-12-24). NULL = not read yet.';

create or replace function public.mfl_wallet_holdings_apply(p_rows jsonb, p_checked_at timestamptz)
returns integer
language sql
set search_path = public
as $$
  with up as (
    insert into mfl_wallet_holdings (address, players, clubs, packs, player_ids, club_ids, checked_at)
    select r->>'address', (r->>'players')::integer, (r->>'clubs')::integer, (r->>'packs')::integer,
           coalesce(array(select (e)::bigint from jsonb_array_elements_text(r->'player_ids') e order by (e)::bigint), '{}'),
           -- a caller that sends no club_ids leaves the stored ones as they were
           case when jsonb_typeof(r->'club_ids') = 'array'
                then array(select (e)::bigint from jsonb_array_elements_text(r->'club_ids') e order by (e)::bigint) end,
           p_checked_at
    from jsonb_array_elements(p_rows) r
    on conflict (address) do update
      set players = excluded.players, clubs = excluded.clubs, packs = excluded.packs,
          player_ids = case when mfl_wallet_holdings.player_ids = excluded.player_ids then mfl_wallet_holdings.player_ids else excluded.player_ids end,
          club_ids = coalesce(excluded.club_ids, mfl_wallet_holdings.club_ids),
          checked_at = excluded.checked_at
    returning 1
  )
  select count(*)::integer from up
$$;

create or replace function public.get_mfl_club_owner(p_club_id bigint)
returns jsonb
language sql
stable
set search_path = public
as $$
  with cand as (
    -- The newest evidence wins: a sale's buyer, the holder RPC read at a sale, or the daily wallet census.
    (select s.buyer_address as address, s.sold_at as checked_at, 'sale'::text as source, 1 as pref
     from flow_item_sales s
     where s.collection_id = '46701f87-dc58-4edd-b38a-7b44d7acf6d4' and s.kind = 'club' and s.nft_id = p_club_id and s.buyer_address is not null
     order by s.sold_at desc limit 1)
    union all
    (select fi.holder_address, fi.holder_checked_at, 'wallet_check', 2
     from flow_items fi
     where fi.collection_id = '46701f87-dc58-4edd-b38a-7b44d7acf6d4' and fi.kind = 'club' and fi.nft_id = p_club_id
       and fi.holder_address is not null and fi.holder_checked_at is not null)
    union all
    (select h.address, h.checked_at, 'wallet_check', 3
     from mfl_wallet_holdings h
     where h.club_ids is not null and h.club_ids <> '{}' and h.club_ids @> array[p_club_id]
     order by h.checked_at desc limit 1)
  ), c as (
    select cand.address, cand.checked_at, cand.source from cand order by cand.checked_at desc, cand.pref limit 1
  ), w as (
    select h.* from mfl_wallet_holdings h, c where h.address = c.address
  )
  select jsonb_build_object(
    'address', c.address,
    'checked_at', c.checked_at,
    'source', c.source,
    'username', (select u.username from wallet_usernames u where u.wallet_addr = c.address limit 1),
    'kind', case
      when c.address in ('0xff8d2bbed8164db0', '0x15e71a9f7fe7d53d') then 'mfl'
      when c.address in ('0x6fec8986261ecf49') then 'unidentified'
      when exists (select 1 from flowty_excluded_addresses x where lower(x.address) = c.address) then 'system'
      else 'collector' end,
    'counted', exists (select 1 from w),
    'clubs', (select w.clubs from w),
    'players', (select w.players from w),
    'best_overall', (select w.best_overall from w),
    'top11_avg', (select w.top11_avg from w),
    'rated_85_plus', (select w.rated_85_plus from w),
    'stats_at', (select w.stats_at from w),
    'best', coalesce((
      select jsonb_agg(jsonb_build_object('nft_id', b.nft_id, 'name', b.name, 'overall', b.overall, 'positions', b.positions) order by b.overall desc, b.nft_id)
      from (
        select fi.nft_id, fi.name, fi.overall, fi.positions
        from w cross join lateral unnest(w.player_ids) as u(pid)
        join flow_items fi on fi.collection_id = '46701f87-dc58-4edd-b38a-7b44d7acf6d4' and fi.kind = 'player' and fi.nft_id = u.pid
        where fi.overall is not null
        order by fi.overall desc, fi.nft_id
        limit 11
      ) b
    ), '[]'::jsonb)
  )
  from c
$$;

create table if not exists public.mfl_pack_type_stats (
  id bigint primary key,
  template_ids bigint[] not null,
  name text not null,
  type text,
  image_url text,
  is_openable boolean not null,
  slots jsonb,
  minted integer,
  mfl_price_usd numeric,
  mfl_last_sold_at timestamptz,
  mfl_sold_30d integer not null,
  resale_median_usd numeric,
  resales_30d integer not null,
  last_resale_at timestamptz,
  opened_30d integer not null,
  opened_90d integer not null,
  openers_90d integer not null,
  pulled_rated_90d integer not null,
  ratings jsonb not null,
  best jsonb not null,
  sales jsonb not null,
  computed_at timestamptz not null
);
alter table public.mfl_pack_type_stats enable row level security;
revoke all on public.mfl_pack_type_stats from public, anon, authenticated;
grant select, insert, update, delete on public.mfl_pack_type_stats to service_role;
comment on table public.mfl_pack_type_stats is 'One row per MFL Pack type (templates with the same name and slots merged under the lowest id). ratings / best = Players from openings RPC could match to a delivery, last 90 days. Rebuilt daily by refresh_mfl_pack_type_stats().';

create or replace function public.refresh_mfl_pack_type_stats()
returns integer
language plpgsql
set search_path = public
set statement_timeout = '90s'
as $$
declare
  n integer;
begin
  create temp table _mfl_pts on commit drop as
  with t0 as (
    select t.*, min(t.id) over (partition by t.name, coalesce(t.slots, '[]'::jsonb)) as canon_id,
           (select coalesce(sum((sl->>'count')::int), 0) from jsonb_array_elements(coalesce(t.slots, '[]'::jsonb)) sl where upper(sl->>'type') <> 'CLUB') as yield_players
    from mfl_pack_templates t
  ), ty as (
    select t.canon_id as id, array_agg(t.id order by t.id) as template_ids, max(t.name) as name,
           (array_agg(t.type order by t.id desc))[1] as type,
           (array_agg(t.image_url order by t.id desc) filter (where t.image_url is not null))[1] as image_url,
           bool_or(t.is_openable) as is_openable,
           (array_agg(t.slots order by t.id desc))[1] as slots,
           sum(t.current_supply)::integer as minted
    from t0 t
    -- MFL's own test templates and types never minted are not products
    where t.name !~* 'testing'
    group by t.canon_id
    having sum(coalesce(t.current_supply, 0)) > 0
  ), s as materialized (
    select t.canon_id as id, x.nft_id, x.price_usd, x.sold_at, x.is_primary, x.transaction_hash
    from flow_item_sales x
    join mfl_pack_mints m on m.pack_id = x.nft_id
    join t0 t on t.id = m.template_id
    where x.collection_id = '46701f87-dc58-4edd-b38a-7b44d7acf6d4' and x.kind = 'pack' and x.sold_at >= now() - interval '90 days'
  ), sa as (
    select s.id,
           (array_agg(s.price_usd order by s.sold_at desc) filter (where s.is_primary))[1] as mfl_price_usd,
           max(s.sold_at) filter (where s.is_primary) as mfl_last_sold_at,
           count(*) filter (where s.is_primary and s.sold_at >= now() - interval '30 days')::integer as mfl_sold_30d,
           round((percentile_cont(0.5) within group (order by s.price_usd) filter (where not s.is_primary and s.price_usd >= 1 and s.sold_at >= now() - interval '30 days'))::numeric, 2) as resale_median_usd,
           count(*) filter (where not s.is_primary and s.price_usd >= 1 and s.sold_at >= now() - interval '30 days')::integer as resales_30d,
           max(s.sold_at) filter (where not s.is_primary and s.price_usd >= 1) as last_resale_at
    from s group by s.id
  ), sr as (
    select q.id, jsonb_agg(jsonb_build_object('nft_id', q.nft_id, 'price_usd', q.price_usd, 'sold_at', q.sold_at, 'is_primary', q.is_primary, 'tx', q.transaction_hash) order by q.sold_at desc) as sales
    from (select s.*, row_number() over (partition by s.id order by s.sold_at desc) as rn from s where s.price_usd > 0.02) q
    where q.rn <= 15 group by q.id
  ), o as materialized (
    -- the deliveries to an opener up to its next opening, at most 300 blocks on (as refresh_mfl_pack_returns)
    select o.open_tx, o.opener, o.block_height as h, o.opened_at,
           least(o.block_height + 300,
                 coalesce(lead(o.block_height) over (partition by o.opener order by o.block_height) - 1, o.block_height + 300)) as until,
           m.template_id
    from mfl_pack_opens o
    left join mfl_pack_mints m on m.pack_id = o.pack_id
    where o.opened_at >= now() - interval '91 days'
  ), ow as (
    select o.*, t.canon_id as id, t.yield_players from o join t0 t on t.id = o.template_id where o.opened_at >= now() - interval '90 days'
  ), oa as (
    select ow.id, count(*)::integer as opened_90d, count(*) filter (where ow.opened_at >= now() - interval '30 days')::integer as opened_30d,
           count(distinct ow.opener)::integer as openers_90d
    from ow group by ow.id
  ), got as (
    select ow.open_tx, ow.id, ow.yield_players, array_agg(pid) as ids, max(d.delivered_at) as delivered_at
    from ow
    join mfl_player_deliveries d on d.to_address = ow.opener and d.block_height between ow.h and ow.until
    cross join lateral unnest(d.player_ids) as pid
    where ow.yield_players > 0
    group by ow.open_tx, ow.id, ow.yield_players
  ), pl as materialized (
    -- ratings from the narrow facets table (flow_items cost 22 of 32 s cold here, 2026-12-24); names only for the best 8
    select g.id, pid as nft_id, g.delivered_at, x.overall, x.positions
    from got g cross join lateral unnest(g.ids) as pid
    join mfl_player_facets x on x.nft_id = pid
    where cardinality(g.ids) = g.yield_players and x.overall is not null
  ), rt as (
    select b.id, sum(b.n)::integer as rated, jsonb_agg(jsonb_build_object('band', b.band, 'players', b.n) order by b.band) as ratings
    from (select pl.id, case when pl.overall >= 85 then 85 when pl.overall >= 75 then 75 when pl.overall >= 65 then 65 when pl.overall >= 55 then 55 else 0 end as band, count(*) as n
          from pl group by 1, 2) b
    group by b.id
  ), bp as (
    select q.id, jsonb_agg(jsonb_build_object('nft_id', q.nft_id,
             'name', (select fi.name from flow_items fi where fi.collection_id = '46701f87-dc58-4edd-b38a-7b44d7acf6d4' and fi.kind = 'player' and fi.nft_id = q.nft_id),
             'overall', q.overall, 'positions', q.positions, 'delivered_at', q.delivered_at) order by q.overall desc, q.delivered_at desc, q.nft_id) as best
    from (select pl.*, row_number() over (partition by pl.id order by pl.overall desc, pl.delivered_at desc, pl.nft_id) as rn from pl) q
    where q.rn <= 8 group by q.id
  )
  select ty.id, ty.template_ids, ty.name, ty.type, ty.image_url, ty.is_openable, ty.slots, ty.minted,
         sa.mfl_price_usd, sa.mfl_last_sold_at, coalesce(sa.mfl_sold_30d, 0) as mfl_sold_30d,
         sa.resale_median_usd, coalesce(sa.resales_30d, 0) as resales_30d, sa.last_resale_at,
         coalesce(oa.opened_30d, 0) as opened_30d, coalesce(oa.opened_90d, 0) as opened_90d, coalesce(oa.openers_90d, 0) as openers_90d,
         coalesce(rt.rated, 0) as pulled_rated_90d, coalesce(rt.ratings, '[]'::jsonb) as ratings,
         coalesce(bp.best, '[]'::jsonb) as best, coalesce(sr.sales, '[]'::jsonb) as sales, now() as computed_at
  from ty
  left join sa on sa.id = ty.id
  left join sr on sr.id = ty.id
  left join oa on oa.id = ty.id
  left join rt on rt.id = ty.id
  left join bp on bp.id = ty.id;

  get diagnostics n = row_count;
  -- An empty rebuild means the template catalog read as empty: keep the old rows.
  if n = 0 then raise exception 'refresh_mfl_pack_type_stats: no pack type'; end if;
  delete from mfl_pack_type_stats where true;
  insert into mfl_pack_type_stats select * from _mfl_pts;
  return n;
end
$$;

revoke all on function public.mfl_club_catalog_apply(jsonb, timestamptz), public.mfl_wallet_holdings_apply(jsonb, timestamptz), public.get_mfl_club_owner(bigint), public.refresh_mfl_pack_type_stats() from public, anon, authenticated;
grant execute on function public.mfl_club_catalog_apply(jsonb, timestamptz), public.mfl_wallet_holdings_apply(jsonb, timestamptz), public.get_mfl_club_owner(bigint), public.refresh_mfl_pack_type_stats() to service_role;
