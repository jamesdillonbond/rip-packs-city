-- audit_20261224: v_pinnacle_pack_ev_corrected weights a pack by its published odds where Disney Pinnacle gave them.
--
-- WHY. compute-pinnacle-pack-ev v4 (12-24, 1:03 PM PT) uses the official odds, but the pack page, the packs list, the
-- pack OG card and the analytics summary read this view, which still weighted by mint count: 9065 said $10.01 on a page
-- whose caption says "by the odds Disney Pinnacle published". By the odds it is $7.65.
-- WHAT. Same columns, types, method. A pool listed in pinnacle_pack_official_odds weights each pin by its group's packs,
-- split evenly over the group's pins (officialOddsWeights in the edge function). If the odds and the pool do not describe
-- each other (a pin not in the catalogue, a pin in no group, a group with no pin) the pack has no row: no EV, never the
-- mint-count one. Every other pool keeps its mint counts.
-- MEASURED before applying, all 129 rows: 125 identical; 9065 $10.01 -> $7.65, 9071 $7.33 -> $6.01, 9080 $7.33 -> $6.08,
-- 9085 $10.01 -> $7.76. The first two equal what the edge function stored.
-- REVERT: remove the pack's rows from pinnacle_pack_official_odds. A pool with no odds rows gets the old mint-count EV
-- exactly (125 of 125 identical above), here and in the edge function.

SET LOCAL lock_timeout = '3s';

CREATE OR REPLACE VIEW public.v_pinnacle_pack_ev_corrected WITH (security_invoker = on) AS
WITH raw AS (
  SELECT d.dist_id,
         (d.metadata ->> 'number_of_pack_slots')::integer AS slots,
         d.total_minted AS drop_size,
         COALESCE((d.metadata ->> 'retail_price_usd')::numeric, 0::numeric) AS pack_price,
         jsonb_array_length(COALESCE(d.metadata -> 'edition_ids', '[]'::jsonb)) AS pool_ids,
         GREATEST(COALESCE(c.total_minted, 1), 1) AS supply,
         c.edition_type, c.variant, c.fmv_usd,
         c.fmv_confidence::text AS conf,
         o.packs AS odds_packs
    FROM pack_distributions d
    CROSS JOIN LATERAL jsonb_array_elements_text(COALESCE(d.metadata -> 'edition_ids', '[]'::jsonb)) eid(edition_id)
    JOIN pinnacle_catalog c ON c.edition_id = eid.edition_id
    LEFT JOIN pinnacle_pack_official_odds o
      ON o.dist_id = d.dist_id AND o.edition_type = c.edition_type AND o.variant = c.variant
   WHERE d.collection_id = '7dd9dd11-e8b6-45c4-ac99-71331f959714'::uuid
), odds AS (
  SELECT dist_id, count(*) AS odds_groups FROM pinnacle_pack_official_odds GROUP BY dist_id
), fit AS (
  -- A pool "fits" its odds when every pin resolved, every pin is in a listed group, and every listed group has a pin.
  SELECT r.dist_id,
         count(*) = max(r.pool_ids) AND count(*) = count(r.odds_packs)
           AND count(DISTINCT (r.edition_type, r.variant)) = max(x.odds_groups) AS fits
    FROM raw r JOIN odds x ON x.dist_id = r.dist_id
   GROUP BY r.dist_id
), pool AS (
  SELECT r.dist_id, r.slots, r.drop_size, r.pack_price, r.supply, r.fmv_usd, r.conf,
         CASE WHEN f.dist_id IS NULL THEN r.supply::numeric
              ELSE r.odds_packs::numeric / count(*) OVER (PARTITION BY r.dist_id, r.edition_type, r.variant)
         END AS w
    FROM raw r LEFT JOIN fit f ON f.dist_id = r.dist_id
   WHERE f.dist_id IS NULL OR f.fits
), grp AS (
  SELECT pool.dist_id, pool.supply, pool.w,
         percentile_cont(0.5::double precision) WITHIN GROUP (ORDER BY (pool.fmv_usd::double precision)) FILTER (WHERE pool.fmv_usd IS NOT NULL) AS median_fmv,
         sum(pool.w) FILTER (WHERE pool.fmv_usd IS NOT NULL) AS grp_w
    FROM pool
   GROUP BY pool.dist_id, pool.supply, pool.w
), perdist AS (
  SELECT grp.dist_id,
         (sum(grp.grp_w::double precision * grp.median_fmv) / NULLIF(sum(grp.grp_w), 0::numeric)::double precision)::numeric AS per_slot_value
    FROM grp
   WHERE grp.median_fmv IS NOT NULL
   GROUP BY grp.dist_id
), agg AS (
  SELECT p.dist_id,
         max(p.slots) AS slots,
         max(p.drop_size) AS drop_size,
         max(p.pack_price) AS pack_price,
         count(*) AS pool_editions,
         count(*) FILTER (WHERE p.fmv_usd IS NOT NULL) AS priced_editions,
         sum(p.w * p.fmv_usd) FILTER (WHERE p.fmv_usd IS NOT NULL) AS tot_val,
         sum(p.w * p.fmv_usd) FILTER (WHERE p.fmv_usd IS NOT NULL AND p.conf = 'ASK_ONLY'::text) AS ask_val
    FROM pool p
   GROUP BY p.dist_id
)
SELECT a.dist_id,
       LEAST(COALESCE(a.slots, 1), 16) AS eff_slots,
       a.pack_price,
       a.drop_size,
       a.pool_editions,
       a.priced_editions,
       CASE WHEN a.pool_editions > 0 THEN round(100.0 * a.priced_editions::numeric / a.pool_editions::numeric, 1)
            ELSE NULL::numeric END AS fmv_coverage_pct,
       round(pd.per_slot_value, 2) AS circ_per_slot_value,
       round(LEAST(COALESCE(a.slots, 1), 16)::numeric * pd.per_slot_value, 2) AS corrected_gross_ev,
       round(LEAST(COALESCE(a.slots, 1), 16)::numeric * pd.per_slot_value - COALESCE(a.pack_price, 0::numeric), 2) AS corrected_net_ev,
       CASE WHEN a.pack_price > 0::numeric THEN round(LEAST(COALESCE(a.slots, 1), 16)::numeric * pd.per_slot_value / a.pack_price, 3)
            ELSE NULL::numeric END AS corrected_value_ratio,
       (LEAST(COALESCE(a.slots, 1), 16)::numeric * pd.per_slot_value) > COALESCE(a.pack_price, 0::numeric) AS is_positive_ev,
       'supply_group_median'::text AS ev_method,
       round(100.0 * COALESCE(a.ask_val, 0::numeric) / NULLIF(a.tot_val, 0::numeric), 1) AS ask_value_share_pct,
       COALESCE(round(100.0 * a.priced_editions::numeric / NULLIF(a.pool_editions, 0)::numeric, 1), 0::numeric) < 70::numeric
         OR round(100.0 * COALESCE(a.ask_val, 0::numeric) / NULLIF(a.tot_val, 0::numeric), 1) >= 50::numeric
         OR COALESCE(a.drop_size, 0) < 25 AS low_confidence_ev
  FROM agg a
  JOIN perdist pd ON pd.dist_id = a.dist_id
 WHERE a.priced_editions > 0;

COMMENT ON VIEW public.v_pinnacle_pack_ev_corrected IS
  'Per-pool Disney Pinnacle pack EV: supply-group medians weighted by mint count, or by the issuer''s published odds where pinnacle_pack_official_odds lists the pool (2026-12-24). A pool that does not match its odds has no row. Read by v_pinnacle_pack_drop_ev.';
