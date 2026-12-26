-- Local test for 20261226-mfl-club-owner-reads-stored-top-eleven.sql. Throwaway Postgres only.
--
--   M1=supabase/migrations/20261206223829_audit_20261206_mfl_squad_strength_and_unpulled_pool.sql
--   M2=supabase/migrations/20261224182350_audit_20261224_mfl_club_catalog_and_pack_types.sql
--   sed -n '42,114p' $M1 > /tmp/old-stats.sql      # mfl_refresh_squad_stats as it is live
--   sed -n '99,156p' $M2 > /tmp/old-owner.sql      # get_mfl_club_owner as it is live
--   createdb mfl_club_owner_test
--   psql -v ON_ERROR_STOP=1 -d mfl_club_owner_test -v old_stats=/tmp/old-stats.sql -v old_owner=/tmp/old-owner.sql \
--        -v new=docs/pending-sql/20261226-mfl-club-owner-reads-stored-top-eleven.sql -f <this file>
--
-- Run 5:50 AM PT 12-26 on Postgres 16.16: 25 checks, ALL PASSED; 9 single defects planted in the queued
-- file's two functions, 9 caught.
--
-- It builds the six tables the two functions touch, installs the LIVE (old) functions, keeps the old
-- get_mfl_club_owner beside the new one as ref_get_mfl_club_owner, applies the queued file in one
-- transaction, and asserts. The core assertion compares the two functions' answers for all 400 Clubs.
-- Every assertion RAISEs on failure; the last line printed is "ALL PASSED".
\set ON_ERROR_STOP 1
\set QUIET 1
SET client_min_messages = notice;
\set c '''46701f87-dc58-4edd-b38a-7b44d7acf6d4'''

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
select :c::uuid, 'player', g, 'Player ' || g, case when random() < 0.04 then null else 40 + floor(random() * 55)::int end, array['ST']
from generate_series(1, 120000) g;
-- 400 Clubs.
insert into flow_items (collection_id, kind, nft_id, name) select :c::uuid, 'club', g, 'Club ' || g from generate_series(1, 400) g;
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
select :c::uuid, 'club', g, '0xw0000000000011', now() - interval '1 minute' from generate_series(321, 330) g;
insert into flow_item_sales (collection_id, kind, nft_id, buyer_address, sold_at)
select :c::uuid, 'club', g, '0xff8d2bbed8164db0', now() - interval '1 minute' from generate_series(331, 335) g;
insert into flow_item_sales (collection_id, kind, nft_id, buyer_address, sold_at)
select :c::uuid, 'club', g, '0xnevercounted000', now() - interval '1 minute' from generate_series(336, 340) g;
-- Clubs 341..350: the holder column names wallet 9 (1,000 Players), read after the census.
update flow_items set holder_address = '0xw0000000000009', holder_checked_at = now() - interval '2 minutes' where kind = 'club' and nft_id between 341 and 350;
insert into wallet_usernames values ('0xw0000000000011', 'big_squad');
insert into flowty_excluded_addresses (address) values ('0xW0000000000005');
analyze;

-- The live functions, then the old owner read kept under another name, then the queued file.
\i :old_stats
\i :old_owner
alter function public.get_mfl_club_owner(bigint) rename to ref_get_mfl_club_owner;
-- Before the queued file there is no top11_ids column: the old stats run works as it does today.
select public.mfl_refresh_squad_stats() as old_run \gset
begin;
\i :new
commit;
-- The old run stored nothing in the new column, so the first block below starts from "no stored ids".

\o /dev/null
create or replace function pg_temp.mismatches() returns integer language sql as $$
  select count(*)::int from generate_series(1, 400) g where public.ref_get_mfl_club_owner(g::bigint) is distinct from public.get_mfl_club_owner(g::bigint)
$$;
create or replace function pg_temp.must(ok boolean, what text) returns void language plpgsql as $$
begin if ok is not true then raise exception 'FAILED: %', what; end if; raise notice 'ok: %', what; end $$;

-- 1. Before the first stats run with the new function: no stored ids anywhere, every answer is the old answer.
select pg_temp.must((select count(*) from mfl_wallet_holdings where top11_ids is not null) = 0, '1a no stored ids before the first run');
select pg_temp.must(pg_temp.mismatches() = 0, '1b all 400 clubs answer the same before the first run');

