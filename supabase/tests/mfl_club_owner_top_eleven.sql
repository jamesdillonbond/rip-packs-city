-- DB invariant: an MFL Club's owner panel reads the wallet's STORED top eleven (2026-12-26).
--   public.mfl_refresh_squad_stats()      the daily census's stats run; now also stores top11_ids
--   public.get_mfl_club_owner(bigint)     who holds a Club and that wallet's eleven best-rated Players
-- Claims they must keep:
--
--   1. THE CORE ONE. For all 400 Clubs the new get_mfl_club_owner answers exactly what the function it
--      replaced answers (kept beside it as ref_get_mfl_club_owner): before the first stats run with the
--      new function (no stored ids anywhere), after it, after a later census write, and after each
--      further run. Clubs resolve by census, by a sale's buyer and by the holder column; wallets hold 0
--      to 4,800 Players.
--   2. The stats run stores, per wallet, the ids of the same eleven rows it averages, best first, in the
--      replaced function's order: fewer when under eleven are rated (ids kept, no average), none for a
--      wallet with no rated Player, none for MFL's own account (the run excludes it), never over eleven.
--   3. The stored ids are read ONLY when the stats run is at or after the wallet's last census write
--      (stats_at >= checked_at). A census write after the run (a Player left the wallet) sends the read
--      back to every held Player, so a departed Player is never listed.
--   4. THE ONE DIFFERENCE, pinned as a difference: a Player OUTSIDE the stored eleven re-rated above the
--      eleventh shows after the next stats run, not at once (exactly that wallet's twenty Clubs differ
--      until then). A re-rating INSIDE the eleven shows at once, re-ordered.
--   5. A wallet whose rated Players all lose their rating has its ids cleared with best_overall.
--   6. The stats run's own answer keeps its three keys.
--
-- get_mfl_club_owner below is VERBATIM from the committed migration
-- (supabase/migrations/20261226154858_audit_20261226_mfl_club_owner_reads_stored_top_eleven.sql).
-- mfl_refresh_squad_stats below is VERBATIM from the newer migration that re-wrote how it reads (2026-12-27,
-- see the note at its block). __tests__/db-invariants-drift-guard.test.ts names both and fails CI on drift.
--
-- ⚠ The two declaration lines say `CREATE OR REPLACE FUNCTION` in capitals, here and in the migration,
-- on purpose. The drift guard, scripts/check-db-pin-staleness.mjs and
-- db-pin-points-at-the-newest-defining-migration all look for that text in capitals and find NOTHING in
-- a lower-case declaration, which reads as "function not found", not as casing. The migration was
-- applied with lower-case lines; the casing of the CREATE line is not stored in prosrc, so the file
-- was changed without touching production (docs/reference/testing-and-ci.md). Every other character,
-- the comments between the header clauses included, is as applied.
--
-- The two functions they replaced are installed first, bodies literal:
--   mfl_refresh_squad_stats  20261206223829, lines 42 to 114. Declared as ref_mfl_refresh_squad_stats and
--                            renamed at once to its real name, so the migration's CREATE OR REPLACE lands
--                            on it as it did in production and this file holds ONE declaration of
--                            public.mfl_refresh_squad_stats for the drift guard to find.
--   get_mfl_club_owner       20261224182350, lines 99 to 156. Declared as ref_get_mfl_club_owner and kept
--                            under that name: it is what claim 1 compares against.
--
-- ⚠ now() is one instant for this whole file (one transaction), and the stats run tells "written by
-- this run" from "left by an earlier run" by stats_at = now(). Run by hand, each run was its own
-- transaction and a later run's now() was later. pg_temp.a_second_passes() stands in for that: it moves
-- every stored timestamp one second back, all of them together, so every comparison between two stored
-- times is unchanged and only "now" has moved on. It is called before each stats run. Without it claim 5
-- cannot be seen (the clearing update finds no row "from an earlier run").
--
-- 120,000 Players and 400 Clubs: this file took about 6 seconds where it was written (Postgres 16.16,
-- 4 cores). The size is the test's: a 4,800-Player wallet is what the stored ids exist for.
--
-- Runs inside a rolled-back transaction so it leaves no residue.

BEGIN;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN CREATE ROLE anon NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN CREATE ROLE service_role NOLOGIN BYPASSRLS; END IF;
END $$;

