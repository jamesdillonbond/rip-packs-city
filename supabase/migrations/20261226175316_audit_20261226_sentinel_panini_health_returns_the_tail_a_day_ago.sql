-- sentinel_panini_health() also returns what the Sentinel read for the Panini tail about a day ago.
--
-- WHY (queue item 21; Trevor 2026-12-26: "Do it all"). The Panini Ingest warning compared the stalest card
-- (210 h) with "rotation" = editions / walked in 24 h = 132 h. That count includes about 6,000 cards a day the
-- recently-sold walker walks again, so the yardstick is too short and the warning stood on every sweep from
-- 12-22 while the tail held level at 205 to 212 h. The direct test is whether the tail got older in a day.
-- The route writes its reading to pipeline_runs.extra.panini_tail_h on every sweep and reads it back here.
--
-- COST: one index range on (pipeline, started_at), 13 blocks, 6 ms.
-- Two new keys only; every existing key is unchanged. NULL when no sweep 20 to 28 h ago recorded a reading
-- (the route then keeps the old rotation test).
-- Revert: the body in 20261207044347_audit_20261206_sentinel_panini_health_5k_capture_sample.sql.
-- anon-exec: intentional — unchanged: same signature, ACL stays postgres + service_role (sentinel_panini_health)
DO $$
BEGIN
  IF (SELECT md5(prosrc) FROM pg_proc WHERE oid = 'public.sentinel_panini_health()'::regprocedure) <> '9761db5282a6e0bef260b9b093a0f005' THEN
    RAISE EXCEPTION 'sentinel_panini_health changed since it was read; re-derive before replacing';
  END IF;
END $$;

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
  ), prior AS MATERIALIZED (
    SELECT extra->'panini_tail_h' AS tail_h,
           round((extract(epoch FROM now() - started_at) / 3600)::numeric, 1) AS hours_ago
      FROM pipeline_runs
     WHERE pipeline = 'sentinel'
       AND started_at BETWEEN now() - interval '28 hours' AND now() - interval '20 hours'
       AND jsonb_typeof(extra->'panini_tail_h') = 'number'
     ORDER BY started_at DESC
     LIMIT 1
  )
  SELECT jsonb_build_object(
    'newest_walk_at',     (SELECT max(last_seen_at) FROM panini_editions),
    'edition_age_max_h',  (SELECT round((extract(epoch FROM now() - min(last_seen_at)) / 3600)::numeric, 1) FROM panini_editions),
    'prior_tail_h',       (SELECT tail_h FROM prior),
    'prior_tail_hours_ago', (SELECT hours_ago FROM prior),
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
