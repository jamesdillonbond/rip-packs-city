-- ⛔ NOT APPLIED. Queued 2026-12-24 by the MFL navigation pass (Claude cloud, attended: Trevor).
--
-- `apply_migration` was refused by the session's auto-mode check ("Destructive or Unwanted Actions"): it replaces live production functions.
-- Nothing below is live; the shipped pages do not need it. It needs Trevor's yes.
--
-- TO SHIP IT: 1. re-read the live bodies of the functions it replaces (`prosrc`) against the ones named in the revert
-- line, since another session may have changed them. 2. `apply_migration`, name `audit_20261224_mfl_season_turns`, with the text below this
-- header. 3. Move the file to `supabase/migrations/<recorded version>_<that name>.sql` and delete it here.
-- Tested on a scratch Postgres 16 on 12-24 (what it asserts: docs/strategy/collections/mfl.md, 12-24 section).

-- audit_20261224_mfl_season_turns
--
-- MFL's season turns, recorded. Every MFL Player ages a year when a season turns (MFL, 2026-12-06, @playMFL:
-- "every player gets a year older" at the Season 19 rollover). RPC's detector (get_mfl_last_age_turn, 12-11) needed
-- 200+ Players re-read older on ONE Pacific day; the age log only began on 12-11, days after the turn, so the
-- changes trickled in at 4-73 a day and the 12-21 read concluded "each Player ages on its own date". Wrong:
--   * all 198 logged changes had their OLD read at or before the walk that ended 2026-12-08 06:09Z (12-07 10:09 PM PT);
--   * of 1,725 Players first seen listed AFTER 12-08 23:47Z and re-read since 12-12, 0 changed age;
--   * of 160 seen only before the turn and re-read since 12-12, 126 changed, every one by exactly +1.
-- So the turn sits between 12-07 10:09 PM PT and 12-08 3:48 PM PT, and ~4,300 stored ages are a year too young.
--
-- What changes:
--   1. mfl_season_turns: one row per turn, with the two reads that bound it.
--   2. mfl_detect_season_turn(): records a new turn when 25+ Players re-read since the last one are exactly one year
--      older AND one moment separates every old read from every new read (max old < min new). A per-Player trickle
--      can never satisfy that. Called by the daily age-multiplier refresh.
--   3. get_mfl_last_age_turn() reads the table (signature kept; both TypeScript callers unchanged).
--   4. get_mfl_player_age(): a Player's age now = the age read + the turns since the read.
--   5. mfl_refresh_age_multipliers: age at sale counts every recorded turn between the sale and the read.
--   6. mfl_api_sync_targets: after Players with no age, re-read those last read before the latest turn.
--
-- anon-exec: service_role only (get_mfl_last_age_turn, get_mfl_player_age, mfl_detect_season_turn,
--   mfl_refresh_age_multipliers, mfl_api_sync_targets) — revoked from public, anon, authenticated below.
-- Revert: re-apply the bodies of 20261212021256 (get_mfl_last_age_turn), 20261212024745 (mfl_refresh_age_multipliers),
--   20261206184050 (mfl_api_sync_targets); drop function get_mfl_player_age(bigint), mfl_detect_season_turn();
--   drop table mfl_season_turns.

create table if not exists public.mfl_season_turns (
  turned_before timestamptz primary key,
  turned_after timestamptz not null,
  season integer,
  players_seen integer,
  source text not null,
  recorded_at timestamptz not null default now(),
  check (turned_after < turned_before)
);
alter table public.mfl_season_turns enable row level security;
revoke all on public.mfl_season_turns from public, anon, authenticated;
grant select, insert on public.mfl_season_turns to service_role;
comment on table public.mfl_season_turns is 'When MFL''s season turned (every Player ages a year). turned_after = the last read RPC knows was before the turn, turned_before = the first read known to be after it. An age read before turned_before is a year old.';