-- Minimal copy of the production shapes the two functions read (column types read from production 12-26).
create table flow_items (
  collection_id uuid not null, kind text not null, nft_id bigint not null,
  name text, overall integer, positions text[], holder_address text, holder_checked_at timestamptz,
  primary key (collection_id, kind, nft_id)
);
create table flow_item_sales (
  id bigint generated always as identity primary key, collection_id uuid not null, kind text not null, nft_id bigint not null,
  buyer_address text, sold_at timestamptz not null
);
create index on flow_item_sales (collection_id, kind, nft_id, sold_at desc);
create table wallet_usernames (wallet_addr text primary key, username text);
create table flowty_excluded_addresses (address text primary key, label text not null default 'x', reason text not null default 'x', added_at timestamptz not null default now());
create table mfl_unpulled_pool (id boolean primary key, summary jsonb not null, computed_at timestamptz not null);
create table mfl_wallet_holdings (
  address text primary key, players integer, clubs integer, packs integer, checked_at timestamptz, first_seen_at timestamptz,
  player_ids bigint[], best_overall integer, top11_avg numeric(5,2), rated_85_plus integer, rated_players integer, stats_at timestamptz, club_ids bigint[]
);
create index mfl_wallet_holdings_club_ids_gin on mfl_wallet_holdings using gin (club_ids) where ((club_ids is not null) and (club_ids <> '{}'::bigint[]));
create index mfl_wallet_holdings_player_ids on mfl_wallet_holdings using gin (player_ids);

select setseed(0.42);
-- 120,000 Players; 4 % unrated; names and positions filled.
insert into flow_items (collection_id, kind, nft_id, name, overall, positions)
select '46701f87-dc58-4edd-b38a-7b44d7acf6d4'::uuid, 'player', g, 'Player ' || g, case when random() < 0.04 then null else 40 + floor(random() * 55)::int end, array['ST']
from generate_series(1, 120000) g;
-- 400 Clubs.
insert into flow_items (collection_id, kind, nft_id, name) select '46701f87-dc58-4edd-b38a-7b44d7acf6d4'::uuid, 'club', g, 'Club ' || g from generate_series(1, 400) g;
-- Wallets of many sizes. Player ids are drawn without overlap between wallets.
with sizes(n, sz) as (values (1,0),(2,3),(3,11),(4,12),(5,48),(6,48),(7,200),(8,200),(9,1000),(10,1000),(11,4800),(12,4800),(13,10),(14,25),(15,5))
, starts as (select n, sz, coalesce(sum(sz) over (order by n rows between unbounded preceding and 1 preceding), 0) as off from sizes)
insert into mfl_wallet_holdings (address, players, clubs, packs, checked_at, first_seen_at, player_ids, club_ids)
select '0xw' || lpad(n::text, 13, '0'), sz, 20, 0, now() - interval '10 minutes', now() - interval '9 days',
       coalesce((select array_agg(g) from generate_series(off + 1, off + sz) g), '{}'),
       (select array_agg(g) from generate_series((n - 1) * 20 + 1, n * 20) g)
from starts;
-- A wallet whose Players are ALL unrated (ids 100001..100030, made unrated here).
update flow_items set overall = null where kind = 'player' and nft_id between 100001 and 100030;
insert into mfl_wallet_holdings (address, players, clubs, packs, checked_at, first_seen_at, player_ids, club_ids)
values ('0xwunrated0000000', 30, 5, 0, now() - interval '10 minutes', now() - interval '9 days', (select array_agg(g) from generate_series(100001, 100030) g), array[301,302,303,304,305]::bigint[]);
-- MFL's own account: excluded from the stats run; 5,000 Players; no Club by census.
insert into mfl_wallet_holdings (address, players, clubs, packs, checked_at, first_seen_at, player_ids, club_ids)
values ('0xff8d2bbed8164db0', 5000, 0, 0, now() - interval '10 minutes', now() - interval '9 days', (select array_agg(g) from generate_series(110001, 115000) g), '{}');
-- Clubs 321..330: the newest evidence is a SALE to wallet 11 (4,800 Players); 331..335 sold to MFL's own account;
-- 336..340 sold to an address the census has never counted.
insert into flow_item_sales (collection_id, kind, nft_id, buyer_address, sold_at)
select '46701f87-dc58-4edd-b38a-7b44d7acf6d4'::uuid, 'club', g, '0xw0000000000011', now() - interval '1 minute' from generate_series(321, 330) g;
insert into flow_item_sales (collection_id, kind, nft_id, buyer_address, sold_at)
select '46701f87-dc58-4edd-b38a-7b44d7acf6d4'::uuid, 'club', g, '0xff8d2bbed8164db0', now() - interval '1 minute' from generate_series(331, 335) g;
insert into flow_item_sales (collection_id, kind, nft_id, buyer_address, sold_at)
select '46701f87-dc58-4edd-b38a-7b44d7acf6d4'::uuid, 'club', g, '0xnevercounted000', now() - interval '1 minute' from generate_series(336, 340) g;
-- Clubs 341..350: the holder column names wallet 9 (1,000 Players), read after the census.
update flow_items set holder_address = '0xw0000000000009', holder_checked_at = now() - interval '2 minutes' where kind = 'club' and nft_id between 341 and 350;
insert into wallet_usernames values ('0xw0000000000011', 'big_squad');
insert into flowty_excluded_addresses (address) values ('0xW0000000000005');
-- Only the six tables above: a bare ANALYZE would read every table in the database.
analyze flow_items, flow_item_sales, wallet_usernames, flowty_excluded_addresses, mfl_unpulled_pool, mfl_wallet_holdings;

