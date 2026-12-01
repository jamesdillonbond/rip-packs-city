-- 2026-11-30 · sentinel_panini_health: read the 24 h of panini-ingest pipeline_runs ONCE, not twice.
-- anon-exec: not granted (sentinel_panini_health) — CREATE OR REPLACE keeps the live ACL; has_function_privilege('anon') read false 11-30.
--
-- MEASURED 11-30 ~5:30 PM PT: the sentinel's Panini arm went INCONCLUSIVE (statement timeout) reading cold
-- pages. After a VACUUM of panini_sales / panini_editions and idx_panini_editions_last_seen_at (20261201022355)
-- the arm is 28.0k buffers, of which 10.7k are its two unrecognised-sale-key legs: each walks all ~6,430
-- panini-ingest runs of the last 24 h (4,289 heap blocks) separately. One MATERIALIZED pass: 4.35k buffers.
--
-- EQUIVALENCE: the old sample leg filtered `(extra->>'sales_history_unrecognised_keys')::int > 0` with no
-- `extra ? key` test; a row lacking the key yields NULL there and is excluded, so restricting the shared
-- pass to `extra ? key` drops nothing either leg could return. Live 11-30: both forms return sum 0 / sample
-- null (a weak control — no positive row existed in the window).
--
-- REVERT: re-apply the body from 20261122175551_audit_20261122_sentinel_panini_health_unrecognised_sale_keys.sql.

DO $premise$
BEGIN
  IF (SELECT md5(prosrc) FROM pg_proc WHERE oid = 'public.sentinel_panini_health()'::regprocedure) <> '2a0f16704442574727bded22ca43ffd5' THEN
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
                                LIMIT 20000) r
                              GROUP BY edition_external_id) z),
    'newest_sale_at',     (SELECT max(last_sale_at) FROM panini_card_serials),
    'unrecognised_sale_keys_24h',
                          (SELECT sum(unrecognised_keys) FROM ingest_runs),
    'unrecognised_sale_keys_sample',
                          (SELECT unrecognised_sample FROM ingest_runs
                            WHERE unrecognised_keys > 0
                            ORDER BY started_at DESC LIMIT 1)
  )
$function$;
