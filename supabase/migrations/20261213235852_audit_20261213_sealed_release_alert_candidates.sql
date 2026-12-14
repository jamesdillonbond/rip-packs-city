-- audit_20261213_sealed_release_alert_candidates
--
-- 2026-12-13 (Claude Code cloud; Trevor: "Keep going and do it all" — the release-week alert from the sealed
-- product handoff's "what comes next").
--
-- WHAT. public.get_sealed_release_alert_candidates(p_min_net, p_days_before, p_days_after): the spread-board rows
-- (get_sealed_spread_board, unchanged) whose product has an MSRP, whose net per unit is at least p_min_net, whose
-- price is from the last 2 days, and whose TCGplayer group (≈ set) was published between p_days_before days ago and
-- p_days_after days ahead — "release week" (presale included). Read by /api/cron/sealed-release-alert, which sends
-- one ops alert (Telegram + email to Trevor) per distinct candidate set per day. SECDEF, service_role only, like
-- the board. A product without an MSRP can never alert (its net is NULL, never 0).
--
-- anon-exec: revoked (get_sealed_release_alert_candidates) — new SECDEF reader; internal only.
--
-- REVERT: DROP FUNCTION IF EXISTS public.get_sealed_release_alert_candidates(numeric, int, int);
CREATE OR REPLACE FUNCTION public.get_sealed_release_alert_candidates(
  p_min_net     numeric DEFAULT 10,
  p_days_before int     DEFAULT 7,
  p_days_after  int     DEFAULT 14
)
RETURNS TABLE (
  product_id         uuid,
  game               text,
  group_name         text,
  group_published_on date,
  name               text,
  product_type       text,
  tcgplayer_url      text,
  msrp_usd           numeric,
  market_usd         numeric,
  priced_on          date,
  spread_pct         numeric,
  net_per_unit_usd   numeric
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT b.product_id, b.game, b.group_name, p.group_published_on, b.name, b.product_type, b.tcgplayer_url,
         b.msrp_usd, b.market_usd, b.priced_on, b.spread_pct, b.net_per_unit_usd
  FROM public.get_sealed_spread_board(NULL, 0, 500) b
  JOIN public.sealed_products p ON p.id = b.product_id
  WHERE b.msrp_usd IS NOT NULL
    AND b.net_per_unit_usd IS NOT NULL
    AND b.net_per_unit_usd >= COALESCE(p_min_net, 10)
    AND b.priced_on >= current_date - 2
    AND p.group_published_on IS NOT NULL
    AND p.group_published_on BETWEEN current_date - GREATEST(COALESCE(p_days_before, 7), 0)
                                 AND current_date + GREATEST(COALESCE(p_days_after, 14), 0)
  ORDER BY b.net_per_unit_usd DESC, b.product_id;
$$;
REVOKE EXECUTE ON FUNCTION public.get_sealed_release_alert_candidates(numeric, int, int) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_sealed_release_alert_candidates(numeric, int, int) TO postgres, service_role;
