-- audit_20261224_pinnacle_copies_left_and_wallet_burns
--
-- 1. pinnacle_scarcity_supply: the scarcity board plus how many copies of each pin are left. Disney Pinnacle's own count
--    (atlas_edition_supply, read daily) has 53,714 pins burned, 23,500 of them before RPC began reading burns on 12-10,
--    and no RPC page said so: an Ink and Paint pin "minted 333" has about 95 copies left. Its studio column feeds the
--    board's filter, which matched the franchise text instead: "Pixar" found 86 of 832 pins, "Walt Disney" 12, "Marvel" 0.
--    A separate view, not new columns on pinnacle_scarcity_board: anon can select that one and cannot read the supply table.
-- 2. get_pinnacle_spares: `burned`, what this wallet has burned, what it is worth today and what the wallet paid for it.
-- Tests: supabase/tests/pinnacle_scarcity_supply.sql, supabase/tests/pinnacle_burned_pins_are_not_held.sql
--
-- anon-exec: unchanged (get_pinnacle_spares) — CREATE OR REPLACE of an existing fn; ACL preserved, verified anon=false.
--
-- REVERT: drop view public.pinnacle_scarcity_supply; re-run get_pinnacle_spares from 20261225020150.

SET LOCAL lock_timeout = '3s';

CREATE OR REPLACE VIEW public.pinnacle_scarcity_supply WITH (security_invoker = on) AS
SELECT b.*, x.studio, x.burned_count, x.copies_left,
       CASE WHEN b.mint_count > 0 AND x.burned_count IS NOT NULL THEN round(100.0 * least(x.burned_count, b.mint_count) / b.mint_count, 1) END AS pct_burned
  FROM public.pinnacle_scarcity_board b
  LEFT JOIN public.atlas_edition_supply s ON s.product = 'disney' AND s.edition_id = b.edition_id
  LEFT JOIN LATERAL (
    SELECT count(*) FILTER (WHERE e.burned_at <= s.fetched_at) AS before_read, count(*) FILTER (WHERE e.burned_at > s.fetched_at) AS after_read
      FROM public.pinnacle_burn_events e WHERE e.edition_id = b.edition_id) c ON true
  CROSS JOIN LATERAL (
    -- Disney Pinnacle's own all-time count (read daily) plus what the chain shows since that read. No issuer row = unknown.
    SELECT btrim(split_part(b.set_name, '•', 1)) AS studio,
           CASE WHEN s.edition_id IS NOT NULL THEN greatest(s.burned, c.before_read) + c.after_read END AS burned_count,
           CASE WHEN s.edition_id IS NOT NULL THEN greatest(b.mint_count - (greatest(s.burned, c.before_read) + c.after_read), 0) END AS copies_left) x;

REVOKE ALL ON public.pinnacle_scarcity_supply FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.pinnacle_scarcity_supply TO service_role;

