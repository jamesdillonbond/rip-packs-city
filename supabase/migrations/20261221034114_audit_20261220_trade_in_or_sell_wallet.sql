-- 2026-12-20 (PT) — /insights/trade-in-or-sell: per edition a wallet holds, what Top Shot's two trade-in
-- programs count it at beside what it sells for now.
--
-- One read, jsonb (PostgREST's 1,000-row clamp cannot truncate it silently). Per NBA Top Shot edition in the
-- wallet's indexed Moments (wallet_moments_cache):
--   asp        Top Shot's own average sale price (badge_editions.avg_sale_price) — what the Series 2026-27
--              Top Shot This trade-in counts ($10 of a player's ASP = one pack). Same source as v_insights_trade_in.
--   bid_value  RPC's reconstruction of Top Shot's trade-in AUCTION bid value (topshot_trade_in_bid_values) —
--              same source as v_insights_trade_in_bid. The route layers Top Shot's OFFICIAL value on top for
--              editions eligible in an auction open now (get_topshot_open_auction_values).
--   low_ask    the lowest live ask (badge_editions.low_ask) — the sale side; the route nets Top Shot's 5% seller
--              fee from it in TypeScript (lib/marketplace-fees.ts is the one home of that rate).
-- A missing figure is NULL, never 0. Rows need a low ask AND at least one trade-in figure; the rest are COUNTED
-- (editions_no_ask, editions_no_value), never listed as $0. Rows are ordered by the larger trade-in figure minus
-- the ask, largest first, capped at p_limit (≤ 2000); editions_compared is the uncapped count.
--
-- Read-only. Called by the route through the service-role client only.
-- anon-exec: revoked (get_topshot_trade_in_or_sell) — REVOKE FROM PUBLIC, anon, authenticated below; service_role only.
-- The two solana-lower markers in the body were added to this file after the apply (comment-only; the live body has
-- none), as in 20261212002341.
-- Revert: DROP FUNCTION public.get_topshot_trade_in_or_sell(text, int);

CREATE OR REPLACE FUNCTION public.get_topshot_trade_in_or_sell(p_wallet text, p_limit int DEFAULT 1000)
RETURNS jsonb
LANGUAGE sql
STABLE
SET search_path TO 'public', 'pg_temp'
AS $$
  WITH m AS (
    SELECT w.edition_key, count(*)::int AS moments
      FROM public.wallet_moments_cache w
     WHERE w.collection_id = '95f28a17-224a-4025-96ad-adf8a4c63bfd'
  -- solana-lower: flow-only (Top Shot wallets are Flow hex addresses; wmc stores them lowercased; the route passes only a normalized 0x address)
       AND w.wallet_address = lower(p_wallet)
     GROUP BY w.edition_key
  ), r AS (
    SELECT m.edition_key, m.moments,
           e.id AS edition_id, e.player_name, e.team_name, e.set_name, e.tier::text AS tier, e.series,
           coalesce(e.subedition_name, 'Standard') AS printing,
           CASE WHEN be.avg_sale_price > 0 THEN be.avg_sale_price END AS asp,
           CASE WHEN be.avg_sale_price > 0 THEN be.updated_at END AS asp_at,
           CASE WHEN be.low_ask > 0 THEN be.low_ask END AS low_ask,
           CASE WHEN t.bid_value > 0 THEN t.bid_value END AS bid_value,
           CASE WHEN t.bid_value > 0 THEN t.computed_at END AS bid_at
      FROM m
      LEFT JOIN public.editions e
             ON e.collection_id = '95f28a17-224a-4025-96ad-adf8a4c63bfd' AND e.external_id = m.edition_key
      LEFT JOIN public.badge_editions be
             ON be.collection_id = '95f28a17-224a-4025-96ad-adf8a4c63bfd' AND be.external_id = m.edition_key
      LEFT JOIN public.topshot_trade_in_bid_values t ON t.edition_id = e.id
  ), cmp AS (
    SELECT r.*, greatest(coalesce(r.asp, 0), coalesce(r.bid_value, 0)) - r.low_ask AS gap
      FROM r
     WHERE r.edition_id IS NOT NULL
       AND r.low_ask IS NOT NULL
       AND (r.asp IS NOT NULL OR r.bid_value IS NOT NULL)
  ), lim AS (
    SELECT greatest(1, least(coalesce(p_limit, 1000), 2000)) AS n
  )
  SELECT jsonb_build_object(
  -- solana-lower: flow-only (Top Shot wallets are Flow hex addresses; wmc stores them lowercased; the route passes only a normalized 0x address)
    'wallet', lower(p_wallet),
    'moments', (SELECT coalesce(sum(moments), 0) FROM m),
    'editions', (SELECT count(*) FROM m),
    'editions_compared', (SELECT count(*) FROM cmp),
    'editions_no_ask', (SELECT count(*) FROM r WHERE r.edition_id IS NOT NULL AND r.low_ask IS NULL
                                               AND (r.asp IS NOT NULL OR r.bid_value IS NOT NULL)),
    'editions_no_value', (SELECT count(*) FROM r WHERE r.asp IS NULL AND r.bid_value IS NULL),
    'oldest_bid_at', (SELECT min(bid_at) FROM cmp),
    'rows', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
               'edition_id', c.edition_id, 'external_id', c.edition_key, 'player_name', c.player_name,
               'team_name', c.team_name, 'set_name', c.set_name, 'tier', c.tier, 'series', c.series,
               'printing', c.printing, 'moments', c.moments, 'asp', c.asp, 'asp_at', c.asp_at,
               'bid_value', c.bid_value, 'bid_at', c.bid_at, 'low_ask', c.low_ask)
             ORDER BY c.gap DESC, c.edition_key)
        FROM (SELECT * FROM cmp ORDER BY gap DESC, edition_key LIMIT (SELECT n FROM lim)) c
    ), '[]'::jsonb)
  );
$$;

COMMENT ON FUNCTION public.get_topshot_trade_in_or_sell(text, int) IS
  '/insights/trade-in-or-sell, one read: per NBA Top Shot edition a wallet holds, Top Shot''s ASP (Top Shot This trade-in credit), RPC''s trade-in auction bid value estimate and the lowest ask. Rows need an ask and a trade-in figure; the rest are counted. Ordered by larger trade-in figure minus ask, capped at p_limit (≤ 2000). Missing figures are NULL, never 0.';

REVOKE ALL ON FUNCTION public.get_topshot_trade_in_or_sell(text, int) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_topshot_trade_in_or_sell(text, int) TO service_role;
