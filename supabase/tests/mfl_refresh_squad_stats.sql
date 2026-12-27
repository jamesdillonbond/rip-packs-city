-- DB invariant: the MFL census's stats run reads the Player ratings once (2026-12-27).
--   public.mfl_refresh_squad_stats()   the stats run at the end of the daily MFL census
-- The 12-27 body changes HOW flow_items is read (once, in page order, hash-joined) and nothing it answers
-- or writes. Claims it must keep:
--
--   1. THE CORE ONE. After each of nine census changes, the new body leaves every wallet's five stored
--      strength columns, its stats_at, the stored summary of MFL's own account and the function's own
--      answer exactly as the body it replaced does on the same rows (kept beside it as
--      ref_mfl_refresh_squad_stats). Each comparison also checks that the reference run CHANGED something
--      where the case says it should, so "both did nothing" cannot pass as equal.
--   2. The cases: first run; nothing changed; a Player moved between wallets; a wallet whose rated Players
--      all lost their rating (strengths cleared); an id held twice and an id with no Player row; twelve
--      Players on one rating (the eleven are the lowest ids); a wallet counted at zero Players that still
--      lists ids, and one counted above zero that lists none; a Club and another collection's Player
--      carrying a held id with a higher rating (neither is read); MFL's own account with an unread Player,
--      a missing Player row, a Club and another collection's row on its ids; MFL's own account gone (the
--      stored summary is kept and the answer says 0).
--   3. Absolute values for the wallets the cases build by hand, so the two bodies cannot be equal and
--      both wrong on them.
--   4. The function keeps its settings: SECURITY INVOKER, search_path public, the 90 s limit, and the
--      planner setting that keeps the flow_items read in page order.
--
-- The declaration of public.mfl_refresh_squad_stats below is VERBATIM from the committed migration
-- supabase/migrations/20261227195405_audit_20261227_mfl_squad_stats_reads_the_ratings_once.sql;
-- __tests__/db-invariants-drift-guard.test.ts fails CI on drift. The reference body is lines 95 to
-- 169 of supabase/migrations/20261226154858_audit_20261226_mfl_club_owner_reads_stored_top_eleven.sql,
-- literal, declared under the name ref_mfl_refresh_squad_stats.
--
-- "A second passes" between runs: now() is fixed inside one transaction, and the function tells this
-- run's rows from an earlier run's by stats_at, so every stored timestamp is moved back a second first.

BEGIN;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN CREATE ROLE anon NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN CREATE ROLE service_role NOLOGIN BYPASSRLS; END IF;
END $$;

-- Minimal copy of the production shapes the function reads and writes (column types and the two
-- flow_items indexes read from production 12-27).
create table flow_items (
  collection_id uuid not null, kind text not null, nft_id bigint not null,
  name text, overall integer, positions text[],
  primary key (collection_id, kind, nft_id)
);
create index flow_items_overall_idx on flow_items (collection_id, kind, overall) where (overall is not null);
create table mfl_unpulled_pool (id boolean primary key, summary jsonb not null, computed_at timestamptz not null);
create table mfl_wallet_holdings (
  address text primary key, players integer, clubs integer, packs integer, checked_at timestamptz, first_seen_at timestamptz,
  player_ids bigint[], best_overall integer, top11_avg numeric(5,2), rated_85_plus integer, rated_players integer, stats_at timestamptz,
  club_ids bigint[], top11_ids bigint[]
);
create index mfl_wallet_holdings_player_ids on mfl_wallet_holdings using gin (player_ids);

