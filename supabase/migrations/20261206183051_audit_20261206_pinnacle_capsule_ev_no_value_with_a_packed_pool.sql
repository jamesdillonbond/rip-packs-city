-- audit_20261206: get_pinnacle_capsule_ev — no capsule VALUE for a release that also sells pins from a PackNFT pool
-- (2026-12-06, same session as 20261206182532, found while seeding the first read and before any surface shipped).
--
-- Three releases on the issuer's page carry BOTH an odds table and PackNFT distributions: Walt Disney Mugs Vol.1
-- (dist 8922, the hidden Friends-Giving LE chasers), Mickey & Friends: We're Going to Super Bowl LXI (8910) and
-- Summer Sunset - Standard Pack (8871-8873). Their odds tables list only the open-edition pins — Mugs Vol.1's
-- weights sum to exactly what a capsule with no chasers sums to (1,975,998) — so the chance of a pin from the
-- packed pool is not in the table, and an "average capsule" built from it would leave the chasers out and read low.
-- For such a release ev_usd and pct_worth_price are now NULL and `packed_pool_dist_ids` names the pools; each pin's
-- chance and the per-finish rows are still returned (they are the issuer's figures for the capsule's own pins).
--
-- anon-exec: unchanged (get_pinnacle_capsule_ev) — CREATE OR REPLACE of an existing fn, same signature; ACL preserved, verified has_function_privilege anon=false, authenticated=false.
--
-- REVERT: re-apply the get_pinnacle_capsule_ev body from 20261206182532.

CREATE OR REPLACE FUNCTION public.get_pinnacle_capsule_ev(p_set_name text DEFAULT NULL)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
  WITH o AS (
    SELECT r.release_id, r.title, r.set_key, r.price_usd, r.purchase_start, r.purchase_end, r.is_purchasable,
           r.total_purchase_count, r.last_seen_at,
           co.edition_id, co.sort_order,
           co.odds_weight::numeric / sum(co.odds_weight) OVER (PARTITION BY r.release_id) AS p,
           c.render_id, c.character_name, c.variant, c.set_name, c.fmv_usd,
           -- the checklist rule: a live ask within 3x FMV, else FMV; no FMV → unpriced
           CASE WHEN c.fmv_usd IS NULL THEN NULL
                WHEN c.floor_ask IS NOT NULL AND c.floor_ask <= 3 * c.fmv_usd THEN c.floor_ask
                ELSE c.fmv_usd END AS buy_usd,
           (c.fmv_usd IS NOT NULL AND c.floor_ask IS NOT NULL AND c.floor_ask <= 3 * c.fmv_usd) AS buy_at_ask
    FROM pinnacle_releases r
    JOIN pinnacle_release_capsule_odds co ON co.release_id = r.release_id
    LEFT JOIN pinnacle_catalog c ON c.edition_id = co.edition_id
  ),
  wanted AS (
    SELECT DISTINCT release_id FROM o WHERE p_set_name IS NULL OR set_name = p_set_name
  ),
  rel AS (
    SELECT o.release_id,
           count(*) AS n_pins,
           count(o.render_id) AS n_matched,
           count(o.fmv_usd) AS n_priced,
           COALESCE(sum(o.p) FILTER (WHERE o.fmv_usd IS NOT NULL), 0) AS priced_p,
           sum(o.p * o.fmv_usd) AS ev_raw,
           COALESCE(sum(o.p) FILTER (WHERE o.fmv_usd >= o.price_usd), 0) AS ge_p
    FROM o JOIN wanted w USING (release_id)
    GROUP BY o.release_id
  ),
  fin AS (
    SELECT o.release_id, COALESCE(o.variant, 'Unknown') AS variant,
           count(*) AS n_pins,
           sum(o.p) AS p,
           avg(o.fmv_usd) AS avg_fmv,
           sum(o.buy_usd) AS cost_usd,
           count(*) FILTER (WHERE o.buy_at_ask) AS n_at_ask,
           count(*) FILTER (WHERE o.buy_usd IS NOT NULL AND NOT o.buy_at_ask) AS n_at_fmv,
           count(*) FILTER (WHERE o.buy_usd IS NULL) AS n_unpriced
    FROM o JOIN wanted w USING (release_id)
    GROUP BY o.release_id, COALESCE(o.variant, 'Unknown')
  )
  SELECT COALESCE(jsonb_agg(x.obj ORDER BY x.purchase_start DESC NULLS LAST, x.title), '[]'::jsonb)
  FROM (
    SELECT r.purchase_start, r.title,
      jsonb_build_object(
        'release_id', r.release_id,
        'title', r.title,
        'set_key', r.set_key,
        'price_usd', r.price_usd,
        'purchase_start', r.purchase_start,
        'purchase_end', r.purchase_end,
        'is_purchasable', r.is_purchasable,
        'total_purchase_count', r.total_purchase_count,
        'odds_seen_at', r.last_seen_at,
        'n_pins', rel.n_pins,
        'n_matched', rel.n_matched,
        'n_priced', rel.n_priced,
        'priced_chance_pct', round(rel.priced_p * 100, 2),
        'packed_pool_dist_ids', to_jsonb(r.dist_ids),
        'ev_usd', CASE WHEN rel.priced_p >= 0.98 AND cardinality(r.dist_ids) = 0 THEN round(rel.ev_raw / rel.priced_p, 2) END,
        'pct_worth_price', CASE WHEN rel.priced_p >= 0.98 AND cardinality(r.dist_ids) = 0 THEN round(rel.ge_p / rel.priced_p * 100, 1) END,
        'finishes', (
          SELECT jsonb_agg(jsonb_build_object(
                   'variant', f.variant,
                   'n_pins', f.n_pins,
                   'chance_pct', round(f.p * 100, 2),
                   'avg_fmv_usd', round(f.avg_fmv, 2),
                   'cost_usd', round(f.cost_usd, 2),
                   'n_at_ask', f.n_at_ask,
                   'n_at_fmv', f.n_at_fmv,
                   'n_unpriced', f.n_unpriced) ORDER BY f.p DESC, f.variant)
          FROM fin f WHERE f.release_id = r.release_id),
        'pins', (
          SELECT jsonb_agg(jsonb_build_object(
                   'edition_id', o.edition_id,
                   'render_id', o.render_id,
                   'name', o.character_name,
                   'variant', o.variant,
                   'chance_pct', round(o.p * 100, 3),
                   'fmv_usd', o.fmv_usd) ORDER BY o.sort_order NULLS LAST, o.edition_id)
          FROM o WHERE o.release_id = r.release_id)
      ) AS obj
    FROM pinnacle_releases r
    JOIN rel ON rel.release_id = r.release_id
  ) x;
$function$;