-- "A second passes": see the header. Every timestamp the two functions read or write, all by the same second.
create function pg_temp.a_second_passes() returns void language sql as $f$
  update mfl_wallet_holdings set checked_at = checked_at - interval '1 second', first_seen_at = first_seen_at - interval '1 second', stats_at = stats_at - interval '1 second';
  update flow_item_sales set sold_at = sold_at - interval '1 second';
  update flow_items set holder_checked_at = holder_checked_at - interval '1 second' where holder_checked_at is not null;
  update mfl_unpulled_pool set computed_at = computed_at - interval '1 second';
$f$;

-- ── The functions as they were before the migration ──
-- mfl_refresh_squad_stats: 20261206223829, lines 42 to 114, literal (one token changed: declared as
-- ref_mfl_refresh_squad_stats, renamed to its real name on the line after it).
create or replace function public.ref_mfl_refresh_squad_stats()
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
    select w.address, f.overall,
           row_number() over (partition by w.address order by f.overall desc, f.nft_id) as rn
    from mfl_wallet_holdings w
    cross join lateral unnest(w.player_ids) as pid
    join flow_items f on f.collection_id = '46701f87-dc58-4edd-b38a-7b44d7acf6d4' and f.kind = 'player' and f.nft_id = pid
    where w.players > 0 and w.address <> '0xff8d2bbed8164db0' and f.overall is not null
  ), agg as (
    select address, max(overall) as best, count(*) filter (where overall >= 85) as n85,
           round(avg(overall) filter (where rn <= 11), 2) as top11, count(*) as rated
    from p group by address
  ), up as (
    update mfl_wallet_holdings w
       set best_overall = a.best, top11_avg = case when a.rated >= 11 then a.top11 else null end,
           rated_85_plus = a.n85, rated_players = a.rated, stats_at = v_now
      from agg a
     where w.address = a.address
    returning 1
  )
  select count(*) into v_squads from up;

  -- A wallet that no longer holds a rated Player keeps no stale strength.
  update mfl_wallet_holdings
     set best_overall = null, top11_avg = null, rated_85_plus = null, rated_players = null, stats_at = v_now
   where stats_at is distinct from v_now and (best_overall is not null or rated_players is not null);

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
alter function public.ref_mfl_refresh_squad_stats() rename to mfl_refresh_squad_stats;
-- get_mfl_club_owner: 20261224182350, lines 99 to 156, literal (one token changed: declared as
-- ref_get_mfl_club_owner, the name it keeps).
create or replace function public.ref_get_mfl_club_owner(p_club_id bigint)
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
-- Before the migration there is no top11_ids column: the old stats run works as it does today.
create temp table old_run_t as select public.mfl_refresh_squad_stats() as r;

-- ── The 12-26 migration's statements, in its order; the stats function block is the 12-27 body ──
set local lock_timeout = '3s';

alter table public.mfl_wallet_holdings add column if not exists top11_ids bigint[];

comment on column public.mfl_wallet_holdings.top11_ids is
  'Ids of the wallet''s eleven best-rated Players, best first, as ranked by mfl_refresh_squad_stats at stats_at (fewer when under eleven are rated; NULL when none is rated or the run has not reached the wallet). get_mfl_club_owner reads them only when stats_at >= checked_at.';