select setseed(0.27);
-- 60,000 Players; 4 % unrated.
insert into flow_items (collection_id, kind, nft_id, name, overall, positions)
select '46701f87-dc58-4edd-b38a-7b44d7acf6d4'::uuid, 'player', g, 'Player ' || g, case when random() < 0.04 then null else 40 + floor(random() * 55)::int end, array['ST']
from generate_series(1, 60000) g;
-- 200 Clubs (no rating), ids 1..200: the same numbers as 200 Players.
insert into flow_items (collection_id, kind, nft_id, name) select '46701f87-dc58-4edd-b38a-7b44d7acf6d4'::uuid, 'club', g, 'Club ' || g from generate_series(1, 200) g;
-- Wallets of many sizes, ids drawn without overlap: 0, 3, 10, 11, 12, 48, 200, 1000, 4800 Players.
with sizes(n, sz) as (values (1,0),(2,3),(3,10),(4,11),(5,12),(6,48),(7,200),(8,1000),(9,4800),(10,25),(11,5),(12,12))
, starts as (select n, sz, coalesce(sum(sz) over (order by n rows between unbounded preceding and 1 preceding), 0) as off from sizes)
insert into mfl_wallet_holdings (address, players, clubs, packs, checked_at, first_seen_at, player_ids, club_ids)
select '0xw' || lpad(n::text, 13, '0'), sz, 0, 0, now() - interval '10 minutes', now() - interval '9 days',
       coalesce((select array_agg(g) from generate_series(off + 1, off + sz) g), '{}'), '{}'
from starts;
-- Wallet 3 (ids 4..13): exactly ten rated Players. Wallet 4 (ids 14..24): exactly eleven.
update flow_items set overall = 50 + (nft_id % 7)::int where kind = 'player' and nft_id between 4 and 24;
-- MFL's own account: excluded from the squads; 5,000 Players (ids 50001..55000).
insert into mfl_wallet_holdings (address, players, clubs, packs, checked_at, first_seen_at, player_ids, club_ids)
values ('0xff8d2bbed8164db0', 5000, 0, 0, now() - interval '10 minutes', now() - interval '9 days', (select array_agg(g) from generate_series(50001, 55000) g), '{}');
analyze flow_items, mfl_unpulled_pool, mfl_wallet_holdings;

create function pg_temp.a_second_passes() returns void language sql as $f$
  update mfl_wallet_holdings set checked_at = checked_at - interval '1 second', first_seen_at = first_seen_at - interval '1 second', stats_at = stats_at - interval '1 second';
  update mfl_unpulled_pool set computed_at = computed_at - interval '1 second';
$f$;

-- ── The body the migration replaced (20261226154858, lines 95 to 169), literal, under another name ──
CREATE OR REPLACE FUNCTION public.ref_mfl_refresh_squad_stats()
returns jsonb
language plpgsql
security invoker
set search_path = public
-- Measured on prod 12-06: 10.2 s cold, 4.5 s warm (~400k joins). service_role's own limit is 30 s;
-- a function-level timeout applies through PostgREST only when HIGHER, which this is.
set statement_timeout = '90s'
as $$
declare
  v_now timestamptz := now();
  v_squads integer;
  v_pool jsonb;