CREATE OR REPLACE FUNCTION public.get_pinnacle_spares(p_wallet text, p_limit integer DEFAULT 40)
RETURNS jsonb
LANGUAGE sql
STABLE
SET search_path TO 'public', 'pg_temp'
AS $fn$
  WITH mine AS (
    SELECT w.moment_id, w.render_id FROM wallet_moments_cache w
     WHERE w.wallet_address = lower(btrim(p_wallet)) AND w.collection_id = '7dd9dd11-e8b6-45c4-ac99-71331f959714'::uuid
  ), alive AS (
    SELECT m.* FROM mine m WHERE NOT EXISTS (SELECT 1 FROM pinnacle_burn_events b WHERE b.nft_id = m.moment_id)
  ), held AS (
    SELECT render_id, count(*)::int AS copies FROM alive WHERE render_id IS NOT NULL GROUP BY render_id
  ), pins AS (
    -- The edition types Disney Pinnacle's Forge rules leave open, as in get_pinnacle_burn_market.
    SELECT h.render_id, h.copies, h.copies - 1 AS spares, c.character_name, btrim(c.set_name) AS set_name, c.variant, c.edition_type,
           CASE WHEN c.fmv_usd > 0 THEN c.fmv_usd END AS fmv_usd, CASE WHEN c.floor_ask > 0 THEN c.floor_ask END AS ask_usd
      FROM held h JOIN pinnacle_catalog c USING (render_id)
     WHERE c.edition_type NOT IN ('Starter Edition', 'Legendary Edition', 'Genesis Edition')
  ), sp AS (
    SELECT *, COALESCE(ask_usd, fmv_usd) AS price FROM pins WHERE spares > 0
  ), burns AS (
    -- What this wallet has burned. `paid` is its own last purchase of that pin before the burn; NULL when the pin came
    -- from a pack or a trade.
    SELECT b.edition_id, b.burned_at, CASE WHEN c.fmv_usd > 0 THEN c.fmv_usd END AS fmv_usd,
           CASE WHEN s.buyer_address = b.burned_by THEN s.sale_price_usd END AS paid
      FROM pinnacle_burn_events b
      LEFT JOIN pinnacle_catalog c ON c.edition_id = b.edition_id
      LEFT JOIN LATERAL (
        SELECT ps.buyer_address, ps.sale_price_usd FROM pinnacle_sales ps
         WHERE ps.nft_id = b.nft_id AND ps.sale_price_usd > 0 AND ps.sold_at <= b.burned_at
         ORDER BY ps.sold_at DESC LIMIT 1) s ON true
     WHERE b.burned_by = lower(btrim(p_wallet))
  ), n AS (SELECT LEAST(GREATEST(COALESCE(p_limit, 40), 1), 100) AS k)
  SELECT jsonb_build_object(
    'wallet', lower(btrim(p_wallet)),
    'wallet_indexed', EXISTS (SELECT 1 FROM mine),
    'pins_held', (SELECT count(*) FROM alive),
    'pins_unnamed', (SELECT count(*) FROM alive WHERE render_id IS NULL),
    'pins_allowed', COALESCE((SELECT sum(copies) FROM pins), 0),
    'spares', COALESCE((SELECT sum(spares) FROM sp), 0),
    'spare_designs', (SELECT count(*) FROM sp),
    'spares_fmv_usd', round(COALESCE((SELECT sum(spares * fmv_usd) FROM sp), 0), 2),
    'spares_unpriced', COALESCE((SELECT sum(spares) FROM sp WHERE fmv_usd IS NULL), 0),
    'spares_at_2_or_less', COALESCE((SELECT sum(spares) FROM sp WHERE price <= 2), 0),
    'burned', (SELECT jsonb_build_object('pins', count(*), 'designs', count(DISTINCT edition_id), 'first_at', min(burned_at), 'last_at', max(burned_at),
        'fmv_usd', round(COALESCE(sum(fmv_usd), 0), 2), 'unpriced', count(*) FILTER (WHERE fmv_usd IS NULL),
        'bought', count(paid), 'spent_usd', round(COALESCE(sum(paid), 0), 2)) FROM burns),
    'cheapest', COALESCE((SELECT jsonb_agg(to_jsonb(x) - 'price' ORDER BY x.price NULLS LAST, x.spares DESC, x.render_id)
        FROM (SELECT * FROM sp ORDER BY price NULLS LAST, spares DESC, render_id LIMIT (SELECT k FROM n)) x), '[]'::jsonb),
    'most_valuable', COALESCE((SELECT jsonb_agg(to_jsonb(x) - 'price' ORDER BY x.fmv_usd DESC, x.spares DESC, x.render_id)
        FROM (SELECT * FROM sp WHERE fmv_usd IS NOT NULL ORDER BY fmv_usd DESC, spares DESC, render_id LIMIT (SELECT k FROM n)) x), '[]'::jsonb)
  )
$fn$;
