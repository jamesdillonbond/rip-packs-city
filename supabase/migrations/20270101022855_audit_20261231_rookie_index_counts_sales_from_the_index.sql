-- audit_20261231_rookie_index_counts_sales_from_the_index
--
-- WHY. The four Rookie Index reads (2025 and 2026: index and header) took about 8 s each, 12.7 s at worst, on
-- each of ~4 refreshes an hour (edge logs, 12:35 to 6:20 PM PT 12-31). The 30-day sales half opened every sale's
-- row only to count its id: idx_sales_<year>_edition_sold_cover already holds edition, time and price.
--
-- WHAT. count(s_1.id) becomes count(s_1.price_usd). Same number by construction: the join keeps only
-- price_usd > 0, so a matched row's price is never NULL, and an unmatched edition is NULL on both columns.
-- The read becomes an index-only scan. 2026 class, warm both ways: 6,917 blocks -> 2,517 in that half.
--
-- Nothing else changes: column list and order, security_invoker (restated, a REPLACE without it resets it),
-- grants (a REPLACE keeps them).
--
-- REVERT: re-create both views from 20260906213503 (2025) and 20261023052044 (2026).

SET LOCAL lock_timeout = '3s';

CREATE OR REPLACE VIEW public.topshot_2025_rookie_index WITH (security_invoker = on) AS
 WITH cohort AS (
         SELECT topshot_2025_rookie_players.player_name
           FROM topshot_2025_rookie_players
        ), player_editions AS (
         SELECT e.id,
            e.external_id,
            e.player_name,
            e.tier
           FROM editions e
             JOIN cohort c_1 ON c_1.player_name = e.player_name
          WHERE e.collection_id = '95f28a17-224a-4025-96ad-adf8a4c63bfd'::uuid
        ), sales_30d AS (
         SELECT pe.player_name,
            count(s_1.price_usd) AS sales_30d,
            sum(s_1.price_usd) AS gmv_30d,
            avg(s_1.price_usd) AS avg_price_30d,
            max(s_1.price_usd) AS max_sale_30d
           FROM player_editions pe
             LEFT JOIN sales s_1 ON s_1.edition_id = pe.id AND s_1.sold_at >= (now() - '30 days'::interval) AND s_1.price_usd > 0::numeric
          GROUP BY pe.player_name
        ), badge_agg AS (
         SELECT pe.player_name,
            sum(COALESCE(be.locked, 0))::integer AS total_locked,
            sum(COALESCE(be.burned, 0))::integer AS total_burned,
            sum(COALESCE(be.circulation_count, 0))::integer AS total_circ,
            avg(be.lock_rate_pct) AS avg_lock_rate_pct
           FROM player_editions pe
             LEFT JOIN badge_editions be ON be.external_id = pe.external_id::text AND be.collection_id = '95f28a17-224a-4025-96ad-adf8a4c63bfd'::uuid
          GROUP BY pe.player_name
        ), mint_one AS (
         SELECT pe.player_name,
            count(DISTINCT pe.id) FILTER (WHERE ss.id IS NOT NULL) AS mint_one_eds_with_history,
            max(ss.price_usd) AS max_mint_one_sale
           FROM player_editions pe
             LEFT JOIN sales ss ON ss.collection = 'nba_top_shot'::text AND ss.edition_id = pe.id AND ss.serial_number = 1 AND ss.price_usd > 0::numeric
          GROUP BY pe.player_name
        ), ed_counts AS (
         SELECT player_editions.player_name,
            count(*)::integer AS edition_count
           FROM player_editions
          GROUP BY player_editions.player_name
        )
 SELECT c.player_name,
    ec.edition_count,
    COALESCE(s.sales_30d, 0::bigint)::integer AS sales_30d,
    round(COALESCE(s.gmv_30d, 0::numeric), 2) AS gmv_30d,
    round(COALESCE(s.avg_price_30d, 0::numeric), 2) AS avg_price_30d,
    round(COALESCE(s.max_sale_30d, 0::numeric), 2) AS max_sale_30d,
    ba.total_locked,
    ba.total_burned,
    ba.total_circ,
    round(100.0 * (COALESCE(ba.total_locked, 0) + COALESCE(ba.total_burned, 0))::numeric / NULLIF(ba.total_circ, 0)::numeric, 1) AS cohort_squeeze_pct,
    round(ba.avg_lock_rate_pct, 1) AS avg_lock_rate_pct,
    COALESCE(mo.mint_one_eds_with_history, 0::bigint) AS mint_one_eds_with_history,
    round(mo.max_mint_one_sale, 2) AS max_mint_one_sale_usd
   FROM cohort c
     LEFT JOIN ed_counts ec ON ec.player_name = c.player_name
     LEFT JOIN sales_30d s ON s.player_name = c.player_name
     LEFT JOIN badge_agg ba ON ba.player_name = c.player_name
     LEFT JOIN mint_one mo ON mo.player_name = c.player_name;

