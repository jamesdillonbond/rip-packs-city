-- 2026-11-30 · panini_deal_board_all: probe the listed serials PER QUALIFYING EDITION instead of scanning every
-- listed serial and hash-joining.
-- anon-exec: n/a (a view; security_invoker=on restated below, grants unchanged by CREATE OR REPLACE).
--
-- MEASURED 11-30 ~7 PM PT: the hourly panini-boards warm (lib/insights/panini-more-boards.ts) hit the 30 s
-- service_role statement_timeout on this view 12x in 3 h (Vercel group "[panini-more-boards]
-- panini_deal_board_all: canceling statement due to statement timeout"), plus 6x on panini_deal_board
-- (= this view filtered to set 2332). pg_stat_statements: 1,226 calls, mean 9.5 s, 258k buffers/call. A cold
-- EXPLAIN of the board's own query (ORDER BY deal_basis, est_profit_usd DESC, sku LIMIT 600): 23.0 s,
-- 377k buffers, 49k disk reads -- of which the Index Only Scan over EVERY listed serial
-- (idx_panini_serials_listed_edition_cover, 392,391 rows, hash-joined to 7,911 qualifying editions) was
-- 17.6 s / 120k buffers / 36.6k reads.
--
-- THE CHANGE: only the serials join. "FROM panini_card_serials s JOIN ef e ON ..." becomes
-- "FROM ef e CROSS JOIN LATERAL (... WHERE cs0.edition_external_id = e.external_id ...)", the same
-- predicates moved inside, so each of the 7,911 editions probes the partial cover index for its own listed
-- serials: that leg measured 42k buffers / 2.6k reads (1.1 s cold).
-- ⚠ OFFSET 0 IS LOAD-BEARING: without it the planner FLATTENS the LATERAL back into a plain join and, on
-- the full row set, picks the original Hash Join over every listed serial (observed 11-30: the same view body
-- planned as a nested loop under the board's LIMIT and as the full-index hash join without it). OFFSET 0
-- keeps the subquery un-flattened, so the parameterized per-edition index probe is the only plan. The ef CTE (latest FMV per edition,
-- ORDER BY computed_at DESC LIMIT 1) is kept VERBATIM so tie behaviour cannot change; a GROUP BY rewrite of
-- it was 7.3k buffers but sorted 31 MB to disk and picks ties differently -- not taken.
--
-- Columns, order and names are identical (dependents: panini_deal_board, mv_panini_public_deals).
-- CREATE OR REPLACE VIEW resets reloptions, so security_invoker=on is restated.
--
-- REVERT: re-apply the previous definition (pg_get_viewdef md5 c777bba71a62a00cf16991cdb0c2c2c3, from the
-- migration that last defined public.panini_deal_board_all).

DO $premise$
BEGIN
  IF md5(pg_get_viewdef('public.panini_deal_board_all'::regclass, true)) <> 'c777bba71a62a00cf16991cdb0c2c2c3' THEN
    RAISE EXCEPTION 'premise: panini_deal_board_all changed since read; re-read before replacing';
  END IF;
END
$premise$;

SET LOCAL lock_timeout = '3s';
CREATE OR REPLACE VIEW public.panini_deal_board_all WITH (security_invoker = on) AS
 WITH ef AS MATERIALIZED (
         SELECT e_1.id,
            e_1.external_id,
            e_1.product_set_id,
            e_1.player_name,
            e_1.set_name,
            e_1.tier,
            f.fmv_usd,
            f.confidence
           FROM panini_editions e_1
             CROSS JOIN LATERAL ( SELECT fs.fmv_usd,
                    fs.confidence
                   FROM panini_fmv_snapshots fs
                  WHERE fs.edition_id = e_1.id
                  ORDER BY fs.computed_at DESC
                 LIMIT 1) f
          WHERE f.fmv_usd >= 25::numeric AND (f.confidence = ANY (ARRAY['HIGH'::fmv_confidence, 'MEDIUM'::fmv_confidence, 'LOW'::fmv_confidence]))
        )
 SELECT s.sku,
    s.edition_external_id,
    e.player_name,
    e.set_name AS parallel,
    e.tier,
    s.serial_number,
    s.mint_cap,
    s.price_usd AS ask_usd,
    s.best_offer_usd,
    s.last_sale_usd,
    e.fmv_usd AS edition_fmv_usd,
    round(e.fmv_usd * panini_serial_premium_mult(s.is_jersey_mint, s.is_perfect_mint, s.is_number_one)) AS fmv_usd,
    round((1::numeric - s.price_usd / (e.fmv_usd * panini_serial_premium_mult(s.is_jersey_mint, s.is_perfect_mint, s.is_number_one))) * 100::numeric) AS discount_pct,
    round(e.fmv_usd * panini_serial_premium_mult(s.is_jersey_mint, s.is_perfect_mint, s.is_number_one) - s.price_usd) AS est_profit_usd,
        CASE
            WHEN s.is_number_one THEN 'number 1'::text
            WHEN s.is_perfect_mint THEN 'perfect mint'::text
            WHEN s.is_jersey_mint THEN 'jersey mint'::text
            ELSE NULL::text
        END AS special_flag,
    s.owner,
    s.captured_at AS ask_confirmed_at,
    r.med AS recent_sales_median_usd,
    COALESCE(r.n, 0) AS recent_sales_n,
        CASE
            WHEN r.med IS NOT NULL THEN 'fmv_and_recent_sales'::text
            ELSE 'fmv_only_no_recent_sales'::text
        END AS deal_basis,
    e.product_set_id,
    p.name AS product_name,
    p.last_grid_sport AS sport
   FROM ef e
     CROSS JOIN LATERAL ( SELECT cs0.sku, cs0.edition_external_id, cs0.serial_number, cs0.mint_cap, cs0.price_usd,
            cs0.best_offer_usd, cs0.last_sale_usd, cs0.is_jersey_mint, cs0.is_perfect_mint, cs0.is_number_one,
            cs0.owner, cs0.captured_at
           FROM panini_card_serials cs0
          WHERE cs0.edition_external_id = e.external_id AND cs0.is_listed AND cs0.price_usd > 0::numeric
            AND cs0.captured_at > (now() - '7 days'::interval)
            AND cs0.price_usd < (e.fmv_usd * panini_serial_premium_mult(cs0.is_jersey_mint, cs0.is_perfect_mint, cs0.is_number_one) * 0.85)
         OFFSET 0) s
     LEFT JOIN panini_products p ON p.set_id = e.product_set_id
     LEFT JOIN LATERAL ( SELECT percentile_cont(0.5::double precision) WITHIN GROUP (ORDER BY (z.p::double precision))::numeric AS med,
            count(*)::integer AS n
           FROM ( SELECT cs.last_sale_usd AS p
                   FROM panini_card_serials cs
                  WHERE cs.edition_external_id = e.external_id AND cs.last_sale_usd > 0::numeric AND cs.last_sale_at > (now() - '30 days'::interval) AND NOT COALESCE(cs.is_special, false)
                  ORDER BY cs.last_sale_at DESC
                 LIMIT 3) z
         HAVING count(*) > 0) r ON true
  WHERE r.med IS NULL OR s.price_usd < (r.med * panini_serial_premium_mult(s.is_jersey_mint, s.is_perfect_mint, s.is_number_one) * 0.85::numeric);
