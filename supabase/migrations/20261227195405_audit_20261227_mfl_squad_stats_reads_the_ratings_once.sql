-- audit_20261227_mfl_squad_stats_reads_the_ratings_once
--
-- APPLIED 2026-12-27 11:54:05 AM PT (Claude Code cloud, evening-audit thread); production recorded it as
-- version 20261227195405. Read back at once: the stored body is this file's (same length, 3,775, and the
-- same fingerprint once whitespace is folded), the three settings are present, and who may run it is as
-- before (anon no, authenticated no, service_role yes).
-- ONE RUN BY HAND right after, 11:54:49 AM PT (explain analyze of the call, as postgres): 4.0 s; 666,500
-- blocks (626,916 found in memory, 39,584 read; 1.2 s spent in reads). Most of the blocks found in memory
-- are the WRITE side, which this file does not change: every rated wallet's row is re-written each run,
-- and each re-written row re-enters the index on player_ids. Then, on one snapshot, the rows that run
-- stored were compared with the REPLACED joins computed over all 4,419 rated wallets: 0 differing, 0
-- unmatched, all 4,419 stamped by the run; the summary row was written (88,569 Players, 0 unread, 10 best).
-- The pages that run read had been read twice in the fifteen minutes before, so 4.0 s is not what a run
-- on a cold table takes. The first census run on this body is 12-28 4:07 AM PT.
--
-- Queue item 50 of docs/handoff-2026-12-23-evening-full-audit.md, on Trevor's "Take care of all of this"
-- of 2026-12-27 ~11:32 AM PT. Written 2026-12-27 (Claude Code cloud, evening-audit thread).
--
-- WHAT. public.mfl_refresh_squad_stats() is the stats run at the end of the daily MFL census
-- (lib/flow-items/mfl-census.ts, once a day at 4:07 AM PT). It answers and writes exactly what it did;
-- only the way it reads public.flow_items changes.
--
-- WHY. The body it replaces (20261226154858) joined every held Player id to flow_items one row at a time
-- through the primary key: 313,518 lookups for the squads and 88,569 more for MFL's own account.
--   * pg_stat_statements, read 12-27 about 11:45 AM PT (22 calls since the 08-11 reset): 27.9 s a call on
--     average, 17.5 s at best, 86.4 s at worst against this function's own 90 s limit; 2,352,537 blocks
--     hit and 36,544 blocks read from disk a call; 23.2 of the 27.9 s is time spent in those disk reads.
--     The table is 39,087 pages, so each run already read nearly all of it, one page at a time in key
--     order. A run stopped at 90 s would leave the day's squad strengths unrefreshed and the census not ok.
--   * Read by hand on production, 12-27 about 11:50 AM PT: the squads step exactly as written below, with the
--     planner setting below, as a SELECT (no write): 40,459 blocks (393 found in memory, 40,066 read),
--     1.2 s spent in those reads, 2.1 s in all. flow_items was read once, front to back (39,087 blocks).
--     The same step WITHOUT the planner setting, about 11:40 AM PT, read the ratings through
--     flow_items_overall_idx: 383,987 blocks and 25.1 s spent in reads for the same 38,000 pages, one
--     at a time in rating order. Hence the setting. (The 11:50 AM read followed the 11:40 AM one, so the
--     operating system may still have held some pages: its 1.2 s is a reading, not a promise.)
--
-- EQUAL ANSWERS. On production, one snapshot, 12-27 about 11:42 AM PT: for 742 wallets (every sixth by
-- hash, 46,904 held ids) the old joins and the new ones gave the same best, 85-plus count, top-eleven
-- average, rated count and top-eleven ids for every wallet (0 differing, 0 unmatched); and the summary of
-- MFL's own account (88,569 Players, ten best, seven bands) was the same jsonb. Locally,
-- supabase/tests/mfl_refresh_squad_stats.sql runs the replaced body and this one over the same fixtures
-- after each of nine census changes and compares every stored column and the function's answer.
--
-- HOW. The three statements keep their order and their writes. In the first, the rated Players and the
-- held ids are each read once into a MATERIALIZED step, so their join can only be a hash or merge join
-- and never 313,518 single lookups. In the third, MFL's own ids and the Players are read the same way.
-- `set enable_indexscan = off` on the function stops the planner reading flow_items through an index in
-- index order (the 383,987-block plan above); a sequential or bitmap read, both in page order, remains.
-- The setting lasts for the function call only. Nothing else in the function wants an index scan:
-- mfl_wallet_holdings is 946 pages and is read whole by the first statement anyway.
--
-- NOT CHANGED: the signature, the return keys, SECURITY INVOKER, search_path, the 90 s limit, every
-- column written, and who may run it.
-- anon-exec: unchanged (mfl_refresh_squad_stats) — CREATE OR REPLACE of an existing fn; ACL preserved, read 12-27: has_function_privilege anon=false, authenticated=false, service_role=true.
--
-- REVERT: re-apply the function block of
-- supabase/migrations/20261226154858_audit_20261226_mfl_club_owner_reads_stored_top_eleven.sql
-- (lines 95 to 169). No data to undo: both bodies write the same values.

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