insert into public.mfl_season_turns (turned_before, turned_after, season, players_seen, source)
values ('2026-12-08 23:47:59+00', '2026-12-08 06:09:20+00', 19, 198,
        'Age log 12-12..12-24 (198 changes, all +1, none with an old read after turned_after) + MFL''s own Season 19 rollover notice of 2026-12-06')
on conflict (turned_before) do nothing;

create or replace function public.mfl_detect_season_turn()
returns timestamptz
language plpgsql
set search_path = public
as $$
declare
  v_last timestamptz;
  v_n integer;
  v_after timestamptz;
  v_before timestamptz;
begin
  select max(t.turned_before) into v_last from mfl_season_turns t;
  select count(distinct c.player_id), max(c.old_read_at), min(c.new_read_at)
    into v_n, v_after, v_before
  from mfl_player_age_changes c
  where c.new_age = c.old_age + 1 and (v_last is null or c.old_read_at >= v_last);
  if v_n >= 25 and v_after < v_before then
    insert into mfl_season_turns (turned_before, turned_after, season, players_seen, source)
    values (v_before, v_after, (select max(t.season) + 1 from mfl_season_turns t), v_n, 'Detected from the age log')
    on conflict (turned_before) do nothing;
    return v_before;
  end if;
  return null;
end
$$;

create or replace function public.get_mfl_last_age_turn(p_min_players integer default 200)
returns timestamptz
language sql
stable
set search_path = public
as $$
  -- p_min_players is kept for the callers' signature; the turns are recorded rows since 2026-12-24.
  select max(t.turned_before) from mfl_season_turns t
$$;
comment on function public.get_mfl_last_age_turn(integer) is 'The first read known to be after MFL''s latest season turn (mfl_season_turns). An age read before it is at least a year old.';

create or replace function public.get_mfl_player_age(p_player_id bigint)
returns jsonb
language sql
stable
set search_path = public
as $$
  select jsonb_build_object(
    'age', a.age,
    'read_at', a.read_at,
    'turns_since', (select count(*) from mfl_season_turns t where t.turned_before > a.read_at),
    'last_turn', (select max(t.turned_before) from mfl_season_turns t where t.turned_before > a.read_at))
  from mfl_player_api a
  where a.player_id = p_player_id and a.age is not null
$$;
comment on function public.get_mfl_player_age(bigint) is 'One MFL Player''s age as RPC last read it, and how many season turns (a year each) have passed since that read. NULL = age never read.';

create or replace function public.mfl_api_sync_targets(p_limit integer default 300)
returns table(player_id bigint)
language sql
stable
set search_path = public
as $$
  -- 1. Players whose current age RPC lacks (or read over 60 days ago), most recently sold first.
  --    Sales under $1 are left out: they are transfers and penny Players, where age moves nothing.
  -- 2. (2026-12-24) Then Players whose age was read before MFL's latest season turn, highest rated first.
  with turn as (
    select max(t.turned_before) as at from mfl_season_turns t
  ), sold as (
    select s.nft_id, 1 as arm, extract(epoch from max(s.sold_at)) as ord
    from flow_item_sales s
    left join mfl_player_api a on a.player_id = s.nft_id
    where s.collection_id = '46701f87-dc58-4edd-b38a-7b44d7acf6d4'
      and s.kind = 'player'
      and s.price_usd >= 1
      and s.sold_at >= now() - interval '45 days'
      and (a.player_id is null or a.read_at < now() - interval '60 days')
    group by s.nft_id
  ), old_age as (
    select a.player_id as nft_id, 2 as arm, coalesce(a.overall, 0)::numeric as ord
    from mfl_player_api a, turn
    where turn.at is not null and a.read_at < turn.at
      and not exists (select 1 from sold s where s.nft_id = a.player_id)
  )
  select u.nft_id
  from (select * from sold union all select * from old_age) u
  order by u.arm, u.ord desc, u.nft_id
  limit greatest(1, least(p_limit, 2000))
$$;

create or replace function public.mfl_refresh_age_multipliers()
returns jsonb
language plpgsql
set search_path = public
set statement_timeout = '90s'
as $function$
declare
  v_now timestamptz := now();
  v_bands integer;
  v_sales bigint;
  v_turn timestamptz;
