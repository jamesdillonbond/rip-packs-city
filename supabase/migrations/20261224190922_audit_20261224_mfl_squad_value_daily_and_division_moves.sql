-- audit_20261224_mfl_squad_value_daily_and_division_moves
--
-- Two MFL parity steps Trevor approved 2026-12-24 11:06 AM PT ("Do it all"):
--   * mfl_squad_value_daily: each squad's estimated value once a day, the twin of the other collections' portfolio
--     value by day. The PRICES come from the caller: lib/flow-items/mfl-squad-value.ts runs the same pricing function
--     the Binder uses (compValueForPlayer) over every rating / position / fresh-pull / age combination and sends the
--     result as a price list, so this function only adds up. A second copy of the model here would drift.
--   * get_mfl_division_moves: the Clubs section's promotions and relegations, from mfl_club_division_changes.
--
-- Cost, measured 12-24 on production: 6 s and 8.3k buffers for 4,414 squads and 313k Players. The CTEs are
-- MATERIALIZED on purpose: joined straight to mfl_player_facets, the planner probed its index once per Player (55 s, 1.25M buffers).
--
-- anon-exec: service_role only (mfl_squad_values_apply, get_mfl_division_moves) — revoked from public, anon, authenticated below.
-- Revert: drop function mfl_squad_values_apply(jsonb, date, timestamptz), get_mfl_division_moves(integer, integer); drop table mfl_squad_value_daily.

create table if not exists public.mfl_squad_value_daily (
  address text not null,
  day date not null,
  value_usd numeric not null,
  players integer not null,
  priced integer not null,
  recorded_at timestamptz not null,
  primary key (address, day)
);
alter table public.mfl_squad_value_daily enable row level security;
revoke all on public.mfl_squad_value_daily from public, anon, authenticated;
grant select, insert, update, delete on public.mfl_squad_value_daily to service_role;
comment on table public.mfl_squad_value_daily is 'One row per MFL squad per Pacific day: the sum of comparable-sale averages over its Players (the Binder''s squad estimate), from that morning''s wallet census. priced of players had 3+ comparable sales; the rest add nothing. Starts 2026-12-24.';

create or replace function public.mfl_squad_values_apply(p_prices jsonb, p_day date, p_now timestamptz)
returns jsonb
language sql
set search_path = public
set statement_timeout = '90s'
as $$
  with price as materialized (
    -- key = rating | position group or - | n (not a fresh pull) or the age-at-mint band, 0 when the age is not known
    select e.key, (e.value)::numeric as usd from jsonb_each_text(p_prices) e
  ), fresh as materialized (
    select distinct pid from mfl_player_deliveries d cross join lateral unnest(d.player_ids) as pid
    where d.delivered_at >= p_now - interval '90 days'
  ), x as materialized (
    select f.nft_id, f.overall, coalesce(mfl_position_group(f.positions), '-') as grp, coalesce(mfl_age_at_mint_band(f.age_at_mint), 0) as band
    from mfl_player_facets f where f.overall is not null
  ), held as materialized (
    select h.address, u.pid from mfl_wallet_holdings h cross join lateral unnest(h.player_ids) as u(pid)
    where h.players > 0 and h.address not in ('0xff8d2bbed8164db0', '0x15e71a9f7fe7d53d')
  ), keyed as materialized (
    select held.address, x.overall || '|' || x.grp || '|' || case when fresh.pid is null then 'n' else x.band::text end as key
    from held left join x on x.nft_id = held.pid left join fresh on fresh.pid = held.pid
  ), squad as (
    select k.address, round(coalesce(sum(p.usd), 0), 2) as value_usd, count(*)::integer as players, count(p.usd)::integer as priced
    from keyed k left join price p on p.key = k.key
    group by k.address
  ), up as (
    insert into mfl_squad_value_daily (address, day, value_usd, players, priced, recorded_at)
    select s.address, p_day, s.value_usd, s.players, s.priced, p_now from squad s
    -- no price list, no row: an empty list must not record every squad at $0
    where (select count(*) from price) > 0
    on conflict (address, day) do update set value_usd = excluded.value_usd, players = excluded.players, priced = excluded.priced, recorded_at = excluded.recorded_at
    returning value_usd, players, priced
  )
  select jsonb_build_object('squads', count(*), 'players', coalesce(sum(players), 0), 'priced', coalesce(sum(priced), 0), 'value_usd', coalesce(sum(value_usd), 0)) from up
$$;

create or replace function public.get_mfl_division_moves(p_days integer default 45, p_limit integer default 24)
returns jsonb
language sql
stable
set search_path = public
as $$
  with m as materialized (
    -- a Club's latest move in the window
    select distinct on (c.club_id) c.club_id, c.old_division, c.new_division, c.old_read_at, c.seen_at
    from mfl_club_division_changes c
    where c.seen_at >= now() - make_interval(days => greatest(1, least(p_days, 365)))
    order by c.club_id, c.seen_at desc
  )
  select jsonb_build_object(
    'promoted', (select count(*) from m where new_division < old_division),
    'relegated', (select count(*) from m where new_division > old_division),
    'last_seen_at', (select max(seen_at) from m),
    'rows', coalesce((
      select jsonb_agg(jsonb_build_object('club_id', r.club_id, 'name', r.name, 'image_url', r.image_url, 'old_division', r.old_division, 'new_division', r.new_division, 'old_read_at', r.old_read_at, 'seen_at', r.seen_at) order by r.new_division, r.up desc, r.name, r.club_id)
      from (
        select m.*, (m.new_division < m.old_division) as up, f.name, f.image_url
        from m left join flow_items f on f.collection_id = '46701f87-dc58-4edd-b38a-7b44d7acf6d4' and f.kind = 'club' and f.nft_id = m.club_id
        order by m.new_division, up desc, f.name, m.club_id
        limit greatest(1, least(p_limit, 200))
      ) r
    ), '[]'::jsonb))
$$;

revoke all on function public.mfl_squad_values_apply(jsonb, date, timestamptz), public.get_mfl_division_moves(integer, integer) from public, anon, authenticated;
grant execute on function public.mfl_squad_values_apply(jsonb, date, timestamptz), public.get_mfl_division_moves(integer, integer) to service_role;