-- 2026-12-27: this block is the stats run AS IT IS NOW (it reads the Player ratings once; migration
-- 20261227195405_audit_20261227_mfl_squad_stats_reads_the_ratings_once.sql), not the 12-26 body
-- this file was written with. What it stores is unchanged (supabase/tests/mfl_refresh_squad_stats.sql
-- compares the two bodies), so every claim above is now checked against the body production runs.
-- >>> BEGIN verbatim mfl_refresh_squad_stats (keep byte-identical to the migration) >>>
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
-- <<< END verbatim mfl_refresh_squad_stats <<<

-- >>> BEGIN verbatim get_mfl_club_owner (keep byte-identical to the migration) >>>
CREATE OR REPLACE FUNCTION public.get_mfl_club_owner(p_club_id bigint)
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
        -- The census run stores each wallet's eleven best-rated Player ids (mfl_refresh_squad_stats). They are used
        -- only when that run is at or after the wallet's last census write; otherwise every held Player is read,
        -- as before. Ratings, names and positions are read now either way.
        from w cross join lateral unnest(
               case when w.top11_ids is not null and w.stats_at >= w.checked_at then w.top11_ids else w.player_ids end
             ) as u(pid)
        join flow_items fi on fi.collection_id = '46701f87-dc58-4edd-b38a-7b44d7acf6d4' and fi.kind = 'player' and fi.nft_id = u.pid
        where fi.overall is not null
        order by fi.overall desc, fi.nft_id
        limit 11
      ) b
    ), '[]'::jsonb)
  )
  from c
$$;
-- <<< END verbatim get_mfl_club_owner <<<
-- The old run stored nothing in the new column, so the first block below starts from "no stored ids".

create function pg_temp.mismatches() returns integer language sql as $f$
  select count(*)::int from generate_series(1, 400) g where public.ref_get_mfl_club_owner(g::bigint) is distinct from public.get_mfl_club_owner(g::bigint)
$f$;

-- 1. Before the first stats run with the new function: no stored ids anywhere, every answer is the old answer.
select _assert((select count(*) from mfl_wallet_holdings where top11_ids is not null) = 0, '1a no stored ids before the first run');
select _assert(pg_temp.mismatches() = 0, '1b all 400 clubs answer the same before the first run');

-- 2. The stats run.
select pg_temp.a_second_passes();
create temp table stats_run_t as select public.mfl_refresh_squad_stats() as r;
select _assert((select count(*) from mfl_wallet_holdings where top11_ids is not null) = 14, '2a fourteen wallets with a rated Player carry stored ids');
select _assert((select top11_ids is null from mfl_wallet_holdings where address = '0xff8d2bbed8164db0'), '2b MFL''s own account is not given ids (the run excludes it)');
select _assert((select top11_ids is null from mfl_wallet_holdings where address = '0xwunrated0000000'), '2c a wallet with no rated Player is not given ids');
select _assert((select top11_ids is null from mfl_wallet_holdings where address = '0xw0000000000001'), '2d a wallet with no Player is not given ids');
select _assert((select bool_and(cardinality(top11_ids) <= 11) from mfl_wallet_holdings where top11_ids is not null), '2e never more than eleven');
select _assert((select cardinality(top11_ids) between 1 and 3 from mfl_wallet_holdings where address = '0xw0000000000002'), '2f a three-Player wallet stores at most three');
select _assert((select top11_avg is null and top11_ids is not null from mfl_wallet_holdings where address = '0xw0000000000002'), '2g under eleven rated: no average, ids kept');
-- stored ids are exactly the old function's eleven, in its order
select _assert((
  select bool_and(h.top11_ids = (select array_agg((e->>'nft_id')::bigint order by ord) from jsonb_array_elements(public.ref_get_mfl_club_owner(h.club_ids[1])->'best') with ordinality as t(e, ord)))
  from mfl_wallet_holdings h where h.top11_ids is not null and h.address not in ('0xw0000000000011', '0xw0000000000009')
), '2h stored ids equal the old answer''s eleven, in order');
select _assert(pg_temp.mismatches() = 0, '2i all 400 clubs answer the same after the run');
select _assert((select jsonb_array_length(public.get_mfl_club_owner(321)->'best') = 11 and public.get_mfl_club_owner(321)->>'source' = 'sale' and public.get_mfl_club_owner(321)->>'username' = 'big_squad'), '2j a sold club resolves to the buyer, with eleven');
select _assert((select public.get_mfl_club_owner(336)->>'counted' = 'false' and public.get_mfl_club_owner(336)->'best' = '[]'::jsonb), '2k an uncounted buyer: counted false, empty list');
select _assert((select public.get_mfl_club_owner(399) is null), '2l a club nobody is known to hold answers NULL');
select _assert((select jsonb_array_length(public.get_mfl_club_owner(331)->'best') = 11 and public.get_mfl_club_owner(331)->>'kind' = 'mfl'), '2m MFL''s own account still lists eleven, by the full read');