begin
  -- A new season turn is recorded here, once a day, before the fit uses it (2026-12-24).
  perform public.mfl_detect_season_turn();
  v_turn := public.get_mfl_last_age_turn(200);
  with s as materialized (
    select s.nft_id, s.price_usd, s.sold_at, s.overall_at_sale as overall, public.mfl_position_group(s.positions_at_sale) as grp
    from flow_item_sales s
    where s.collection_id = '46701f87-dc58-4edd-b38a-7b44d7acf6d4' and s.kind = 'player' and not s.is_primary
      and s.overall_at_sale is not null and s.price_usd > 0.02 and s.sold_at >= v_now - interval '105 days'
  ), g as materialized (
    -- each rating + position group's sales in time order, so a sale's 30-day comparables come from
    -- its own group (~100 sales) instead of a scan of every sale (2026-12-11: 54 s → ~2 s, same fit)
    select s.overall, s.grp, array_agg(s.sold_at order by s.sold_at) as times, array_agg(s.price_usd order by s.sold_at) as prices
    from s group by s.overall, s.grp
  ), d as materialized (
    select unnest(d.player_ids) as pid, d.delivered_at from mfl_player_deliveries d where d.delivered_at >= v_now - interval '170 days'
  ), t as (
    -- the sales to learn from: last 75 days, NOT a fresh pull, age at sale = the age read from MFL,
    -- moved one year for every season turn that falls between the sale and the read
    select s.*, public.mfl_current_age_band(
             a.age
             + (select count(*) from mfl_season_turns x where x.turned_before > a.read_at and x.turned_before <= s.sold_at)::integer
             - (select count(*) from mfl_season_turns x where x.turned_before > s.sold_at and x.turned_before <= a.read_at)::integer) as age_band
    from s join mfl_player_api a on a.player_id = s.nft_id and a.age is not null
    where s.sold_at >= v_now - interval '75 days'
      and not exists (select 1 from d where d.pid = s.nft_id and d.delivered_at between s.sold_at - interval '90 days' and s.sold_at)
  ), r as (
    select t.age_band, t.price_usd / b.med as ratio
    from t
    join g on g.overall = t.overall and g.grp is not distinct from t.grp
    cross join lateral (
      select count(*) as n, percentile_cont(0.5) within group (order by u.p) as med
      from unnest(g.times, g.prices) as u(ts, p)
      where u.ts >= t.sold_at - interval '30 days' and u.ts < t.sold_at
    ) b
    where b.n >= 3 and b.med > 0
  ), agg as (
    select age_band, count(*)::integer as sales, round((percentile_cont(0.5) within group (order by ratio))::numeric, 3) as multiplier
    from r group by age_band
  ), up as (
    insert into mfl_age_multipliers (age_band, sales, multiplier, computed_at)
    select age_band, sales, multiplier, v_now from agg
    on conflict (age_band) do update set sales = excluded.sales, multiplier = excluded.multiplier, computed_at = excluded.computed_at
    returning sales
  )
  select count(*), coalesce(sum(sales), 0) into v_bands, v_sales from up;

  -- A band with no sale to learn from this time keeps no stale multiplier.
  if v_sales > 0 then
    update mfl_age_multipliers set sales = 0, multiplier = null, computed_at = v_now where computed_at < v_now;
  end if;

  return jsonb_build_object('bands', v_bands, 'sales', v_sales, 'turn', v_turn);
end
$function$;

revoke all on function public.mfl_detect_season_turn(), public.get_mfl_player_age(bigint), public.get_mfl_last_age_turn(integer), public.mfl_api_sync_targets(integer), public.mfl_refresh_age_multipliers() from public, anon, authenticated;
grant execute on function public.mfl_detect_season_turn(), public.get_mfl_player_age(bigint), public.get_mfl_last_age_turn(integer), public.mfl_api_sync_targets(integer), public.mfl_refresh_age_multipliers() to service_role;