begin
  with p as (
    select w.address, f.overall, f.nft_id,
           row_number() over (partition by w.address order by f.overall desc, f.nft_id) as rn
    from mfl_wallet_holdings w
    cross join lateral unnest(w.player_ids) as pid
    join flow_items f on f.collection_id = '46701f87-dc58-4edd-b38a-7b44d7acf6d4' and f.kind = 'player' and f.nft_id = pid
    where w.players > 0 and w.address <> '0xff8d2bbed8164db0' and f.overall is not null
  ), agg as (
    select address, max(overall) as best, count(*) filter (where overall >= 85) as n85,
           round(avg(overall) filter (where rn <= 11), 2) as top11, count(*) as rated,
           -- The eleven best-rated Players, best first: the same rows top11 averages (fewer when under eleven are rated).
           array_agg(nft_id order by rn) filter (where rn <= 11) as top11_ids
    from p group by address
  ), up as (
    update mfl_wallet_holdings w
       set best_overall = a.best, top11_avg = case when a.rated >= 11 then a.top11 else null end,
           rated_85_plus = a.n85, rated_players = a.rated, top11_ids = a.top11_ids, stats_at = v_now
      from agg a
     where w.address = a.address
    returning 1
  )
  select count(*) into v_squads from up;

  -- A wallet that no longer holds a rated Player keeps no stale strength.
  update mfl_wallet_holdings
     set best_overall = null, top11_avg = null, rated_85_plus = null, rated_players = null, top11_ids = null, stats_at = v_now
   where stats_at is distinct from v_now and (best_overall is not null or rated_players is not null or top11_ids is not null);

  with d as (
    select w.checked_at, pid
    from mfl_wallet_holdings w cross join lateral unnest(w.player_ids) as pid
    where w.address = '0xff8d2bbed8164db0'
  ), j as (
    select d.checked_at, d.pid, f.name, f.overall, f.positions
    from d left join flow_items f on f.collection_id = '46701f87-dc58-4edd-b38a-7b44d7acf6d4' and f.kind = 'player' and f.nft_id = d.pid
  )
  select jsonb_build_object(
    'checked_at', max(checked_at),
    'players', count(*),
    'unread', count(*) filter (where overall is null),
    'bands', jsonb_build_object(
      '90_plus', count(*) filter (where overall >= 90),
      '85_89', count(*) filter (where overall between 85 and 89),
      '80_84', count(*) filter (where overall between 80 and 84),
      '75_79', count(*) filter (where overall between 75 and 79),
      '70_74', count(*) filter (where overall between 70 and 74),
      '65_69', count(*) filter (where overall between 65 and 69),
      'under_65', count(*) filter (where overall < 65)),
    'best', (select coalesce(jsonb_agg(jsonb_build_object('nft_id', b.pid, 'name', b.name, 'overall', b.overall, 'positions', b.positions) order by b.overall desc, b.pid), '[]'::jsonb)
             from (select * from j where overall is not null order by overall desc, pid limit 10) b))
  into v_pool
  from j;

  if v_pool is not null and (v_pool->>'players')::integer > 0 then
    insert into mfl_unpulled_pool (id, summary, computed_at) values (true, v_pool, v_now)
    on conflict (id) do update set summary = excluded.summary, computed_at = excluded.computed_at;
  end if;

  return jsonb_build_object('squads_rated', v_squads, 'pool_players', coalesce((v_pool->>'players')::integer, 0), 'pool_unread', coalesce((v_pool->>'unread')::integer, 0));
end
$$;

-- ── The migration's function, verbatim ──
CREATE OR REPLACE FUNCTION public.mfl_refresh_squad_stats()
returns jsonb
language plpgsql
security invoker
set search_path = public
-- service_role's own limit is 30 s; a function-level timeout applies through PostgREST only when HIGHER,
-- which this is.
set statement_timeout = '90s'
-- flow_items is read whole, in page order, twice. Through an index it is read one page at a time.
set enable_indexscan = off
as $$
declare
  v_now timestamptz := now();
  v_squads integer;
  v_pool jsonb;
