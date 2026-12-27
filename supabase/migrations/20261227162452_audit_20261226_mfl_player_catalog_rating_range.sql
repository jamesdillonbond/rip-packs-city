-- audit_20261226_mfl_player_catalog_rating_range — BUILT 2026-12-26 ~11:45 AM PT (Claude Code cloud,
-- evening-audit thread). APPLIED 2026-12-27 8:24 AM PT as version 20261227162452 by the
-- Cowork audit thread (Trevor 6:20 AM PT: "Do what you think is best"; 8:23 AM PT: "Im here"). Handoff queue item 52.
-- Read back: md5(prosrc) caf56a91e123ce02313869f6d241fad7 = this file's body; anon=false authenticated=false service_role=true; ceiling 60 reads 1,885 blocks in 69 ms (121,078 blocks, 3.4 s before).
--
-- WHAT. get_mfl_player_catalog (20261206235257) lists MFL Players in rating order for the Market tab.
-- Its two rating bounds were written `(p_min_overall is null or x.overall >= p_min_overall)`. A SQL
-- function is planned without its argument values, so neither bound can become an index condition:
-- the read walks mfl_player_facets_rating from the TOP rating down and throws away every Player rated
-- above the ceiling, one heap fetch each.
--
-- WHO ASKS. Every MFL Player page links to the list of same-rated Players
-- (components/item-collection/ItemViews.tsx, "Other CB Players rated 55" ->
-- /mfl/market?cmin=55&cmax=55&cpos=CB), and the Market tab's own rating chips send both bounds. 421,335
-- Player pages carry that link, so a crawler that follows it sends the worst case every time.
--
-- MEASURED on production 12-26 ~11:20 AM PT (read-only):
--   unfiltered page one                1,940 blocks, 144 ms
--   ceiling 60 (p_max_overall = 60)  121,078 blocks, 3.4 s   <- discards ~200,000 rows rated above 60
--   pg_stat_statements since 08-11:   18,739 calls, mean 104,269 blocks a call, mean 518 ms, max 29.99 s
-- and `[flow-items/mfl-player-catalog]` was the second most frequent failed read in the two hours to
-- 11:17 AM PT (13 reads past the page's 8 s bound).
--
-- THE CHANGE. Two lines: each bound becomes a plain comparison against coalesce(arg, int4 limit), which
-- IS an index condition under a generic plan, so the walk starts at the ceiling. Nothing else in the
-- body changes. mfl_player_facets.overall is NOT NULL (pg_attribute.attnotnull, read 12-26; 0 null
-- rows), so `overall >= -2147483648` is true exactly where `p_min_overall is null` was.
--
-- PROVEN on a local Postgres 16 copy (421,335 synthetic rows incl. ratings -5, 0 and 150, NULL
-- positions and ages, a second collection's names, three holder kinds):
--   old and new return the same jsonb for every one of 5,760 argument combinations
--   (6 floors x 6 ceilings x 4 positions x 2 ages x 4 limits x 5 offsets, NULLs and out-of-range included;
--   1,520 of them return rows); 6 of 6 planted defects caught (either bound strict, either default
--   narrowed to 0 or 100, bounds swapped, ceiling dropped);
--   blocks, old -> new:  ceiling 60          85,499 -> 1,737
--                        55..55, CB         110,766 -> 2,015
--                        unfiltered           1,863 -> 1,866 (unchanged)
--                        GK, age <= 17       18,644 -> 18,647 (unchanged: a position or age filter
--                                            still walks; not this change)
--
-- Guarded: aborts if the live body is not the 20261206235257 one (CREATE OR REPLACE is a full-body
-- write). Signature, language, volatility, search_path and ACL unchanged.
--
-- anon-exec: unchanged (get_mfl_player_catalog) — CREATE OR REPLACE of an existing fn; ACL preserved, verified 12-26 anon=false authenticated=false service_role=true.
--
-- REVERT: re-apply get_mfl_player_catalog from 20261206235257_audit_20261206_mfl_player_facets.sql.

DO $guard$
DECLARE v_md5 text;
BEGIN
  SELECT md5(prosrc) INTO v_md5 FROM pg_proc
   WHERE oid = 'public.get_mfl_player_catalog(integer, integer, text, integer, integer, integer)'::regprocedure;
  IF v_md5 <> 'c86de1e3cab451179f54a32fb478253d' THEN
    RAISE EXCEPTION 'get_mfl_player_catalog changed since 20261206235257 (live md5 %) -- re-splice', v_md5;
  END IF;
END
$guard$;

CREATE OR REPLACE FUNCTION public.get_mfl_player_catalog(
  p_min_overall integer default null, p_max_overall integer default null, p_position text default null,
  p_max_age_at_mint integer default null, p_limit integer default 50, p_offset integer default 0)
returns jsonb
language sql
stable
security invoker
set search_path = public
as $$
  with page as (
    select x.nft_id, x.overall, x.positions, x.age_at_mint
    from mfl_player_facets x
    where x.overall >= coalesce(p_min_overall, -2147483648)
      and x.overall <= coalesce(p_max_overall, 2147483647)
      and (p_position is null or upper(p_position) = any (x.positions))
      and (p_max_age_at_mint is null or x.age_at_mint <= p_max_age_at_mint)
    order by x.overall desc, x.nft_id
    limit greatest(1, least(p_limit, 100)) + 1
    offset greatest(0, least(p_offset, 5000))
  ), numbered as (
    select p.*, row_number() over (order by p.overall desc, p.nft_id) as rn from page p
  )
  select jsonb_build_object(
    'has_more', (select count(*) from numbered) > greatest(1, least(p_limit, 100)),
    'rows', (select coalesce(jsonb_agg(jsonb_build_object(
               'nft_id', n.nft_id,
               'name', (select f.name from flow_items f where f.collection_id = '46701f87-dc58-4edd-b38a-7b44d7acf6d4' and f.kind = 'player' and f.nft_id = n.nft_id),
               'overall', n.overall, 'positions', n.positions, 'age_at_mint', n.age_at_mint,
               'holder', (select jsonb_build_object(
                            'address', w.address,
                            'username', (select u.username from wallet_usernames u where u.wallet_addr = w.address limit 1),
                            'kind', case
                              when w.address in ('0xff8d2bbed8164db0', '0x15e71a9f7fe7d53d') then 'mfl'
                              when w.address in ('0x6fec8986261ecf49') then 'unidentified'
                              when exists (select 1 from flowty_excluded_addresses x where lower(x.address) = w.address) then 'system'
                              else 'collector' end)
                          from mfl_wallet_holdings w where w.player_ids @> array[n.nft_id] order by w.checked_at desc limit 1))
               order by n.rn), '[]'::jsonb)
             from numbered n where n.rn <= greatest(1, least(p_limit, 100))))
$$;
