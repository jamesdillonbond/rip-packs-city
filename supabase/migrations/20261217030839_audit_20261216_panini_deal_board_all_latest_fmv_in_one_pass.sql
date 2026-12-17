-- 2026-12-16 · panini_deal_board_all resolves each edition's latest FMV in ONE pass over the snapshots,
-- not one index probe per edition.
-- anon-exec: n/a (views; security_invoker=on restated on both, grants unchanged by CREATE OR REPLACE).
--
-- WHY: the overnight pass of 12-16 filed panini_deal_board_all back at the 30 s service_role cap on the
-- hourly panini-boards warm (Vercel: 7 groups/24 h; pgss: 1,631 calls, mean 10.2 s, max 29.9 s, ~272k
-- blocks/call). Its MATERIALIZED `ef` CTE ran a LATERAL `ORDER BY computed_at DESC LIMIT 1` per Panini
-- edition: 70,603 index probes with heap fetches into a 522k-row / 193 MB panini_fmv_snapshots.
--
-- THE CHANGE: ef now joins a single `DISTINCT ON (edition_id || '') … ORDER BY …, computed_at DESC` over
-- panini_fmv_snapshots. The `|| ''` makes the planner choose seq scan + sort (14.2k buffers, 2.35 s)
-- instead of streaming the edition_id index with a heap fetch per row (666k buffers, 59 s, measured).
-- EQUIVALENCE: DISTINCT ON keeps the same row as LIMIT 1 unless two snapshots tie on the latest
-- computed_at for one edition; ties measured 12-16: 0 of 70,603 editions. Both forms of ef return
-- 8,941 rows. The rest of the body is unchanged; the column list was compared and is identical
-- (dependent mv_panini_public_deals unaffected).
--
-- MEASURED 12-16 (EXPLAIN ANALYZE BUFFERS, same session, `count(*)` over the view):
--   before:        337k buffers (329,188 hit + 8,139 read), 30.0 s, 1,961 rows
--   after (cold):  100.4k buffers, 23.6 s, 1,961 rows
--   after (warm):  100.5k buffers, 12.1 s, 1,960 rows (one listing moved between the runs)
--
-- The World Cup view panini_deal_board (20261216175911) is a COPY of this body with
-- `e_1.product_set_id = 2332` inside ef. It stays on the per-edition LATERAL (5,433 probes, 34k buffers:
-- the one-pass sort would cost it more), and is restated VERBATIM below, as
-- __tests__/panini-deal-board-wc-follows-the-all-view.test.ts requires. Its viewdef md5 is asserted
-- unchanged after the restatement.
--
-- REVERT: re-run the CREATE OR REPLACE VIEW public.panini_deal_board_all statement from
--   20261201030021_audit_20261130_panini_deal_board_all_per_edition_serial_probe.sql (premise block
--   omitted; live md5 after this migration is 09ff0dc0f86476b70029073e103142ff, before 11859a3a…).

DO $premise$
BEGIN
  IF md5(pg_get_viewdef('public.panini_deal_board_all'::regclass, true)) <> '11859a3ae887685ad6021891bc80bbac' THEN
    RAISE EXCEPTION 'premise: panini_deal_board_all changed since read; re-read before replacing';
  END IF;
  IF md5(pg_get_viewdef('public.panini_deal_board'::regclass, true)) <> '54db5187f5ac4873c5893741737aec3e' THEN
    RAISE EXCEPTION 'premise: panini_deal_board changed since read; the restated copy would be stale';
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
             JOIN ( SELECT DISTINCT ON ((fs.edition_id || ''::text)) fs.edition_id,
                    fs.fmv_usd,
                    fs.confidence
                   FROM panini_fmv_snapshots fs
                  ORDER BY (fs.edition_id || ''::text), fs.computed_at DESC) f ON f.edition_id = e_1.id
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
          WHERE cs0.edition_external_id = e.external_id AND cs0.is_listed AND cs0.price_usd > 0::numeric AND cs0.captured_at > (now() - '7 days'::interval) AND cs0.price_usd < (e.fmv_usd * panini_serial_premium_mult(cs0.is_jersey_mint, cs0.is_perfect_mint, cs0.is_number_one) * 0.85)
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
  WHERE r.med IS NULL OR s.price_usd < (r.med * panini_serial_premium_mult(s.is_jersey_mint, s.is_perfect_mint, s.is_number_one) * 0.85);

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
           FROM panini_editions e_1
             CROSS JOIN LATERAL ( SELECT fs.fmv_usd,
                    fs.confidence
                   FROM panini_fmv_snapshots fs
                  WHERE fs.edition_id = e_1.id
                  ORDER BY fs.computed_at DESC
                 LIMIT 1) f
          WHERE e_1.product_set_id = 2332 AND f.fmv_usd >= 25::numeric AND (f.confidence = ANY (ARRAY['HIGH'::fmv_confidence, 'MEDIUM'::fmv_confidence, 'LOW'::fmv_confidence]))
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
        END AS deal_basis
   FROM ef e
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
          WHERE cs0.edition_external_id = e.external_id AND cs0.is_listed AND cs0.price_usd > 0::numeric AND cs0.captured_at > (now() - '7 days'::interval) AND cs0.price_usd < (e.fmv_usd * panini_serial_premium_mult(cs0.is_jersey_mint, cs0.is_perfect_mint, cs0.is_number_one) * 0.85)
         OFFSET 0) s
     LEFT JOIN LATERAL ( SELECT percentile_cont(0.5::double precision) WITHIN GROUP (ORDER BY (z.p::double precision))::numeric AS med,
            count(*)::integer AS n
           FROM ( SELECT cs.last_sale_usd AS p
                   FROM panini_card_serials cs
                  WHERE cs.edition_external_id = e.external_id AND cs.last_sale_usd > 0::numeric AND cs.last_sale_at > (now() - '30 days'::interval) AND NOT COALESCE(cs.is_special, false)
                  ORDER BY cs.last_sale_at DESC
                 LIMIT 3) z
         HAVING count(*) > 0) r ON true
  WHERE r.med IS NULL OR s.price_usd < (r.med * panini_serial_premium_mult(s.is_jersey_mint, s.is_perfect_mint, s.is_number_one) * 0.85);

DO $post$
BEGIN
  IF md5(pg_get_viewdef('public.panini_deal_board'::regclass, true)) <> '54db5187f5ac4873c5893741737aec3e' THEN
    RAISE EXCEPTION 'post: panini_deal_board body changed by its restatement';
  END IF;
  IF md5(pg_get_viewdef('public.panini_deal_board_all'::regclass, true)) <> '09ff0dc0f86476b70029073e103142ff' THEN
    RAISE EXCEPTION 'post: panini_deal_board_all is not the checked body';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_class WHERE oid = 'public.panini_deal_board_all'::regclass AND 'security_invoker=on' = ANY (reloptions))
     OR NOT EXISTS (SELECT 1 FROM pg_class WHERE oid = 'public.panini_deal_board'::regclass AND 'security_invoker=on' = ANY (reloptions)) THEN
    RAISE EXCEPTION 'post: security_invoker lost';
  END IF;
END
$post$;
