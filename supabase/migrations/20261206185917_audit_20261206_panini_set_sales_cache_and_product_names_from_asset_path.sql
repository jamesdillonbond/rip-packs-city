-- 2026-12-06 (Cowork cloud, Panini audit pass; Trevor: "Do what you think is best and take care of as much of
-- this as you can") — two items the morning audit measured and left open.
--
-- (A) A shared set NAME's sales, read from an hourly cache.
--     /panini-blockchain/set/base-prizms-silver rendered "Couldn't load this set's sales": panini_set_sales reads
--     every sale of every edition under the name (3,007 editions, 102,289 sales, 93k buffers) — 6.1 s cold,
--     0.4 s warm, against the page's read budget. 12 set names carry 400+ editions (Base 3,275 … Base Prizms
--     Black Gold 451). panini_set_sales_cache holds the limit-10 answer for those names, rebuilt hourly by
--     refresh_panini_set_sales_cache() (write first; a name that fell under the line is removed by the SET of
--     names written). panini_set_sales_cached() answers from a row under 3 hours old for a single-name,
--     limit-10 call and otherwise calls panini_set_sales unchanged, so a missing, stale or failed cache is the
--     live read, never an empty one. Product-scoped set pages (panini_product_set_sales) are untouched.
--
-- (B) A product with no name takes the name its own card art is filed under.
--     The runner reads a product's name off a pack page; an insert-only set (Downtown, Kaboom!, Color Blast)
--     has none, so its panini_products.name stays NULL and its cards join no product page. Panini files a
--     card's video under its product's directory (pack/NBA/2023/2023_Prizm/…). panini_name_products_from_asset_path()
--     names a NULL-name product when every named product sharing a directory with it carries ONE name and at
--     least 10 named cards share it. Never overwrites a name. Measured 12-06: 2015 -> 2023-24 Panini NFT Prizm
--     Basketball (1,433 named cards in the directory), 2200 -> 2024-25 Panini NFT Best of The NBA (98),
--     2283 -> 2025 Panini NFT Prizm WNBA (789); each unanimous.
--
-- One pg_cron job (minute 15, hourly) runs both; each logs its own pipeline_runs row
-- ('panini-set-sales-cache', 'panini-name-products').
--
-- anon-exec: revoked (refresh_panini_set_sales_cache) — new fn; REVOKE FROM PUBLIC, anon, authenticated below.
-- anon-exec: revoked (panini_set_sales_cached) — new fn; REVOKE FROM PUBLIC, anon, authenticated below; service_role granted.
-- anon-exec: revoked (panini_name_products_from_asset_path) — new fn; REVOKE FROM PUBLIC, anon, authenticated below.
--
-- Revert: select cron.unschedule('rpc-panini-set-sales-cache'); point lib/panini/set-sales.ts back at
-- panini_set_sales; DROP FUNCTION public.panini_set_sales_cached(text[], integer), public.refresh_panini_set_sales_cache(),
-- public.panini_name_products_from_asset_path(); DROP TABLE public.panini_set_sales_cache. Names written by (B)
-- are listed in pipeline_runs.extra->'named'; set them back to NULL by set_id if wanted.

CREATE TABLE IF NOT EXISTS public.panini_set_sales_cache (
  set_name     text PRIMARY KEY,
  payload      jsonb NOT NULL,
  editions     integer NOT NULL,
  build_ms     integer,
  refreshed_at timestamptz NOT NULL
);
ALTER TABLE public.panini_set_sales_cache ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.panini_set_sales_cache FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.panini_set_sales_cache TO service_role;
COMMENT ON TABLE public.panini_set_sales_cache IS
  'Hourly limit-10 answer of panini_set_sales for set names with 400+ editions (2026-12-06). Read only through panini_set_sales_cached, which falls back to the live read when a row is missing or over 3 hours old.';

CREATE OR REPLACE FUNCTION public.refresh_panini_set_sales_cache()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_started timestamptz := clock_timestamp();
  v_names   text[];
  v_done    text[] := '{}';
  v_name    text;
  v_t0      timestamptz;
  v_payload jsonb;
  v_removed integer := 0;
BEGIN
  SELECT array_agg(set_name ORDER BY set_name) INTO v_names
    FROM (SELECT set_name FROM panini_editions WHERE set_name IS NOT NULL GROUP BY set_name HAVING count(*) >= 400) s;
  IF v_names IS NULL THEN
    RAISE EXCEPTION 'no Panini set name with 400+ editions: the catalogue read is wrong, cache left as it is';
  END IF;

  FOREACH v_name IN ARRAY v_names LOOP
    v_t0 := clock_timestamp();
    v_payload := public.panini_set_sales(ARRAY[v_name], 10);
    IF v_payload IS NULL OR jsonb_typeof(v_payload -> 'top') IS DISTINCT FROM 'array' THEN
      RAISE EXCEPTION 'panini_set_sales(%) returned no usable answer', v_name;
    END IF;
    INSERT INTO panini_set_sales_cache (set_name, payload, editions, build_ms, refreshed_at)
    VALUES (v_name, v_payload, COALESCE((v_payload ->> 'editions')::integer, 0),
            (extract(epoch FROM clock_timestamp() - v_t0) * 1000)::integer, clock_timestamp())
    ON CONFLICT (set_name) DO UPDATE
      SET payload = EXCLUDED.payload, editions = EXCLUDED.editions,
          build_ms = EXCLUDED.build_ms, refreshed_at = EXCLUDED.refreshed_at;
    v_done := v_done || v_name;
  END LOOP;

  -- Only after every name was written: drop names that fell under the line, by the set written.
  DELETE FROM panini_set_sales_cache c WHERE NOT (c.set_name = ANY (v_done));
  GET DIAGNOSTICS v_removed = ROW_COUNT;

  PERFORM public.log_pipeline_run('panini-set-sales-cache', v_started, cardinality(v_names), cardinality(v_done), 0,
    cardinality(v_done) = cardinality(v_names), NULL, NULL, NULL, NULL,
    jsonb_build_object('names', cardinality(v_names), 'removed', v_removed,
                       'ms', (extract(epoch FROM clock_timestamp() - v_started) * 1000)::integer,
                       'reads', 'panini_set_sales_cached'));
  RETURN cardinality(v_done);
