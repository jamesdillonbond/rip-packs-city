-- UFC Strike: re-price the STALE editions whose price was read off one-cent wallet transfers.
-- Follows 20261225020157 (sales_market no longer returns them). Without this the old prices would stand up to
-- seven days, until the cold-tail writer reaches each edition.
-- Same estimator as drain_fmv_cold_tail's STALE branch (median of the last 30 paid sales, kept within 90 days
-- of the newest one, never fewer than 3). One new snapshot per edition; nothing is updated or deleted, and the
-- insert triggers (the Aptos ask cap, the silent-market rule) apply as they do to every writer.
-- REVERT: DELETE FROM public.fmv_snapshots WHERE algo_version LIKE 'cold-tail-1.0-ufc-transfers%'; then
-- SELECT public.refresh_edition_fmv_current(true);
WITH ed AS (
  SELECT DISTINCT s.edition_id
    FROM public.sales s
   WHERE s.collection_id = '9b4824a8-736d-4a96-b450-8dcc0c46b023'
     AND s.source IS DISTINCT FROM 'aptos_indexer_v1'
     AND s.price_usd <= 0.05
     AND s.edition_id IS NOT NULL
), cur AS (
  SELECT e.edition_id, l.fmv_usd
    FROM ed e
    CROSS JOIN LATERAL (
      SELECT f.fmv_usd, f.confidence FROM public.fmv_snapshots f
       WHERE f.edition_id = e.edition_id ORDER BY f.computed_at DESC LIMIT 1
    ) l
   WHERE l.confidence = 'STALE'
), est AS (
  SELECT c.edition_id, c.fmv_usd AS old_fmv, h.*
    FROM cur c
    CROSS JOIN LATERAL (
      SELECT round((percentile_cont(0.5) WITHIN GROUP (ORDER BY w.price_usd))::numeric, 2) AS med,
             round(min(w.price_usd), 2) AS mn, max(w.sold_at) AS last_sold, count(*) AS n
        FROM (
          SELECT q.price_usd, q.sold_at,
                 row_number() OVER (ORDER BY q.sold_at DESC) AS rn, max(q.sold_at) OVER () AS newest
            FROM (
              SELECT m.price_usd, m.sold_at FROM public.sales_market m
               WHERE m.edition_id = c.edition_id AND m.price_usd > 0
               ORDER BY m.sold_at DESC LIMIT 30
            ) q
        ) w
       WHERE w.rn <= 3 OR w.sold_at >= w.newest - INTERVAL '90 days'
    ) h
)
INSERT INTO public.fmv_snapshots (
  edition_id, collection_id, fmv_usd, floor_price_usd, asp_usd, asp_without_outliers,
  confidence, sales_count_7d, sales_count_30d, days_since_sale, algo_version, computed_at, collection)
SELECT e.edition_id, '9b4824a8-736d-4a96-b450-8dcc0c46b023',
       CASE WHEN e.n > 0 THEN e.med END, CASE WHEN e.n > 0 THEN e.mn END,
       CASE WHEN e.n > 0 THEN e.med END, CASE WHEN e.n > 0 THEN e.med END,
       (CASE WHEN e.n > 0 THEN 'STALE' ELSE 'NO_DATA' END)::fmv_confidence,
       0, 0, CASE WHEN e.n > 0 THEN extract(day FROM now() - e.last_sold)::int END,
       'cold-tail-1.0-ufc-transfers', now(), 'ufc_strike'
  FROM est e
 WHERE e.med IS DISTINCT FROM e.old_fmv OR e.n = 0;