-- 3. A census write AFTER the stats run (a Player in the eleven left the wallet): the full read is used, same answer.
update mfl_wallet_holdings set player_ids = array_remove(player_ids, top11_ids[1]), players = players - 1, checked_at = now() + interval '1 minute'
 where address = '0xw0000000000012';
select _assert((select not (public.get_mfl_club_owner(221)->'best') @> jsonb_build_array(jsonb_build_object('nft_id', (select top11_ids[1] from mfl_wallet_holdings where address = '0xw0000000000012')))), '3a the departed Player is not listed');
select _assert(pg_temp.mismatches() = 0, '3b all 400 clubs answer the same after a later census write');

-- 4. The next stats run stores the new eleven.
update mfl_wallet_holdings set checked_at = now() - interval '1 minute' where address = '0xw0000000000012';
select pg_temp.a_second_passes();
create temp table stats_run2_t as select public.mfl_refresh_squad_stats() as r;
select _assert((select stats_at >= checked_at from mfl_wallet_holdings where address = '0xw0000000000012'), '4a stats at or after the census write');
select _assert(pg_temp.mismatches() = 0, '4b all 400 clubs answer the same after the second run');

-- 5. THE ONE DIFFERENCE. A Player outside the stored eleven is re-rated to 99 between two stats runs: the full read
--    lists them at once, the stored ids list them from the next run. Ratings INSIDE the eleven are read now.
update flow_items set overall = 99 where kind = 'player' and nft_id = (
  select u.pid from mfl_wallet_holdings h cross join lateral unnest(h.player_ids) u(pid) where h.address = '0xw0000000000010' and not (u.pid = any(h.top11_ids)) order by u.pid limit 1);
select _assert(pg_temp.mismatches() = 20, '5a exactly that wallet''s twenty clubs differ until the next run');
-- (ADDED in the pin; the hand-run script had no such check.) "At or after" includes the same instant: with the
-- census write stamped at the very instant of the stats run the stored ids are still what is read, so the same
-- twenty differ. A strict "after" would send this wallet to the full read and the count would be 0.
update mfl_wallet_holdings set checked_at = stats_at where address = '0xw0000000000010';
select _assert(pg_temp.mismatches() = 20, '5a+ a census write stamped at the instant of the stats run still reads the stored ids');
update flow_items set overall = 41 where kind = 'player' and nft_id = (select top11_ids[1] from mfl_wallet_holdings where address = '0xw0000000000008');
select _assert((select (public.get_mfl_club_owner(141)->'best'->10->>'overall')::int = 41), '5b a re-rating inside the eleven shows at once, re-ordered');
select pg_temp.a_second_passes();
create temp table stats_run3_t as select public.mfl_refresh_squad_stats() as r;
select _assert(pg_temp.mismatches() = 0, '5c all 400 clubs answer the same after the next run');

-- 6. A wallet whose rated Players all lose their rating: ids cleared with the other stats.
update flow_items set overall = null where kind = 'player' and nft_id = any((select player_ids from mfl_wallet_holdings where address = '0xw0000000000002')::bigint[]);
select pg_temp.a_second_passes();
create temp table stats_run4_t as select public.mfl_refresh_squad_stats() as r;
select _assert((select top11_ids is null and best_overall is null from mfl_wallet_holdings where address = '0xw0000000000002'), '6a ids cleared with best_overall');
select _assert(pg_temp.mismatches() = 0, '6b all 400 clubs answer the same');
-- 7. The stats run's own return value is unchanged in shape.
select _assert((select r ?& array['squads_rated', 'pool_players', 'pool_unread'] from stats_run4_t), '7 the run returns the same three keys');

DO $$ BEGIN RAISE NOTICE '✓ mfl_club_owner_top_eleven: all 400 clubs answer as the replaced function did, before and after every stats run and census write; stored ids read only when the run is at or after the census write; the one difference pinned; ids cleared with the other stats'; END $$;

ROLLBACK;
