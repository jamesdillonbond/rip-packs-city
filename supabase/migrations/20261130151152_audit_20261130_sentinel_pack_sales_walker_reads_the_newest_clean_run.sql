-- audit_20261130_sentinel_pack_sales_walker_reads_the_newest_clean_run
--
-- 2026-11-30 (PT, ~7:10 AM; Claude Code cloud, autonomous pass). Sentinel 7:04 AM PT:
--   "⚠️ Pack Sales Ingest (All Day): Newest allday pack sale: 161.7h ago (warn 96h / crit 168h) — our walker is NOT
--   clean (last run 0min ago)". An hour earlier the same arm read OK on the chain feed (newest 0.5 h) because the
--   walker was clean.
--
-- WHY. `atlas-pack-sales-ingest` runs EVERY MINUTE, and Cloudflare challenges Atlas at a base rate: in the 24 h to
-- 7:15 AM PT, 100 of 1,440 runs had nfl_head NOT ok and 110 had nba_head NOT ok (~7 %; `kind: challenge`,
-- "HTTP 403 … Just a moment..."), each re-read on the next minute. sentinel_pack_sales_feeds() judged the walker
-- from the SINGLE newest run, so an hourly sentinel landing on a challenged minute (7:04 was one) read "walker NOT
-- clean" and fell back to Dapper's frozen pack-sales index (#218) — 161.7 h, CRITICAL from ~1 PM PT 11-30. That
-- is ~7 % of hours paging a false CRITICAL for a lane that was clean the minute before and the minute after.
--
-- WHAT. Per lane, `walker` is the NEWEST run IN THE LAST HOUR whose run AND head page were ok; only when no such
-- run exists does it fall back to the newest run (whatever it says). A walker genuinely failing for an hour still
-- reads NOT clean (and the route's upstream-down branch still sees its error); one challenged minute no longer
-- flips the verdict. Output shape unchanged (the route reads ok / partial / started_at / error), plus two
-- informational keys: runs_1h, clean_runs_1h.
--
-- anon-exec: unchanged (sentinel_pack_sales_feeds) — CREATE OR REPLACE of an existing fn; ACL preserved, asserted below.
-- REVERT: re-apply 20261127234553_audit_20261127_sentinel_pack_sales_feeds_reads_the_atlas_walker.sql (its base
-- assertion must then be relaxed to this file's resulting md5).

SET LOCAL lock_timeout = '3s';

DO $mig$
BEGIN
  IF (SELECT md5(prosrc) FROM pg_proc WHERE oid = 'public.sentinel_pack_sales_feeds()'::regprocedure)
     IS DISTINCT FROM 'ab719e132dcb7bf91318b023c4e199e6' THEN
    RAISE EXCEPTION 'base drifted: sentinel_pack_sales_feeds is not the 20261127234553 body';
  END IF;
END
$mig$;

CREATE OR REPLACE FUNCTION public.sentinel_pack_sales_feeds()
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  WITH lanes(key, slug, page) AS (
    VALUES ('topshot', 'nba_top_shot', 'nba_head'),
           ('allday',  'nfl_all_day',  'nfl_head')
  ), recent AS (
    -- the Atlas lane (one run per minute) replaced the retired Studio walkers on 11-18
    SELECT r.started_at, r.ok, r.error, r.extra
      FROM public.pipeline_runs r
     WHERE r.pipeline = 'atlas-pack-sales-ingest'
       AND r.started_at > now() - interval '60 minutes'
  ), latest AS (
    SELECT r.started_at, r.ok, r.error, r.extra
      FROM public.pipeline_runs r
     WHERE r.pipeline = 'atlas-pack-sales-ingest'
     ORDER BY r.started_at DESC LIMIT 1
  ), pick AS (
    -- 2026-11-30: the newest CLEAN run in the hour (a ~7 % Cloudflare challenge on one minute is not a dirty
    -- walker); the newest run only when the whole hour had none.
    SELECT l.key, l.page,
           coalesce(
             (SELECT to_jsonb(c) FROM (
                SELECT x.started_at, x.ok, x.error, x.extra FROM recent x
                 WHERE x.ok AND coalesce((x.extra -> 'pages' -> l.page ->> 'ok')::boolean, false)
                 ORDER BY x.started_at DESC LIMIT 1) c),
             (SELECT to_jsonb(z) FROM latest z)) AS w,
           (SELECT count(*) FROM recent) AS runs_1h,
           (SELECT count(*) FROM recent x
             WHERE x.ok AND coalesce((x.extra -> 'pages' -> l.page ->> 'ok')::boolean, false)) AS clean_runs_1h
      FROM lanes l
  )
  SELECT jsonb_object_agg(l.key, jsonb_build_object(
    'chain_newest_sale_at',
      (SELECT max(p.sealed_at) FROM public.pack_purchases p
        WHERE p.event_kind = 'secondary_sale'
          AND p.collection_id = (SELECT c.id FROM public.collections c WHERE c.slug = l.slug)),
    'walker',
      (SELECT CASE WHEN k.w IS NULL THEN NULL ELSE jsonb_build_object(
                'started_at', k.w ->> 'started_at',
                'ok', ((k.w ->> 'ok')::boolean AND coalesce((k.w -> 'extra' -> 'pages' -> k.page ->> 'ok')::boolean, false)),
                'partial', NOT coalesce((k.w -> 'extra' -> 'pages' -> k.page ->> 'ok')::boolean, false),
                'head_new', k.w -> 'extra' -> 'pages' -> k.page -> 'inserted',
                'source', 'atlas-pack-sales-ingest',
                'error', left(k.w ->> 'error', 200),
                'runs_1h', k.runs_1h,
                'clean_runs_1h', k.clean_runs_1h) END
         FROM pick k WHERE k.key = l.key)))
  FROM lanes l
$function$;

DO $mig$
DECLARE v jsonb;
BEGIN
  IF has_function_privilege('anon', 'public.sentinel_pack_sales_feeds()', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.sentinel_pack_sales_feeds()', 'EXECUTE') THEN
    RAISE EXCEPTION 'anon/authenticated EXECUTE on sentinel_pack_sales_feeds';
  END IF;
  v := public.sentinel_pack_sales_feeds();
  IF jsonb_typeof(v -> 'allday' -> 'walker') <> 'object' OR (v -> 'allday' -> 'walker' ->> 'started_at') IS NULL THEN
    RAISE EXCEPTION 'post-condition: allday walker missing: %', v;
  END IF;
END
$mig$;
