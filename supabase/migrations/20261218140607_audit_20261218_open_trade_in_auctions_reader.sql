-- audit_20261218_open_trade_in_auctions_reader
--
-- 2026-12-18 ~6:25 AM PT (claude.ai cloud chat; Trevor, again: "Do all you can ... Don't stop until you've
-- exhausted your capabilities"). The reader for the "Open on Top Shot now" panel of
-- /insights/trade-in-auctions (same commit): one read returning every trade-in auction that is open on Top
-- Shot's newest list read, with Top Shot's OFFICIAL bid value for its highest-valued eligible editions beside
-- RPC's own estimate and the lowest ask. Source tables: topshot_atlas_auctions / topshot_atlas_auction_prices
-- (20261217040915, lane topshot_atlas_auctions_tick, hourly).
--
-- WHY THE OFFICIAL VALUE. Read on the open auction, 12-16 8:14 PM -> 12-18 2:56 AM PT: 0 of 99 official values
-- changed while 33 of those editions had a sale, and RPC's own estimate went from matching 68 of the 99 to the
-- cent to matching 59. Top Shot counts a bid at its own value, which holds while the auction is open; RPC's
-- reconstruction keeps moving. So the page shows Top Shot's number for an open auction, RPC's beside it.
--
-- HONESTY. list_read_at is the newest list read, so the caller can tell "no auction open" from "the lane has
-- not read the list lately" (it shows nothing in the second case). An auction counts as open only if the
-- newest list read still carried it, it is a Moment trade-in (currency moment_asp), it is not hidden, and
-- its end time has not passed. A price row dropped from the eligible list (last_seen_at older than the
-- auction's prices_fetched_at) is left out. values_read 0 with values_read_at NULL = not read yet, never
-- "no eligible editions". An edition with no ask has low_ask NULL, never 0; one RPC has no estimate for has
-- rpc_estimate NULL.
--
-- anon-exec: revoked (get_topshot_open_trade_in_auctions) — new fn; read by the page through the service client only.
--
-- Revert: DROP FUNCTION public.get_topshot_open_trade_in_auctions(integer);

CREATE OR REPLACE FUNCTION public.get_topshot_open_trade_in_auctions(p_top integer DEFAULT 12)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
  WITH lane AS (
    SELECT max(a.last_seen_at) AS list_read_at FROM public.topshot_atlas_auctions a
  ), open_now AS (
    SELECT a.auction_id, a.title, a.opens_at, a.current_end_at, a.eligible_edition_count, a.prices_fetched_at
      FROM public.topshot_atlas_auctions a
      CROSS JOIN lane
     WHERE a.state = 'open'
       AND a.currency = 'moment_asp'
       AND a.hidden IS NOT TRUE
       AND a.last_seen_at >= lane.list_read_at - interval '5 minutes'
       AND (a.current_end_at IS NULL OR a.current_end_at > now())
  )
  SELECT jsonb_build_object(
    'list_read_at', (SELECT list_read_at FROM lane),
    'auctions', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
               'auction_id', o.auction_id,
               'title', o.title,
               'opens_at', o.opens_at,
               'closes_at', o.current_end_at,
               'eligible_editions', o.eligible_edition_count,
               'values_read_at', o.prices_fetched_at,
               'values_read', v.n,
               'values_mapped', v.n_mapped,
               'editions', COALESCE(v.top, '[]'::jsonb))
             ORDER BY o.current_end_at NULLS LAST, o.auction_id)
        FROM open_now o
        LEFT JOIN LATERAL (
          SELECT count(*)::int AS n,
                 count(p.edition_id)::int AS n_mapped,
                 (SELECT jsonb_agg(t.j ORDER BY t.asp_cents DESC, t.external_id)
                    FROM (SELECT p2.asp_cents, e.external_id::text AS external_id,
                                 jsonb_build_object(
                                   'external_id', e.external_id::text,
                                   'player_name', e.player_name,
                                   'set_name', e.set_name,
                                   'printing', COALESCE(e.subedition_name, 'Standard'),
                                   'tier', e.tier::text,
                                   'official_value', round(p2.asp_cents / 100.0, 2),
                                   'rpc_estimate', (SELECT b.bid_value FROM public.topshot_trade_in_bid_values b
                                                     WHERE b.edition_id = e.id AND b.bid_value > 0),
                                   'low_ask', (SELECT min(be.low_ask) FROM public.badge_editions be
                                                WHERE be.collection_id = e.collection_id
                                                  AND be.external_id = e.external_id::text AND be.low_ask > 0)) AS j
                            FROM public.topshot_atlas_auction_prices p2
                            JOIN public.editions e ON e.id = p2.edition_id
                           WHERE p2.auction_id = o.auction_id
                             AND p2.last_seen_at >= o.prices_fetched_at
                           ORDER BY p2.asp_cents DESC, e.external_id::text
                           LIMIT greatest(1, least(coalesce(p_top, 12), 50))) t) AS top
            FROM public.topshot_atlas_auction_prices p
           WHERE p.auction_id = o.auction_id
             AND p.last_seen_at >= o.prices_fetched_at
        ) v ON true
    ), '[]'::jsonb));
$function$;

REVOKE EXECUTE ON FUNCTION public.get_topshot_open_trade_in_auctions(integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_topshot_open_trade_in_auctions(integer) TO postgres, service_role;