begin
  with ratings as materialized (
    -- Every rated Player, read once.
    select f.nft_id, f.overall
    from flow_items f
    where f.collection_id = '46701f87-dc58-4edd-b38a-7b44d7acf6d4' and f.kind = 'player' and f.overall is not null
  ), held as materialized (
    select w.address, pid
    from mfl_wallet_holdings w
    cross join lateral unnest(w.player_ids) as pid
    where w.players > 0 and w.address <> '0xff8d2bbed8164db0'
  ), p as (
    select h.address, r.overall, r.nft_id,
           row_number() over (partition by h.address order by r.overall desc, r.nft_id) as rn
    from held h
    join ratings r on r.nft_id = h.pid
  ), agg as (
    select address, max(overall) as best, count(*) filter (where overall >= 85) as n85,
           round(avg(overall) filter (where rn <= 11), 2) as top11, count(*) as rated,
           -- The eleven best-rated Players, best first: the same rows top11 averages (fewer when under eleven are rated).
           array_agg(nft_id order by rn) filter (where rn <= 11) as top11_ids
    from p group by address
  ), up as (
    update mfl_wallet_holdings w
       set best_overall = a.best, top11_avg = case when a.rated >= 11 then a.top11 else null end,
           rated_85_plus = a.n85, rated_players = a.rated, top11_ids = a.top11_ids, stats_at = v_now
      from agg a
     where w.address = a.address
    returning 1
  )
  select count(*) into v_squads from up;

  -- A wallet that no longer holds a rated Player keeps no stale strength.
  update mfl_wallet_holdings
     set best_overall = null, top11_avg = null, rated_85_plus = null, rated_players = null, top11_ids = null, stats_at = v_now
   where stats_at is distinct from v_now and (best_overall is not null or rated_players is not null or top11_ids is not null);

  with d as materialized (
    select w.checked_at, pid
    from mfl_wallet_holdings w cross join lateral unnest(w.player_ids) as pid
    where w.address = '0xff8d2bbed8164db0'
  ), items as materialized (
    -- Every Player, rated or not, read once.
    select f.nft_id, f.name, f.overall, f.positions
    from flow_items f
    where f.collection_id = '46701f87-dc58-4edd-b38a-7b44d7acf6d4' and f.kind = 'player'
  ), j as (
    select d.checked_at, d.pid, f.name, f.overall, f.positions
    from d left join items f on f.nft_id = d.pid
  )
  select jsonb_build_object(
    'checked_at', max(checked_at),
    'players', count(*),
    'unread', count(*) filter (where overall is null),
    'bands', jsonb_build_object(
      '90_plus', count(*) filter (where overall >= 90),
      '85_89', count(*) filter (where overall between 85 and 89),
      '80_84', count(*) filter (where overall between 80 and 84),
      '75_79', count(*) filter (where overall between 75 and 79),
      '70_74', count(*) filter (where overall between 70 and 74),
      '65_69', count(*) filter (where overall between 65 and 69),
      'under_65', count(*) filter (where overall < 65)),
    'best', (select coalesce(jsonb_agg(jsonb_build_object('nft_id', b.pid, 'name', b.name, 'overall', b.overall, 'positions', b.positions) order by b.overall desc, b.pid), '[]'::jsonb)
             from (select * from j where overall is not null order by overall desc, pid limit 10) b))
  into v_pool
  from j;

  if v_pool is not null and (v_pool->>'players')::integer > 0 then
    insert into mfl_unpulled_pool (id, summary, computed_at) values (true, v_pool, v_now)
    on conflict (id) do update set summary = excluded.summary, computed_at = excluded.computed_at;
  end if;

  return jsonb_build_object('squads_rated', v_squads, 'pool_players', coalesce((v_pool->>'players')::integer, 0), 'pool_unread', coalesce((v_pool->>'unread')::integer, 0));
end
$$;

-- Runs the reference body, keeps what it left, puts the rows back as they were, runs the new body on the
-- same rows, and answers how the two differ. The new body's rows are the ones left in place.
create temp table cmp_before on commit drop as select * from mfl_wallet_holdings where false;
create temp table cmp_ref on commit drop as select * from mfl_wallet_holdings where false;
create temp table cmp_pool_before on commit drop as select * from mfl_unpulled_pool where false;
create temp table cmp_pool_ref on commit drop as select * from mfl_unpulled_pool where false;
create function pg_temp.compare_runs() returns jsonb language plpgsql as $f$
declare r_ref jsonb; r_new jsonb; v_rows integer; v_changed integer; v_pool_same boolean;
begin
  perform pg_temp.a_second_passes();
  truncate cmp_before, cmp_ref, cmp_pool_before, cmp_pool_ref;
  insert into cmp_before select * from mfl_wallet_holdings;
  insert into cmp_pool_before select * from mfl_unpulled_pool;

  r_ref := public.ref_mfl_refresh_squad_stats();
  insert into cmp_ref select * from mfl_wallet_holdings;
  insert into cmp_pool_ref select * from mfl_unpulled_pool;
  -- How many rows the reference run changed at all (stats_at included): the comparison's own positive control.
  select count(*) into v_changed from cmp_ref a join cmp_before b using (address) where (a.*) is distinct from (b.*);

  delete from mfl_wallet_holdings; insert into mfl_wallet_holdings select * from cmp_before;
  delete from mfl_unpulled_pool; insert into mfl_unpulled_pool select * from cmp_pool_before;

  r_new := public.mfl_refresh_squad_stats();
  select count(*) into v_rows
  from mfl_wallet_holdings n full join cmp_ref r using (address)
  where n.address is null or r.address is null or (n.*) is distinct from (r.*);
  select not exists (select 1 from mfl_unpulled_pool n full join cmp_pool_ref r using (id) where n.id is null or r.id is null or (n.*) is distinct from (r.*)) into v_pool_same;
  return jsonb_build_object('rows_differing', v_rows, 'ref_changed', v_changed, 'pool_same', v_pool_same, 'answer_same', r_ref = r_new, 'answer', r_new,
                            'pool_rows', (select count(*) from mfl_unpulled_pool));