EXCEPTION WHEN query_canceled OR OTHERS THEN
  PERFORM public.log_pipeline_run('panini-set-sales-cache', v_started, COALESCE(cardinality(v_names), 0), 0, 0, false, SQLERRM,
    NULL, NULL, NULL, jsonb_build_object('sqlstate', SQLSTATE, 'failed_at', v_name));
  RETURN -1;
END;
$function$;

REVOKE EXECUTE ON FUNCTION public.refresh_panini_set_sales_cache() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.panini_set_sales_cached(p_set_names text[], p_limit integer DEFAULT 10)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
  SELECT COALESCE(
    (SELECT c.payload
       FROM panini_set_sales_cache c
      WHERE cardinality(p_set_names) = 1
        AND c.set_name = p_set_names[1]
        AND COALESCE(p_limit, 10) = 10
        AND c.refreshed_at > now() - interval '3 hours'),
    public.panini_set_sales(p_set_names, p_limit))
$function$;

REVOKE EXECUTE ON FUNCTION public.panini_set_sales_cached(text[], integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.panini_set_sales_cached(text[], integer) TO service_role;
COMMENT ON FUNCTION public.panini_set_sales_cached(text[], integer) IS
  'panini_set_sales with an hourly cache in front for one set name at limit 10 (names with 400+ editions). A missing or 3-hour-old row falls back to the live read (2026-12-06).';

CREATE OR REPLACE FUNCTION public.panini_name_products_from_asset_path()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_started timestamptz := clock_timestamp();
  v_named   jsonb := '[]'::jsonb;
  v_left    integer;
  r         record;
BEGIN
  FOR r IN
    WITH unnamed AS (
      SELECT p.set_id FROM panini_products p
       WHERE p.name IS NULL AND EXISTS (SELECT 1 FROM panini_editions e WHERE e.product_set_id = p.set_id)
    ), dirs AS (
      SELECT DISTINCT e.product_set_id AS set_id, lower(regexp_replace(e.video_url, '[^/]+$', '')) AS dir
        FROM panini_editions e JOIN unnamed u ON u.set_id = e.product_set_id
       WHERE e.video_url LIKE '%/%'
    ), cand AS (
      SELECT d.set_id, p.name, count(*) AS cards
        FROM dirs d
        JOIN panini_editions e ON lower(regexp_replace(e.video_url, '[^/]+$', '')) = d.dir AND e.product_set_id <> d.set_id
        JOIN panini_products p ON p.set_id = e.product_set_id AND p.name IS NOT NULL
       GROUP BY d.set_id, p.name
    )
    SELECT c.set_id, min(c.name) AS name, sum(c.cards)::integer AS cards
      FROM cand c GROUP BY c.set_id
    HAVING count(*) = 1 AND sum(c.cards) >= 10
  LOOP
    UPDATE panini_products SET name = r.name WHERE set_id = r.set_id AND name IS NULL;
    IF FOUND THEN
      v_named := v_named || jsonb_build_object('set_id', r.set_id, 'name', r.name, 'cards_in_directory', r.cards);
    END IF;
  END LOOP;

  SELECT count(*) INTO v_left FROM panini_products p
   WHERE p.name IS NULL AND EXISTS (SELECT 1 FROM panini_editions e WHERE e.product_set_id = p.set_id);

  PERFORM public.log_pipeline_run('panini-name-products', v_started, jsonb_array_length(v_named) + v_left,
    jsonb_array_length(v_named), v_left, true, NULL, NULL, NULL, NULL,
    jsonb_build_object('named', v_named, 'still_unnamed_with_cards', v_left));
  RETURN jsonb_build_object('named', v_named, 'still_unnamed_with_cards', v_left);
EXCEPTION WHEN query_canceled OR OTHERS THEN
  PERFORM public.log_pipeline_run('panini-name-products', v_started, 0, 0, 0, false, SQLERRM,
    NULL, NULL, NULL, jsonb_build_object('sqlstate', SQLSTATE));
  RETURN jsonb_build_object('error', SQLERRM);
END;
$function$;

REVOKE EXECUTE ON FUNCTION public.panini_name_products_from_asset_path() FROM PUBLIC, anon, authenticated;

DO $$
DECLARE v bigint;
BEGIN
  v := cron.schedule('rpc-panini-set-sales-cache', '15 * * * *',
    'SELECT public.refresh_panini_set_sales_cache(), public.panini_name_products_from_asset_path()');
  IF v IS NULL THEN RAISE EXCEPTION 'cron.schedule returned no job id'; END IF;
END $$;
