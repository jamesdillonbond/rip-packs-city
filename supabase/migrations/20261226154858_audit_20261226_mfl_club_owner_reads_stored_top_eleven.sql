-- audit_20261226_mfl_club_owner_reads_stored_top_eleven
--
-- APPLIED 2026-12-26 7:48 AM PT (Claude Code cloud, evening-audit thread) on Trevor's "Fix it all" of ~7:43 AM PT;
-- production recorded it as version 20261226154858. The "Written" and "When applied" lines below are as queued.
-- Read back 7:49 AM PT: md5(prosrc) of both functions equals the bodies in this file.
-- 8:25 AM PT, file only: the two declaration lines were lower case as applied and say CREATE OR REPLACE FUNCTION in
-- capitals now, because the drift guard and the two pin checks look for that text in capitals. Nothing was re-applied;
-- the casing of a declaration line is not stored in the function (docs/reference/testing-and-ci.md).
-- Written 2026-12-26 ~5:50 AM PT (Claude Code cloud, evening-audit thread). Tried on a local Postgres 16
-- (results at the end); not tried on production: it adds a column and replaces two functions, which his
-- "Apply it" of 12-25 11:10 AM did not cover.
-- When applied: name the migration audit_20261226_mfl_club_owner_reads_stored_top_eleven and copy this file to
-- supabase/migrations/<recorded version>_<that name>.sql.
--
-- WHY. An MFL Club page shows who holds the Club and that wallet's eleven best-rated Players
-- (get_mfl_club_owner, lib/flow-items/read.ts). To find the eleven, the function unnests EVERY Player id the
-- wallet holds and looks each one up in flow_items by primary key, then keeps the top eleven.
--   * One call, production, 5:44 AM PT 12-26, Club 40 (its wallet holds 4,813 Players): 4,813 lookups,
--     19,467 blocks touched, 2,627 of them read from disk, 1.59 s (1.51 s of it waiting on those reads).
--   * How many Clubs are like that (mfl_wallet_holdings, same read): 8,292 Clubs held by 2,225 wallets;
--     4,531 of the Clubs sit in wallets with over 200 Players, 1,300 in wallets with over 1,000. The median
--     Club-holding wallet has 48.
--   * What it costs now (pg_stat_statements, two readings 5:35:19 and 5:43:16 AM PT 12-26, 477 s apart):
--     49 calls, 27.2 s of database time, 15,550 blocks read from disk. It was the largest MFL read by time
--     in that window, ahead of the market page's three reads together (22 renders, 23.3 s) and far ahead of
--     the Player pages (939 renders, 5.7 s for their two reads). Since it was created (12-11): 7,711 calls,
--     0.60 s average, 25.0 s at worst, 2,031 blocks a call.
--   * Who is calling. Not established for these 49 calls. An outside crawler has been reading MFL pages
--     since 2 PM PT 12-24 (handoff queue item 46); Club pages are linked from every Player page. If Trevor
--     blocks that crawler the call rate falls, and the cost per call stays what it is for a real visitor
--     opening a Club held by a large wallet.
--
-- WHAT. The daily census already ranks every wallet's Players by rating to compute top11_avg
-- (mfl_refresh_squad_stats, called by lib/flow-items/mfl-census.ts right after the census write). This file
--   1. adds mfl_wallet_holdings.top11_ids bigint[] (nullable, no default: a catalog-only change on a
--      4,531-row table);
--   2. has that run store the ids of the same eleven rows it averages (fewer when under eleven are rated;
--      cleared together with best_overall when a wallet no longer holds a rated Player);
--   3. has get_mfl_club_owner unnest the stored eleven in place of every held Player, ONLY when the stats
--      run is at or after the wallet's last census write (stats_at >= checked_at). In every other case
--      (no stored ids yet, MFL's own account which the run excludes, a census write with no stats run
--      after it) it reads every held Player exactly as today.
-- Names, ratings and positions are still read from flow_items at call time, and the eleven are still sorted
-- by the rating read then. No application code changes: the answer has the same keys.
--
-- WHAT CHANGES FOR A READER (one case). Today a Player OUTSIDE the eleven who is re-rated above the eleventh
-- appears in the list on the next page view. With this file they appear after the next census run (the run
-- is daily; production 12-26: 4,418 of 4,419 wallets with Players have stats_at >= checked_at, and the one
-- without is MFL's own account). The panel's other three figures (best_overall, top11_avg, rated_85_plus)
-- already wait for that run, and the answer already carries stats_at. A Player who LEFT the wallet cannot be
-- listed: a census write moves checked_at past stats_at and the full read is used.
--
-- BEFORE APPLYING, re-read both live functions: this file replaces their whole bodies. The bodies it was
-- built from are the committed ones, and production matched them at 5:46 AM PT 12-26:
--   md5(prosrc) get_mfl_club_owner      = 64024bd6cdbc902eb09e55bd8c6b4669  (20261224182350)
--   md5(prosrc) mfl_refresh_squad_stats = 9ea3fcda7a5c97ba0664e755cd40a288  (20261206223829)
-- If either differs, another session changed it: rebuild from the live body, do not apply this one.
--
-- anon-exec: unchanged (mfl_refresh_squad_stats) — CREATE OR REPLACE of an existing fn; ACL preserved, read 12-26: has_function_privilege anon=false, authenticated=false, service_role=true.
-- anon-exec: unchanged (get_mfl_club_owner) — CREATE OR REPLACE of an existing fn; ACL preserved, read 12-26: has_function_privilege anon=false, authenticated=false, service_role=true.
--
-- AFTER APPLYING. Stored ids are empty until the next census run, so nothing changes until then (every call
-- takes the full read). To see it work without waiting: `select public.mfl_refresh_squad_stats();` (measured
-- 12-06 at 4.5 to 10.2 s; it is the same statement the census runs daily), then
--   select count(*) filter (where top11_ids is not null) as with_ids, count(*) filter (where players > 0) as with_players
--   from mfl_wallet_holdings;                       -- with_ids close to with_players (unrated-only wallets have none)
--   explain (analyze, buffers) select public.get_mfl_club_owner(40);   -- about 19,500 blocks before, under 200 after
--
-- REVERT. Re-apply the two function blocks from 20261224182350 (get_mfl_club_owner) and 20261206223829
-- (mfl_refresh_squad_stats); then `alter table public.mfl_wallet_holdings drop column if exists top11_ids;`.
-- The functions first, or the stats run fails on the missing column.
--
-- TRIED LOCALLY (Postgres 16.16; 120,000 Players, 400 Clubs, 17 wallets from 0 to 4,800 Players, Clubs that
-- resolve by census, by a sale's buyer and by the holder column; the .test.sql file beside this one is the script):
--   * 25 of 25 checks pass. The core one: for all 400 Clubs the new function's answer equals the current
--     function's answer (kept beside it under another name) before the first stats run, after it, after a
--     later census write, and after each further run.
--   * The one difference above is pinned as a difference (exactly the twenty Clubs of the re-rated wallet,
--     until the next run), and a re-rating INSIDE the eleven shows at once.
--   * Nine planted defects, nine caught (comparison dropped, comparison flipped, stored ids read when there
--     are none, ten stored, all stored, stored in id order, never cleared, never stored, worst first).
--   * Blocks touched by one call: a Club in the 4,800-Player wallet 19,728 before, 73 after (production
--     measured 19,467 for 4,813 Players, so the local copy reproduces the cost); a Club in a 48-Player
--     wallet 212 before, 64 after.
--   * NOT measured: the stats run's own added cost on production (one array_agg over rows it already sorts;
--     68,923 blocks for the whole run locally, before and after not separated).

set local lock_timeout = '3s';

alter table public.mfl_wallet_holdings add column if not exists top11_ids bigint[];

comment on column public.mfl_wallet_holdings.top11_ids is
  'Ids of the wallet''s eleven best-rated Players, best first, as ranked by mfl_refresh_squad_stats at stats_at (fewer when under eleven are rated; NULL when none is rated or the run has not reached the wallet). get_mfl_club_owner reads them only when stats_at >= checked_at.';

CREATE OR REPLACE FUNCTION public.mfl_refresh_squad_stats()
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