end $f$;
create function pg_temp.same(c jsonb) returns boolean language sql as $f$
  select (c->>'rows_differing')::int = 0 and (c->>'pool_same')::boolean and (c->>'answer_same')::boolean
$f$;
create temp table c_t (k text primary key, c jsonb) on commit drop;

-- ── A. First run ──
insert into c_t select 'a', pg_temp.compare_runs();
select _assert((select pg_temp.same(c) from c_t where k = 'a'), 'A1 first run: same rows, same summary, same answer');
select _assert((select (c->>'ref_changed')::int >= 11 from c_t where k = 'a'), 'A2 the reference run wrote the rated wallets (the comparison is not of two no-ops)');
select _assert((select (c->'answer'->>'squads_rated')::int = 11 and (c->'answer'->>'pool_players')::int = 5000 from c_t where k = 'a'), 'A3 eleven squads rated (wallet 1 holds nobody); 5,000 Players in MFL''s own account');
select _assert((select best_overall is null and stats_at is null and top11_ids is null from mfl_wallet_holdings where address = '0xw0000000000001'), 'A4 a wallet with no Player is not given a strength');
select _assert((select best_overall is null and top11_ids is null from mfl_wallet_holdings where address = '0xff8d2bbed8164db0'), 'A5 MFL''s own account is not given a strength');
select _assert((select rated_players = 10 and top11_avg is null and cardinality(top11_ids) = 10 and best_overall = 56 from mfl_wallet_holdings where address = '0xw0000000000003'), 'A6 ten rated: no average, ten ids, best 56');
select _assert((select rated_players = 11 and top11_avg = (select round(avg(overall), 2) from flow_items where kind = 'player' and nft_id between 14 and 24) and cardinality(top11_ids) = 11 from mfl_wallet_holdings where address = '0xw0000000000004'), 'A7 eleven rated: the average of all eleven');
select _assert((select top11_ids = (select array_agg(nft_id order by overall desc, nft_id) from flow_items where kind = 'player' and nft_id between 14 and 24) from mfl_wallet_holdings where address = '0xw0000000000004'), 'A8 the eleven ids are best first, lower id first on a tie');
select _assert((select rated_players = (select count(*) from flow_items where kind = 'player' and nft_id = any (w.player_ids) and overall is not null)
                  and rated_85_plus = (select count(*) from flow_items where kind = 'player' and nft_id = any (w.player_ids) and overall >= 85)
                  and best_overall = (select max(overall) from flow_items where kind = 'player' and nft_id = any (w.player_ids))
                from mfl_wallet_holdings w where address = '0xw0000000000009'), 'A9 the 4,800-Player wallet: rated count, 85-plus count and best match a direct count');
select _assert((select (summary->>'players')::int = 5000 and (summary->>'unread')::int = (select count(*) from flow_items where kind = 'player' and nft_id between 50001 and 55000 and overall is null)
                  and jsonb_array_length(summary->'best') = 10 from mfl_unpulled_pool), 'A10 the stored summary counts 5,000 Players, the unread ones, and lists ten');

-- ── B. Nothing changed ──
insert into c_t select 'b', pg_temp.compare_runs();
select _assert((select pg_temp.same(c) from c_t where k = 'b'), 'B1 a second run with nothing changed: same');
select _assert((select (c->>'ref_changed')::int >= 11 from c_t where k = 'b'), 'B2 the reference run still re-stamped the rated wallets');