CREATE OR REPLACE VIEW public.topshot_2026_rookie_index WITH (security_invoker = on) AS
 WITH cohort AS (
         SELECT topshot_2026_rookie_players.player_name
           FROM topshot_2026_rookie_players
        ), player_editions AS (
         SELECT e.id,
            e.external_id,
            e.player_name,
            e.tier
           FROM editions e
             JOIN cohort c_1 ON c_1.player_name = e.player_name
          WHERE e.collection_id = '95f28a17-224a-4025-96ad-adf8a4c63bfd'::uuid
        ), sales_30d AS (
         SELECT pe.player_name,
            count(s_1.price_usd) AS sales_30d,
            sum(s_1.price_usd) AS gmv_30d,
            avg(s_1.price_usd) AS avg_price_30d,
            max(s_1.price_usd) AS max_sale_30d
           FROM player_editions pe
             LEFT JOIN sales s_1 ON s_1.edition_id = pe.id AND s_1.sold_at >= (now() - '30 days'::interval) AND s_1.price_usd > 0::numeric
          GROUP BY pe.player_name
        ), badge_agg AS (
         SELECT pe.player_name,
            sum(COALESCE(be.locked, 0))::integer AS total_locked,
            sum(COALESCE(be.burned, 0))::integer AS total_burned,
            sum(COALESCE(be.circulation_count, 0))::integer AS total_circ,
            avg(be.lock_rate_pct) AS avg_lock_rate_pct
           FROM player_editions pe
             LEFT JOIN badge_editions be ON be.external_id = pe.external_id::text AND be.collection_id = '95f28a17-224a-4025-96ad-adf8a4c63bfd'::uuid
          GROUP BY pe.player_name
        ), mint_one AS (
         SELECT pe.player_name,
            count(DISTINCT pe.id) FILTER (WHERE ss.id IS NOT NULL) AS mint_one_eds_with_history,
            max(ss.price_usd) AS max_mint_one_sale
           FROM player_editions pe
             LEFT JOIN sales ss ON ss.collection = 'nba_top_shot'::text AND ss.edition_id = pe.id AND ss.serial_number = 1 AND ss.price_usd > 0::numeric
          GROUP BY pe.player_name
        ), ed_counts AS (
         SELECT player_editions.player_name,
            count(*)::integer AS edition_count
           FROM player_editions
          GROUP BY player_editions.player_name
        )
 SELECT c.player_name,
    ec.edition_count,
    COALESCE(s.sales_30d, 0::bigint)::integer AS sales_30d,
    round(COALESCE(s.gmv_30d, 0::numeric), 2) AS gmv_30d,
    round(COALESCE(s.avg_price_30d, 0::numeric), 2) AS avg_price_30d,
    round(COALESCE(s.max_sale_30d, 0::numeric), 2) AS max_sale_30d,
    ba.total_locked,
    ba.total_burned,
    ba.total_circ,
    round(100.0 * (COALESCE(ba.total_locked, 0) + COALESCE(ba.total_burned, 0))::numeric / NULLIF(ba.total_circ, 0)::numeric, 1) AS cohort_squeeze_pct,
    round(ba.avg_lock_rate_pct, 1) AS avg_lock_rate_pct,
    COALESCE(mo.mint_one_eds_with_history, 0::bigint) AS mint_one_eds_with_history,
    round(mo.max_mint_one_sale, 2) AS max_mint_one_sale_usd
   FROM cohort c
     LEFT JOIN ed_counts ec ON ec.player_name = c.player_name
     LEFT JOIN sales_30d s ON s.player_name = c.player_name
     LEFT JOIN badge_agg ba ON ba.player_name = c.player_name
     LEFT JOIN mint_one mo ON mo.player_name = c.player_name;

ALTER VIEW public.topshot_2025_rookie_index SET (security_invoker = on);
ALTER VIEW public.topshot_2026_rookie_index SET (security_invoker = on);
