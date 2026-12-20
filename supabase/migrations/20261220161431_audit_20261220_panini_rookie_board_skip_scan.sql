-- audit_20261220: mv_panini_rookie_board finds its rookie editions by SKIP SCAN (2026-12-20, Claude Code cloud;
-- Trevor: "Keep going and working through anything unresolved").
--
-- Why: job 921 (refresh_panini_rookie_board, 4:21 AM PT daily) hit the 120 s statement timeout on 12-19 and 12-20
-- (12 s on 12-18; pg_stat_statements: mean 51.6 s, max 120.2 s, ~230k buffers a call, 52k from disk). The board's
-- `rk` CTE took DISTINCT edition_external_id over every rookie SERIAL: an index-only scan of 1.1M entries in
-- idx_panini_serials_rookie_edition whose heap visibility checks land on a 10 GB, heavily updated
-- panini_card_serials (62M non-HOT updates). Measured ~8:15 AM PT 12-20: that step alone > 45 s (cancelled at the
-- 45 s bound); the recursive skip scan below returns 19,277 editions in 2.98 s cold (84k buffers, 5,601 heap fetches).
--
-- Equivalence: the same set by construction. Both read idx_panini_serials_rookie_edition under the identical
-- predicate (nft_type LIKE '%rookie card%') with the same MVCC visibility; the skip scan returns each distinct
-- edition_external_id once, in index order, which is what DISTINCT returned. Every other CTE, column, index, grant
-- and the comment are copied from 20261124034204 unchanged.
--
-- The MV is dropped and re-created in this one transaction (a view's query cannot be altered in place); readers of
-- /insights/panini-squeeze's Rookie cards tab wait for the build (~seconds) and then read fresh rows. Its only
-- dependent object is refresh_panini_rookie_board(), which refers to it by name and is unchanged.
--
-- Revert: re-run the CREATE MATERIALIZED VIEW block, indexes, grants and comment from
--         20261124034204_audit_20261123_panini_rookie_board.sql after DROP MATERIALIZED VIEW public.mv_panini_rookie_board.

DROP MATERIALIZED VIEW public.mv_panini_rookie_board;

CREATE MATERIALIZED VIEW public.mv_panini_rookie_board AS
WITH RECURSIVE rk0(ext) AS (
  -- Skip scan over idx_panini_serials_rookie_edition: one index probe per distinct edition, not one row per serial.
  (SELECT s.edition_external_id
     FROM public.panini_card_serials s
    WHERE s.nft_type LIKE '%rookie card%'
    ORDER BY s.edition_external_id
    LIMIT 1)
  UNION ALL
  SELECT (SELECT s.edition_external_id
            FROM public.panini_card_serials s
           WHERE s.nft_type LIKE '%rookie card%'
             AND s.edition_external_id > rk0.ext
           ORDER BY s.edition_external_id
           LIMIT 1)
    FROM rk0
   WHERE rk0.ext IS NOT NULL
), rk AS (
  SELECT rk0.ext FROM rk0 WHERE rk0.ext IS NOT NULL
), ed AS (
  SELECT rk.ext, btrim(pe.player_name) AS player_name, pe.product_set_id, pe.set_name, pe.mint_cap,
         pr.last_grid_sport AS sport, e.thumbnail_url,
         CASE WHEN f.fmv_usd > 0 THEN f.fmv_usd END AS fmv_usd
    FROM rk
    JOIN public.panini_editions pe ON pe.external_id = rk.ext
    JOIN public.editions e ON e.collection_id = 'd1a0a7f5-609a-49f4-a1a7-4eaac55b020b'::uuid AND e.external_id = rk.ext
    LEFT JOIN public.panini_products pr ON pr.set_id = pe.product_set_id
    LEFT JOIN public.edition_fmv_current f ON f.edition_id = e.id
   WHERE nullif(btrim(pe.player_name), '') IS NOT NULL
), asks AS (
  SELECT s.edition_external_id AS ext, min(s.price_usd) AS ask
    FROM public.panini_card_serials s
    JOIN rk ON rk.ext = s.edition_external_id
   WHERE s.is_listed AND s.price_usd > 0 AND s.captured_at > now() - interval '7 days'
   GROUP BY 1
), sl AS (
  SELECT ps.edition_external_id AS ext, count(*)::int AS n, sum(ps.amount_usd) AS v, max(ps.sold_at) AS newest
    FROM public.panini_sales ps
    JOIN rk ON rk.ext = ps.edition_external_id
   WHERE ps.sold_at > now() - interval '30 days' AND ps.amount_usd > 0
   GROUP BY 1
), j AS (
  SELECT ed.*, a.ask, sl.n, sl.v, sl.newest FROM ed LEFT JOIN asks a ON a.ext = ed.ext LEFT JOIN sl ON sl.ext = ed.ext
), sp AS (
  SELECT DISTINCT ON (player_name) player_name, sport
    FROM (SELECT player_name, sport, count(*) AS c FROM ed WHERE sport IS NOT NULL GROUP BY 1, 2) z
   ORDER BY player_name, c DESC, sport
)
SELECT j.player_name,
       (array_agg(sp.sport))[1] AS sport,
       count(*)::int AS rc_editions,
       count(DISTINCT j.product_set_id)::int AS rc_products,
       count(j.fmv_usd)::int AS priced_editions,
       round(sum(j.fmv_usd), 2) AS fmv_total_usd,
       min(j.ask) AS cheapest_ask_usd,
       (array_agg(j.ext ORDER BY j.ask ASC NULLS LAST, j.ext) FILTER (WHERE j.ask IS NOT NULL))[1] AS cheapest_ask_external_id,
       COALESCE(sum(j.n), 0)::int AS sales_30d,
       COALESCE(round(sum(j.v), 2), 0) AS volume_30d_usd,
       max(j.newest) AS newest_sale_at,
       (array_agg(j.ext ORDER BY j.fmv_usd DESC NULLS LAST, j.ext))[1] AS top_external_id,
       (array_agg(j.set_name ORDER BY j.fmv_usd DESC NULLS LAST, j.ext))[1] AS top_set_name,
       (array_agg(j.fmv_usd ORDER BY j.fmv_usd DESC NULLS LAST, j.ext))[1] AS top_fmv_usd,
       (array_agg(j.thumbnail_url ORDER BY j.fmv_usd DESC NULLS LAST, j.ext))[1] AS top_thumbnail_url,
       now() AS computed_at
  FROM j
  LEFT JOIN sp ON sp.player_name = j.player_name
 GROUP BY j.player_name;

CREATE UNIQUE INDEX mv_panini_rookie_board_pk ON public.mv_panini_rookie_board (player_name);
CREATE INDEX mv_panini_rookie_board_volume ON public.mv_panini_rookie_board (volume_30d_usd DESC, player_name);

REVOKE ALL ON public.mv_panini_rookie_board FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.mv_panini_rookie_board TO service_role;

COMMENT ON MATERIALIZED VIEW public.mv_panini_rookie_board IS
  'Panini rookie cards per player (2026-11-23): editions flagged rookie card (panini_card_serials.nft_type), FMV total of the priced ones, cheapest 7-day confirmed ask, 30-day sales on record, top edition. Daily 12:21 UTC via refresh_panini_rookie_board().';