-- ── C. A census write: a Player moves from wallet 9 to wallet 2 (three Players before) ──
update mfl_wallet_holdings set player_ids = array_remove(player_ids, 1300), players = players - 1, checked_at = now() where address = '0xw0000000000009';
update mfl_wallet_holdings set player_ids = player_ids || 1300::bigint, players = players + 1, checked_at = now() where address = '0xw0000000000002';
update flow_items set overall = 99 where kind = 'player' and nft_id = 1300;
insert into c_t select 'c', pg_temp.compare_runs();
select _assert((select pg_temp.same(c) from c_t where k = 'c'), 'C1 after a Player moved: same');
select _assert((select best_overall = 99 and top11_ids[1] = 1300 from mfl_wallet_holdings where address = '0xw0000000000002'), 'C2 the Player counts for the wallet that now holds it');
select _assert((select not (1300 = any (top11_ids)) from mfl_wallet_holdings where address = '0xw0000000000009'), 'C3 and no longer for the wallet that held it');

-- ── D. Every rated Player of wallet 11 (five Players) loses its rating ──
update flow_items set overall = null where kind = 'player' and nft_id = any ((select player_ids from mfl_wallet_holdings where address = '0xw0000000000011')::bigint[]);
select _assert((select best_overall is not null or rated_players is not null from mfl_wallet_holdings where address = '0xw0000000000011'), 'D0 wallet 11 carries a strength from the earlier runs');
insert into c_t select 'd', pg_temp.compare_runs();
select _assert((select pg_temp.same(c) from c_t where k = 'd'), 'D1 after a wallet lost every rating: same');
select _assert((select best_overall is null and top11_avg is null and rated_85_plus is null and rated_players is null and top11_ids is null and stats_at = now() from mfl_wallet_holdings where address = '0xw0000000000011'), 'D2 its strengths are cleared and it is stamped with this run');
select _assert((select (c->'answer'->>'squads_rated')::int = 10 from c_t where k = 'd'), 'D3 one squad fewer is rated');

-- ── E. Wallet 2 lists one id twice and one id that has no Player row ──
update mfl_wallet_holdings set player_ids = player_ids || array[1300, 999999]::bigint[], checked_at = now() where address = '0xw0000000000002';
insert into c_t select 'e', pg_temp.compare_runs();
select _assert((select pg_temp.same(c) from c_t where k = 'e'), 'E1 an id listed twice and an id with no Player row: same');

-- ── F. Twelve Players on one rating: the eleven are the lowest ids ──
update flow_items set overall = 77 where kind = 'player' and nft_id = any ((select player_ids from mfl_wallet_holdings where address = '0xw0000000000012')::bigint[]);
insert into c_t select 'f', pg_temp.compare_runs();
select _assert((select pg_temp.same(c) from c_t where k = 'f'), 'F1 twelve Players on one rating: same');
select _assert((select top11_ids = (select array_agg(g order by g) from (select unnest(player_ids) g order by 1 limit 11) s) and top11_avg = 77.00 and rated_players = 12 from mfl_wallet_holdings where address = '0xw0000000000012'), 'F2 the eleven lowest ids, in order');

-- ── G. Counted at zero but listing ids; counted above zero but listing none ──
update mfl_wallet_holdings set players = 0, checked_at = now() where address = '0xw0000000000010';
update mfl_wallet_holdings set player_ids = '{}', checked_at = now() where address = '0xw0000000000006';
insert into c_t select 'g', pg_temp.compare_runs();
select _assert((select pg_temp.same(c) from c_t where k = 'g'), 'G1 a zero count with ids and a count with no ids: same');
select _assert((select bool_and(best_overall is null and top11_ids is null) from mfl_wallet_holdings where address in ('0xw0000000000010', '0xw0000000000006')), 'G2 neither keeps a strength');