-- 2. The stats run.
select public.mfl_refresh_squad_stats() as stats_run \gset
select pg_temp.must((select count(*) from mfl_wallet_holdings where top11_ids is not null) = 14, '2a fourteen wallets with a rated Player carry stored ids');
select pg_temp.must((select top11_ids is null from mfl_wallet_holdings where address = '0xff8d2bbed8164db0'), '2b MFL''s own account is not given ids (the run excludes it)');
select pg_temp.must((select top11_ids is null from mfl_wallet_holdings where address = '0xwunrated0000000'), '2c a wallet with no rated Player is not given ids');
select pg_temp.must((select top11_ids is null from mfl_wallet_holdings where address = '0xw0000000000001'), '2d a wallet with no Player is not given ids');
select pg_temp.must((select bool_and(cardinality(top11_ids) <= 11) from mfl_wallet_holdings where top11_ids is not null), '2e never more than eleven');
select pg_temp.must((select cardinality(top11_ids) between 1 and 3 from mfl_wallet_holdings where address = '0xw0000000000002'), '2f a three-Player wallet stores at most three');
select pg_temp.must((select top11_avg is null and top11_ids is not null from mfl_wallet_holdings where address = '0xw0000000000002'), '2g under eleven rated: no average, ids kept');
-- stored ids are exactly the old function's eleven, in its order
select pg_temp.must((
  select bool_and(h.top11_ids = (select array_agg((e->>'nft_id')::bigint order by ord) from jsonb_array_elements(public.ref_get_mfl_club_owner(h.club_ids[1])->'best') with ordinality as t(e, ord)))
  from mfl_wallet_holdings h where h.top11_ids is not null and h.address not in ('0xw0000000000011', '0xw0000000000009')
), '2h stored ids equal the old answer''s eleven, in order');
select pg_temp.must(pg_temp.mismatches() = 0, '2i all 400 clubs answer the same after the run');
select pg_temp.must((select jsonb_array_length(public.get_mfl_club_owner(321)->'best') = 11 and public.get_mfl_club_owner(321)->>'source' = 'sale' and public.get_mfl_club_owner(321)->>'username' = 'big_squad'), '2j a sold club resolves to the buyer, with eleven');
select pg_temp.must((select public.get_mfl_club_owner(336)->>'counted' = 'false' and public.get_mfl_club_owner(336)->'best' = '[]'::jsonb), '2k an uncounted buyer: counted false, empty list');
select pg_temp.must((select public.get_mfl_club_owner(399) is null), '2l a club nobody is known to hold answers NULL');
select pg_temp.must((select jsonb_array_length(public.get_mfl_club_owner(331)->'best') = 11 and public.get_mfl_club_owner(331)->>'kind' = 'mfl'), '2m MFL''s own account still lists eleven, by the full read');

-- 3. A census write AFTER the stats run (a Player in the eleven left the wallet): the full read is used, same answer.
update mfl_wallet_holdings set player_ids = array_remove(player_ids, top11_ids[1]), players = players - 1, checked_at = now() + interval '1 minute'
 where address = '0xw0000000000012';
select pg_temp.must((select not (public.get_mfl_club_owner(221)->'best') @> jsonb_build_array(jsonb_build_object('nft_id', (select top11_ids[1] from mfl_wallet_holdings where address = '0xw0000000000012')))), '3a the departed Player is not listed');
select pg_temp.must(pg_temp.mismatches() = 0, '3b all 400 clubs answer the same after a later census write');

-- 4. The next stats run stores the new eleven.
update mfl_wallet_holdings set checked_at = now() - interval '1 minute' where address = '0xw0000000000012';
select public.mfl_refresh_squad_stats() as stats_run2 \gset
select pg_temp.must((select stats_at >= checked_at from mfl_wallet_holdings where address = '0xw0000000000012'), '4a stats at or after the census write');
select pg_temp.must(pg_temp.mismatches() = 0, '4b all 400 clubs answer the same after the second run');

-- 5. THE ONE DIFFERENCE. A Player outside the stored eleven is re-rated to 99 between two stats runs: the full read
--    lists them at once, the stored ids list them from the next run. Ratings INSIDE the eleven are read now.
update flow_items set overall = 99 where kind = 'player' and nft_id = (
  select u.pid from mfl_wallet_holdings h cross join lateral unnest(h.player_ids) u(pid) where h.address = '0xw0000000000010' and not (u.pid = any(h.top11_ids)) order by u.pid limit 1);
select pg_temp.must(pg_temp.mismatches() = 20, '5a exactly that wallet''s twenty clubs differ until the next run');
update flow_items set overall = 41 where kind = 'player' and nft_id = (select top11_ids[1] from mfl_wallet_holdings where address = '0xw0000000000008');
select pg_temp.must((select (public.get_mfl_club_owner(141)->'best'->10->>'overall')::int = 41), '5b a re-rating inside the eleven shows at once, re-ordered');
select public.mfl_refresh_squad_stats() as stats_run3 \gset
select pg_temp.must(pg_temp.mismatches() = 0, '5c all 400 clubs answer the same after the next run');

-- 6. A wallet whose rated Players all lose their rating: ids cleared with the other stats.
update flow_items set overall = null where kind = 'player' and nft_id = any((select player_ids from mfl_wallet_holdings where address = '0xw0000000000002')::bigint[]);
select public.mfl_refresh_squad_stats() as stats_run4 \gset
select pg_temp.must((select top11_ids is null and best_overall is null from mfl_wallet_holdings where address = '0xw0000000000002'), '6a ids cleared with best_overall');
select pg_temp.must(pg_temp.mismatches() = 0, '6b all 400 clubs answer the same');
-- 7. The stats run's own return value is unchanged in shape.
select pg_temp.must((select (:'stats_run4')::jsonb ?& array['squads_rated', 'pool_players', 'pool_unread']), '7 the run returns the same three keys');
\o
\echo ALL PASSED
