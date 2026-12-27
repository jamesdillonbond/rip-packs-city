-- audit_20261226_ballerz_team_summary_probes_per_baller — BUILT 2026-12-26 ~12:45 PM PT (Claude Code cloud,
-- evening-audit thread). APPLIED 2026-12-27 8:25 AM PT as version 20261227162532 by the
-- Cowork audit thread (Trevor 6:20 AM PT: "Do what you think is best"; 8:23 AM PT: "Im here"). Handoff queue item 54.
-- Read back: md5(prosrc) 08dcdad8235bfed6884eaa3467ccad9e = this file's body; anon=false authenticated=false service_role=true; ballerz_templates_team_idx valid, 544 kB; Chicago Squid reads 2,395 blocks in 23 ms warm (12,780 before; above the 1,500 to 1,800 this file predicted: the body alone reads 1,297).
--
-- WHAT. get_ballerz_team_summary (newest body: 20261206211953) answers the header of a Ballerz team page
-- (/ballerz/team/<name>): how many Ballerz the team has, their average and best rating, how many are
-- located in a Flow wallet, how many holders, and the five largest holders. lib/flow-items/read.ts ->
-- readBallerzTeam calls it once per render. A team has between 9 and 254 Ballerz (55 teams).
--
-- MEASURED on production 12-26 12:33-12:36 PM PT (read-only):
--   pg_stat_statements: 12,833 calls, mean 8,477 blocks (404 from disk), mean 765 ms, max 29.5 s.
--   Three calls in one statement (Chicago Squid 254, Nashville Miracle, one unknown name):
--     28,684 blocks, 3,179 of them from disk, 9.0 s (8.2 s of it waiting on disk).
--   The body with the team as a literal, Chicago Squid: 12,780 blocks, 0.52 s warm.
--     2,011 of those are a full scan of ballerz_templates (16 MB, no index on team);
--     10,515 are every Baller item of the collection (9,776 rows over a 305 MB table) read through
--     flow_items_pkey and then matched to the team's 254 templates by a join filter
--     (2,482,850 row pairs compared and discarded).
--   This body's shape, same team, same minute, before the index below exists: 3,533 blocks, 0.15 s
--     (141 from disk). 2,011 of those are still the full scan the index removes.
-- `[flow-items/ballerz-team]` was the third most frequent failed read in the twelve hours to 12:15 PM PT
-- (23 reads past the 8 s bound). A cold call reads thousands of blocks from disk; that is the timeout.
--
-- THE CHANGE, two parts.
--   1. A partial index on ballerz_templates (team) carrying template_id and overall, for minted rows.
--      The table is 10,024 rows; the build holds a write lock for well under a second.
--   2. The same function, with the holder read turned into one index probe per Baller of the team
--      (flow_items_template_idx: collection_id, template_id) instead of a join the planner is free to
--      run over the whole collection. `OFFSET 0` inside the LATERAL keeps the probe per row.
--      Nothing else changes: same filters, same exclusion list, same ordering, same output keys.
--
-- SAME ANSWER. Checked two ways:
--   local Postgres 16 copy (10,024 templates in 57 teams of 1 to 805, a team with no minted Baller,
--   a team of one, NULL and 0 minted, 9,536 Baller items plus 20,730 items of another kind and 60,000
--   of another collection sharing the same template ids, NULL and 42-character holders, an excluded
--   address stored in upper case, three templates with two items): 65 of 65 keys equal (57 answer an
--   object, 8 answer null: unknown name, empty string, wrong case, trailing space, no minted Baller,
--   NULL); 11 of 12 planted defects caught (kind filter, collection filter, holder length, exclusion,
--   exclusion case, unminted counted, one item per template, tiebreak, list length, rounding, empty
--   team). The twelfth, dropping `holder_address is not null`, changes nothing by construction:
--   length(NULL) = 18 is not true, so the next clause already drops the row. The clause is kept.
--   production, 12 teams (the four largest, the four smallest, four from the middle) plus two names
--   that match no team: 14 of 14 equal as jsonb and as text; 1,922 Ballerz, 1,870 located,
--   1,535 holders, 40 top-holder rows compared.
--
-- Guarded: aborts if the live body is not the 20261206211953 one. Signature, language, volatility,
-- search_path and ACL unchanged.
--
-- anon-exec: unchanged (get_ballerz_team_summary) — CREATE OR REPLACE of an existing fn; ACL preserved, verified 12-26 anon=false authenticated=false service_role=true.
--
-- AFTER APPLYING, read back: md5(prosrc) changed; one call for a large team in
-- EXPLAIN (ANALYZE, BUFFERS) should read about 1,500 to 1,800 blocks; pg_stat_statements blocks per call
-- for the function over the next day; `[flow-items/ballerz-team]` lines in the Vercel log.
--
-- REVERT: re-apply the get_ballerz_team_summary body from
-- 20261206211953_audit_20261206_ballerz_flow_evm_holders_and_opensea_sales.sql, then
-- DROP INDEX IF EXISTS public.ballerz_templates_team_idx;

SET LOCAL lock_timeout = '3s';

DO $guard$
DECLARE v_md5 text;
BEGIN
  SELECT md5(prosrc) INTO v_md5 FROM pg_proc WHERE oid = 'public.get_ballerz_team_summary(text)'::regprocedure;
  IF v_md5 <> 'c2f34929bc7b533f34afd1e5478698c9' THEN
    RAISE EXCEPTION 'get_ballerz_team_summary changed since 20261206211953 (live md5 %) -- re-splice', v_md5;
  END IF;
END
$guard$;

CREATE INDEX IF NOT EXISTS ballerz_templates_team_idx
  ON public.ballerz_templates (team) INCLUDE (template_id, overall)
  WHERE (minted > 0);

CREATE OR REPLACE FUNCTION public.get_ballerz_team_summary(p_team text)
RETURNS jsonb
LANGUAGE sql
STABLE
SET search_path TO 'public', 'pg_temp'
AS $$
  with b as materialized (
    select template_id, overall from ballerz_templates where minted > 0 and team = p_team
  ), h as materialized (
    -- One index probe per Baller of the team. OFFSET 0 keeps the planner from flattening this into a
    -- join it may run over every Baller item of the collection (12,780 blocks for a team of 254).
    select i.holder_address
    from b
    cross join lateral (
      select fi.holder_address
      from flow_items fi
      where fi.collection_id = '8ea6e910-7755-4130-8372-59693ee9b187' and fi.template_id = b.template_id
        and fi.kind = 'baller' and fi.holder_address is not null and length(fi.holder_address) = 18
      offset 0
    ) i
    where not exists (select 1 from flowty_excluded_addresses x where lower(x.address) = i.holder_address)
  ), g as materialized (select holder_address, count(*) n from h group by holder_address)
  select case when not exists (select 1 from b) then null else jsonb_build_object(
    'team', p_team,
    'ballerz', (select count(*) from b),
    'avg_overall', (select round(avg(overall), 1) from b),
    'best_overall', (select max(overall) from b),
    'located', (select count(*) from h),
    'holders', (select count(*) from g),
    'top', (select coalesce(jsonb_agg(jsonb_build_object('holder_address', holder_address, 'ballerz', n,
              'username', (select u.username from wallet_usernames u where u.wallet_addr = g2.holder_address)) order by n desc, holder_address), '[]'::jsonb)
            from (select * from g order by n desc, holder_address limit 5) g2)
  ) end
$$;

ANALYZE public.ballerz_templates;