-- ── H. Rows that share a held id and must not be read: a Club and another collection's Player ──
update flow_items set overall = 98 where kind = 'club' and nft_id = 5;
insert into flow_items (collection_id, kind, nft_id, name, overall, positions) values
  ('00000000-0000-0000-0000-000000000001', 'player', 6, 'Elsewhere 6', 97, array['GK']),
  ('00000000-0000-0000-0000-000000000001', 'player', 50010, 'Elsewhere 50010', 96, array['GK']);
insert into flow_items (collection_id, kind, nft_id, name, overall) values ('46701f87-dc58-4edd-b38a-7b44d7acf6d4', 'club', 50011, 'Club 50011', 95);
insert into c_t select 'h', pg_temp.compare_runs();
select _assert((select pg_temp.same(c) from c_t where k = 'h'), 'H1 a Club and another collection''s Player on held ids: same');
select _assert((select best_overall = 56 and rated_players = 10 from mfl_wallet_holdings where address = '0xw0000000000003'), 'H2 wallet 3 (which holds ids 5 and 6) is unchanged by them');
select _assert((select (summary->>'players')::int = 5000 and not exists (select 1 from jsonb_array_elements(summary->'best') b where b->>'name' like 'Elsewhere%' or b->>'name' like 'Club%') from mfl_unpulled_pool), 'H3 MFL''s own account still counts 5,000 and lists neither');

-- ── I. MFL's own account: an unread Player among its best ids and an id with no Player row ──
update flow_items set overall = null where kind = 'player' and nft_id = (select (summary->'best'->0->>'nft_id')::bigint from mfl_unpulled_pool);
update mfl_wallet_holdings set player_ids = player_ids || 888888::bigint, checked_at = now() where address = '0xff8d2bbed8164db0';
insert into c_t select 'i', pg_temp.compare_runs();
select _assert((select pg_temp.same(c) from c_t where k = 'i'), 'I1 an unread Player and a missing Player row in MFL''s own account: same');
select _assert((select (c->'answer'->>'pool_players')::int = 5001 from c_t where k = 'i'), 'I2 the id with no Player row is still counted (5,001)');
select _assert((select (summary->>'unread')::int = (select count(*) from flow_items where kind = 'player' and collection_id = '46701f87-dc58-4edd-b38a-7b44d7acf6d4' and nft_id between 50001 and 55000 and overall is null) + 1 from mfl_unpulled_pool), 'I3 and counted as unread');

-- ── J. MFL's own account is gone from the census: the stored summary is kept, the answer says 0 ──
delete from mfl_wallet_holdings where address = '0xff8d2bbed8164db0';
create temp table pool_kept_t on commit drop as select summary from mfl_unpulled_pool;
insert into c_t select 'j', pg_temp.compare_runs();
select _assert((select pg_temp.same(c) from c_t where k = 'j'), 'J1 MFL''s own account gone: same');
select _assert((select (c->'answer'->>'pool_players')::int = 0 and (c->'answer'->>'pool_unread')::int = 0 and (c->>'pool_rows')::int = 1 from c_t where k = 'j'), 'J2 the answer says 0 and the stored row stays');
select _assert((select summary = (select summary from pool_kept_t) from mfl_unpulled_pool), 'J3 the stored summary is the earlier one, untouched');

-- ── Settings and answer shape ──
select _assert((select not prosecdef and proconfig @> array['search_path=public', 'statement_timeout=90s', 'enable_indexscan=off'] from pg_proc where oid = 'public.mfl_refresh_squad_stats()'::regprocedure), 'S1 SECURITY INVOKER, search_path public, 90 s limit, index scans off for the call');
select _assert((select (c->'answer') ?& array['squads_rated', 'pool_players', 'pool_unread'] and (select count(*) from jsonb_object_keys(c->'answer')) = 3 from c_t where k = 'j'), 'S2 the answer keeps exactly its three keys');
select _assert((select count(*) = 10 and bool_and(pg_temp.same(c)) from c_t), 'S3 ten comparisons ran and all ten were equal');

DO $$ BEGIN RAISE NOTICE '✓ mfl_refresh_squad_stats: the new body leaves every stored strength, the stored summary of MFL''s own account and its own answer as the replaced body does, across ten census states'; END $$;

ROLLBACK;
