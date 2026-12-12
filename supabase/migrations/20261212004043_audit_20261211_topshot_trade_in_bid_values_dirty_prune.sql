-- 2026-12-11 follow-up to 20261212002341 (same session). The first pg_cron tick (4:27 PM PT) spent its whole 45 s
-- budget on the DIRTY read and computed 0 editions: `ingested_at > now() - 2 h` has no index on sales_2020..2025, so
-- every old partition was scanned (EXPLAIN: 187k buffers read, 53.5 s). Adding `sold_at > now() - 30 days` prunes to
-- the live partition (indexed on ingested_at; ~5 ms). A late-ingested sale older than 30 days is picked up by the
-- 20-hour stale pass instead. Body otherwise unchanged.
-- anon-exec: unchanged (refresh_topshot_trade_in_bid_values) — CREATE OR REPLACE of an existing fn; ACL preserved, verified anon=false 2026-12-11.
-- Revert: re-apply the function body from 20261212002341.
CREATE OR REPLACE FUNCTION public.refresh_topshot_trade_in_bid_values(p_budget integer DEFAULT 400, p_seconds integer DEFAULT 40)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_t0 timestamptz := clock_timestamp();
  v_done int := 0; v_dirty int := 0; v_seed int := 0; v_stale int := 0; v_priced int := 0;
  r record;
BEGIN
  FOR r IN
    WITH dirty AS (
      SELECT s.edition_id AS id, max(s.ingested_at) AS ing
        FROM public.sales s
       WHERE s.collection_id = '95f28a17-224a-4025-96ad-adf8a4c63bfd'
         AND s.ingested_at > now() - interval '2 hours'
         -- prunes to the live partition: sales_2020..2025 carry no ingested_at index (first tick: 53 s of seq scans)
         AND s.sold_at > now() - interval '30 days'
         AND s.edition_id IS NOT NULL
       GROUP BY 1
    ), cand AS (
      SELECT d.id, 1 AS kind FROM dirty d
       WHERE NOT EXISTS (SELECT 1 FROM public.topshot_trade_in_bid_values t WHERE t.edition_id = d.id AND t.computed_at >= d.ing)
      UNION ALL
      SELECT x.id, 2 FROM (
        SELECT e.id FROM public.editions e
         WHERE e.collection_id = '95f28a17-224a-4025-96ad-adf8a4c63bfd'
           AND e.external_id ~ '^[0-9]+:[0-9]+(::[0-9]+)?$'
           AND NOT EXISTS (SELECT 1 FROM public.topshot_trade_in_bid_values t WHERE t.edition_id = e.id)
         ORDER BY e.id LIMIT greatest(p_budget, 1)) x
      UNION ALL
      SELECT y.edition_id, 3 FROM (
        SELECT t.edition_id FROM public.topshot_trade_in_bid_values t
         WHERE t.computed_at < now() - interval '20 hours'
           AND t.last_sale_at > now() - interval '366 days'
         ORDER BY t.computed_at LIMIT greatest(p_budget, 1)) y
    )
    SELECT c.id, min(c.kind) AS kind, e.external_id::text AS ext
      FROM cand c
      JOIN public.editions e ON e.id = c.id
     WHERE e.collection_id = '95f28a17-224a-4025-96ad-adf8a4c63bfd'
       AND e.external_id ~ '^[0-9]+:[0-9]+(::[0-9]+)?$'
     GROUP BY c.id, e.external_id
     ORDER BY min(c.kind), c.id
     LIMIT greatest(p_budget, 1)
  LOOP
    EXIT WHEN clock_timestamp() - v_t0 > make_interval(secs => p_seconds);
    INSERT INTO public.topshot_trade_in_bid_values AS t
           (edition_id, external_id, bid_value, n_sales, oldest_used_at, last_sale_at, capped, computed_at)
    SELECT r.id, r.ext, v.bid_value, v.n_sales, v.oldest_used_at, v.last_sale_at, coalesce(v.capped, false), clock_timestamp()
      FROM public._topshot_trade_in_bid_value(r.id) v
    ON CONFLICT (edition_id) DO UPDATE
       SET external_id = EXCLUDED.external_id, bid_value = EXCLUDED.bid_value, n_sales = EXCLUDED.n_sales,
           oldest_used_at = EXCLUDED.oldest_used_at, last_sale_at = EXCLUDED.last_sale_at,
           capped = EXCLUDED.capped, computed_at = EXCLUDED.computed_at;
    v_done := v_done + 1;
    IF r.kind = 1 THEN v_dirty := v_dirty + 1; ELSIF r.kind = 2 THEN v_seed := v_seed + 1; ELSE v_stale := v_stale + 1; END IF;
  END LOOP;
  SELECT count(*) INTO v_priced FROM public.topshot_trade_in_bid_values WHERE bid_value IS NOT NULL;
  RETURN jsonb_build_object('ok', true, 'computed', v_done, 'dirty', v_dirty, 'seed', v_seed, 'stale', v_stale,
                            'priced_total', v_priced, 'seconds', round(extract(epoch FROM clock_timestamp() - v_t0)::numeric, 1));
END;
$$;
