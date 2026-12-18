-- audit_20261218_open_auction_values_carry_closing_time
--
-- 2026-12-18 ~8:28 AM PT (claude.ai cloud chat; Trevor: "Keep going"). Follow-up to 20261218144611.
-- get_topshot_open_auction_values(uuid[]) answered {edition_id: {official_value, auction_title}}. The Top Shot
-- edition page is about to show the same official value, and a value with no closing time reads as permanent,
-- so each entry now also carries the auction it belongs to and when it closes:
--   auction_id, closes_at (the auction's current end), values_read_at (when RPC last read Top Shot's values).
-- ADDITIVE: the two existing keys are unchanged, so the board code deployed at 7:53 AM PT reads it as before.
-- Same definition of "open" (topshot_open_trade_in_auctions), same 3-hour stale-list rule, same dropped-row rule.
--
-- anon-exec: unchanged (get_topshot_open_auction_values) — CREATE OR REPLACE of an existing fn, same signature; ACL preserved, verified anon=false.
--
-- Revert: re-apply get_topshot_open_auction_values from 20261218144611 (readers ignore the extra keys, so a
-- revert of the page code alone needs no DB change).

CREATE OR REPLACE FUNCTION public.get_topshot_open_auction_values(p_edition_ids uuid[])
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT COALESCE(jsonb_object_agg(x.edition_id::text,
                    jsonb_build_object('official_value', x.official_value, 'auction_title', x.title,
                                       'auction_id', x.auction_id, 'closes_at', x.current_end_at,
                                       'values_read_at', x.prices_fetched_at)), '{}'::jsonb)
    FROM (
      SELECT DISTINCT ON (p.edition_id) p.edition_id, round(p.asp_cents / 100.0, 2) AS official_value, o.title,
             o.auction_id, o.current_end_at, o.prices_fetched_at
        FROM public.topshot_open_trade_in_auctions() o
        JOIN public.topshot_atlas_auction_prices p
          ON p.auction_id = o.auction_id AND p.last_seen_at >= o.prices_fetched_at
       WHERE o.list_read_at > now() - interval '3 hours'
         AND p.edition_id = ANY (coalesce(p_edition_ids, '{}'::uuid[]))
       ORDER BY p.edition_id, o.current_end_at NULLS LAST, o.auction_id
    ) x;
$function$;
