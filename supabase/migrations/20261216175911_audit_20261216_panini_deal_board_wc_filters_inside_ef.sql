-- 2026-12-16 · panini_deal_board (World Cup deals) resolves FMV for WORLD CUP editions only, not all 70k.
-- anon-exec: n/a (a view; security_invoker=on restated below, grants unchanged by CREATE OR REPLACE).
--
-- WHY: panini_deal_board was `SELECT … FROM panini_deal_board_all WHERE product_set_id = 2332`. The
-- all-view's `ef` CTE is MATERIALIZED, so the product filter cannot reach it: every WC read probed the
-- latest FMV snapshot of all 70,381 Panini editions and threw away 7,372 of 8,913 qualifying rows
-- afterwards. The hourly panini-boards warm (lib/insights/panini-more-boards.ts) reads the all-view and
-- then this one, so it paid the full view TWICE; the overnight pass of 12-16 filed it at the 30 s
-- service_role cap again (pgss: 1,612 calls, mean 10.2 s, max 29.9 s, ~271k buffers/call).
--
-- MEASURED 12-16 ~10 AM PT (EXPLAIN ANALYZE BUFFERS, same session, `count(*)` over the view):
--   before: 294,134 buffers (2,871 read), 2.23 s — ef probed 70,381 editions.
--   after:   34,338 buffers (126 read),   0.23 s — ef probes the 5,433 editions in product 2332.
-- EQUIVALENCE: the new body vs the old view, EXCEPT ALL both ways over all 20 columns: 245 = 245 rows,
-- 0 / 0 differences. It must be: the only use of product_set_id is the ef row's own, and every join
-- downstream of ef is per-ef-row (two LATERALs, and the dropped LEFT JOIN on panini_products is on its
-- primary key set_id, so it never multiplied rows and the WC view outputs none of its columns).
--
-- THE BODY IS panini_deal_board_all's (20261201030021) VERBATIM, with `e_1.product_set_id = 2332` added
-- inside ef and the product/sport columns and the panini_products join dropped. It is now a COPY, so it
-- can drift: __tests__/panini-deal-board-wc-follows-the-all-view.test.ts fails any later migration that
-- redefines panini_deal_board_all without restating this view in the same file.
--
-- Columns, order, names and types are unchanged (no dependents). CREATE OR REPLACE VIEW resets
-- reloptions, so security_invoker=on is restated.
--
-- REVERT:
--   CREATE OR REPLACE VIEW public.panini_deal_board WITH (security_invoker = on) AS
--   SELECT sku, edition_external_id, player_name, parallel, tier, serial_number, mint_cap, ask_usd,
--     best_offer_usd, last_sale_usd, edition_fmv_usd, fmv_usd, discount_pct, est_profit_usd, special_flag,
--     owner, ask_confirmed_at, recent_sales_median_usd, recent_sales_n, deal_basis
--   FROM panini_deal_board_all WHERE product_set_id = 2332;

DO $premise$
BEGIN
  IF md5(pg_get_viewdef('public.panini_deal_board'::regclass, true)) <> '0cacedc9cd54b1cf066bc16ee2364585' THEN
    RAISE EXCEPTION 'premise: panini_deal_board changed since read; re-read before replacing';
  END IF;
  IF md5(pg_get_viewdef('public.panini_deal_board_all'::regclass, true)) <> '11859a3ae887685ad6021891bc80bbac' THEN
    RAISE EXCEPTION 'premise: panini_deal_board_all changed since read; the copied body would be stale';
  END IF;
END
$premise$;

