-- 2026-12-06 · sentinel_panini_health: the serial-paging leg samples the newest 5,000 captures, not 20,000.
-- anon-exec: not granted (sentinel_panini_health) — CREATE OR REPLACE keeps the live ACL.
--
-- WHY. The Sentinel's Panini Ingest arm read "INCONCLUSIVE (db saturated) — statement timeout" on 3 of the 4
-- runs in the Vercel log 12-06 (12:04, 3:04, 6:04 PM PT). pg_stat_statements: 2,050 calls, mean 7.4 s, max
-- 29.9 s (the 30 s service_role cap), 61.9k buffers/call — the header in app/api/sentinel/route.ts says ~70 ms.
-- Per leg (EXPLAIN ANALYZE BUFFERS, 12-06 ~8:45 PM PT): the four panini_editions legs + newest sale 29.9k
-- buffers / 126 ms; the pipeline_runs pass 4.4k / 0.4 s; the serials leg 17.6k buffers, 14.0k of them cold
-- reads, 13.7 s — every one of its 20,000 rows is a heap fetch (fresh pages are never all-visible).
--
-- THE SAMPLE STILL SEES THE PROPERTY. The leg catches the runner regressing to one 30-row page (max <= 30).
-- Over the 26 h window (~956k captures), cut into consecutive 5,000-row slices: 192 slices, 0 at or below 30,
-- minimum 139, 5th percentile 251. At 2,000 rows one slice of 478 read 25, so 2,000 would false-warn; 5,000
-- keeps a 4.6x margin. Cost at 5,000: 4.65k buffers (5,000 heap fetches), ~3.8x less than 20,000.
--
-- The function now also returns 'newest_captures_sample' (5000) and the route labels the leg from it, so the
-- label cannot claim a sample size the body does not take.
--
-- REVERT: re-apply the body from 20261201022909_audit_20261130_sentinel_panini_health_one_pass_over_runs.sql
-- (the route falls back to "20k" when the key is absent).

DO $premise$
BEGIN
  IF (SELECT md5(prosrc) FROM pg_proc WHERE oid = 'public.sentinel_panini_health()'::regprocedure) <> 'd1afe1ba35a43c3259e9660eeea94623' THEN
    RAISE EXCEPTION 'premise: sentinel_panini_health changed since read; re-read before replacing';
  END IF;
END
$premise$;

CREATE OR REPLACE FUNCTION public.sentinel_panini_health()
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
  WITH ingest_runs AS MATERIALIZED (
    SELECT started_at,
           (extra->>'sales_history_unrecognised_keys')::int AS unrecognised_keys,
           extra->'sales_history_unrecognised_sample'       AS unrecognised_sample
      FROM pipeline_runs
     WHERE pipeline = 'panini-ingest' AND started_at > now() - interval '24 hours'
       AND extra ? 'sales_history_unrecognised_keys'
  )
  SELECT jsonb_build_object(
    'newest_walk_at',     (SELECT max(last_seen_at) FROM panini_editions),
    'edition_age_max_h',  (SELECT round((extract(epoch FROM now() - min(last_seen_at)) / 3600)::numeric, 1) FROM panini_editions),
    'editions',           (SELECT count(*) FROM panini_editions),
    'edition_refreshed_24h',
                          (SELECT count(*) FROM panini_editions WHERE last_seen_at > now() - interval '24 hours'),
    'max_serials_per_edition_newest_captures',
                          (SELECT COALESCE(max(n), 0) FROM (
                             SELECT count(*) AS n FROM (
                               SELECT edition_external_id FROM panini_card_serials
                                WHERE captured_at > now() - interval '26 hours'
                                ORDER BY captured_at DESC
                                LIMIT 5000) r
                              GROUP BY edition_external_id) z),
    'newest_captures_sample', 5000,
    'newest_sale_at',     (SELECT max(last_sale_at) FROM panini_card_serials),
    'unrecognised_sale_keys_24h',
                          (SELECT sum(unrecognised_keys) FROM ingest_runs),
    'unrecognised_sale_keys_sample',
                          (SELECT unrecognised_sample FROM ingest_runs
                            WHERE unrecognised_keys > 0
                            ORDER BY started_at DESC LIMIT 1)
  )
$function$;