SET LOCAL lock_timeout = '3s';
CREATE OR REPLACE VIEW public.panini_deal_board WITH (security_invoker = on) AS
 WITH ef AS MATERIALIZED (
         SELECT e_1.id,
            e_1.external_id,
            e_1.product_set_id,
            e_1.player_name,
            e_1.set_name,
            e_1.tier,
            f.fmv_usd,
            f.confidence
           FROM (panini_editions e_1
             CROSS JOIN LATERAL ( SELECT fs.fmv_usd,
                    fs.confidence
                   FROM panini_fmv_snapshots fs
                  WHERE (fs.edition_id = e_1.id)
                  ORDER BY fs.computed_at DESC
                 LIMIT 1) f)
          WHERE ((e_1.product_set_id = 2332) AND (f.fmv_usd >= (25)::numeric) AND (f.confidence = ANY (ARRAY['HIGH'::fmv_confidence, 'MEDIUM'::fmv_confidence, 'LOW'::fmv_confidence])))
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
    round((e.fmv_usd * panini_serial_premium_mult(s.is_jersey_mint, s.is_perfect_mint, s.is_number_one))) AS fmv_usd,
    round((((1)::numeric - (s.price_usd / (e.fmv_usd * panini_serial_premium_mult(s.is_jersey_mint, s.is_perfect_mint, s.is_number_one)))) * (100)::numeric)) AS discount_pct,
    round(((e.fmv_usd * panini_serial_premium_mult(s.is_jersey_mint, s.is_perfect_mint, s.is_number_one)) - s.price_usd)) AS est_profit_usd,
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
            WHEN (r.med IS NOT NULL) THEN 'fmv_and_recent_sales'::text
            ELSE 'fmv_only_no_recent_sales'::text
        END AS deal_basis
   FROM ((ef e
     CROSS JOIN LATERAL ( SELECT cs0.sku,
            cs0.edition_external_id,
            cs0.serial_number,
            cs0.mint_cap,
            cs0.price_usd,
            cs0.best_offer_usd,
            cs0.last_sale_usd,
            cs0.is_jersey_mint,
            cs0.is_perfect_mint,
            cs0.is_number_one,
            cs0.owner,
            cs0.captured_at
           FROM panini_card_serials cs0
          WHERE ((cs0.edition_external_id = e.external_id) AND cs0.is_listed AND (cs0.price_usd > (0)::numeric) AND (cs0.captured_at > (now() - '7 days'::interval)) AND (cs0.price_usd < ((e.fmv_usd * panini_serial_premium_mult(cs0.is_jersey_mint, cs0.is_perfect_mint, cs0.is_number_one)) * 0.85)))
         OFFSET 0) s)
     LEFT JOIN LATERAL ( SELECT (percentile_cont((0.5)::double precision) WITHIN GROUP (ORDER BY ((z.p)::double precision)))::numeric AS med,
            (count(*))::integer AS n
           FROM ( SELECT cs.last_sale_usd AS p
                   FROM panini_card_serials cs
                  WHERE ((cs.edition_external_id = e.external_id) AND (cs.last_sale_usd > (0)::numeric) AND (cs.last_sale_at > (now() - '30 days'::interval)) AND (NOT COALESCE(cs.is_special, false)))
                  ORDER BY cs.last_sale_at DESC
                 LIMIT 3) z
         HAVING (count(*) > 0)) r ON (true))
  WHERE ((r.med IS NULL) OR (s.price_usd < ((r.med * panini_serial_premium_mult(s.is_jersey_mint, s.is_perfect_mint, s.is_number_one)) * 0.85)));

DO $post$
DECLARE v_a bigint; v_b bigint;
BEGIN
  SELECT count(*) INTO v_a FROM (
    SELECT * FROM public.panini_deal_board
    EXCEPT ALL
    SELECT sku, edition_external_id, player_name, parallel, tier, serial_number, mint_cap, ask_usd,
      best_offer_usd, last_sale_usd, edition_fmv_usd, fmv_usd, discount_pct, est_profit_usd, special_flag,
      owner, ask_confirmed_at, recent_sales_median_usd, recent_sales_n, deal_basis
      FROM public.panini_deal_board_all WHERE product_set_id = 2332) x;
  SELECT count(*) INTO v_b FROM (
    SELECT sku, edition_external_id, player_name, parallel, tier, serial_number, mint_cap, ask_usd,
      best_offer_usd, last_sale_usd, edition_fmv_usd, fmv_usd, discount_pct, est_profit_usd, special_flag,
      owner, ask_confirmed_at, recent_sales_median_usd, recent_sales_n, deal_basis
      FROM public.panini_deal_board_all WHERE product_set_id = 2332
    EXCEPT ALL
    SELECT * FROM public.panini_deal_board) y;
  IF v_a <> 0 OR v_b <> 0 THEN
    RAISE EXCEPTION 'post: WC view differs from the all-view filtered to 2332 (% / % rows)', v_a, v_b;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_class WHERE oid = 'public.panini_deal_board'::regclass
                  AND reloptions @> ARRAY['security_invoker=on']) THEN
    RAISE EXCEPTION 'post: security_invoker lost';
  END IF;
END
$post$;
