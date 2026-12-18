-- audit_20261218_open_auction_values_for_board_rows_and_wallets
--
-- 2026-12-18 ~6:50 AM PT (claude.ai cloud chat; Trevor: "Keep going"). Follow-up to 20261218140607.
-- /insights/trade-in-auctions shows the open auction's official values in a panel, but its board rows and its
-- wallet arm still spoke only RPC's estimate. Two readers for them (page code in the same push), and ONE
-- definition of "an auction that is open" for all three readers:
--
--   topshot_open_trade_in_auctions()            the definition. A Moment trade-in auction (currency moment_asp)
--                                               that Top Shot's newest list read still carried as open, not
--                                               hidden, end time not passed. Carries list_read_at on every row.
--   get_topshot_open_trade_in_auctions(p_top)   20261218140607's reader, same output, now over the definition.
--   get_topshot_open_auction_values(ids)        {edition_id: {official_value, auction_title}} for the board's
--                                               rows. Empty when the list read is older than 3 hours: a stale
--                                               list calls nothing open.
--   get_topshot_open_auction_wallet(wallet, n)  per open auction: how many of the wallet's indexed Moments sit
--                                               in an eligible edition, and what they total at Top Shot's own
--                                               values. wallet_has_moments separates "RPC has not indexed this
--                                               wallet" from "indexed, none eligible".
--
-- HONESTY. A price row dropped from the eligible list (last_seen_at older than the auction's
-- prices_fetched_at) is not eligible. An auction whose values have not been read yet has values_read_at NULL
-- and no totals: the caller must not say "nothing eligible" for it. "Eligible" is about the EDITION; whether
-- Top Shot accepts a particular Moment (locked, in a pack) is not known here and the page says to check the app.
-- A moment id is unique only within a collection, so the wallet read is scoped by collection_id.
--
-- anon-exec: revoked (topshot_open_trade_in_auctions) — new fn; definer helper for the three readers.
-- anon-exec: unchanged (get_topshot_open_trade_in_auctions) — CREATE OR REPLACE of an existing fn, same signature; ACL preserved, verified anon=false.
-- anon-exec: revoked (get_topshot_open_auction_values) — new fn; read by the page and route through the service client only.
-- anon-exec: revoked (get_topshot_open_auction_wallet) — new fn; read by the route through the service client only.
--
-- Revert: DROP FUNCTION public.get_topshot_open_auction_wallet(text, integer);
--         DROP FUNCTION public.get_topshot_open_auction_values(uuid[]);
--         re-apply get_topshot_open_trade_in_auctions from 20261218140607; DROP FUNCTION public.topshot_open_trade_in_auctions();

CREATE OR REPLACE FUNCTION public.topshot_open_trade_in_auctions()
RETURNS TABLE (auction_id text, title text, opens_at timestamptz, current_end_at timestamptz,
               eligible_edition_count integer, prices_fetched_at timestamptz, list_read_at timestamptz)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
  WITH lane AS (
    SELECT max(a.last_seen_at) AS list_read_at FROM public.topshot_atlas_auctions a
  )
  SELECT a.auction_id, a.title, a.opens_at, a.current_end_at, a.eligible_edition_count, a.prices_fetched_at,
         lane.list_read_at
    FROM public.topshot_atlas_auctions a
    CROSS JOIN lane
   WHERE a.state = 'open'
     AND a.currency = 'moment_asp'
     AND a.hidden IS NOT TRUE
     AND a.last_seen_at >= lane.list_read_at - interval '5 minutes'
     AND (a.current_end_at IS NULL OR a.current_end_at > now());
$function$;

REVOKE EXECUTE ON FUNCTION public.topshot_open_trade_in_auctions() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.topshot_open_trade_in_auctions() TO postgres, service_role;

CREATE OR REPLACE FUNCTION public.get_topshot_open_trade_in_auctions(p_top integer DEFAULT 12)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT jsonb_build_object(
    'list_read_at', (SELECT max(a.last_seen_at) FROM public.topshot_atlas_auctions a),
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
        FROM public.topshot_open_trade_in_auctions() o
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

CREATE OR REPLACE FUNCTION public.get_topshot_open_auction_values(p_edition_ids uuid[])
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT COALESCE(jsonb_object_agg(x.edition_id::text,
                    jsonb_build_object('official_value', x.official_value, 'auction_title', x.title)), '{}'::jsonb)
    FROM (
      SELECT DISTINCT ON (p.edition_id) p.edition_id, round(p.asp_cents / 100.0, 2) AS official_value, o.title
        FROM public.topshot_open_trade_in_auctions() o
        JOIN public.topshot_atlas_auction_prices p
          ON p.auction_id = o.auction_id AND p.last_seen_at >= o.prices_fetched_at
       WHERE o.list_read_at > now() - interval '3 hours'
         AND p.edition_id = ANY (coalesce(p_edition_ids, '{}'::uuid[]))
       ORDER BY p.edition_id, o.current_end_at NULLS LAST, o.auction_id
    ) x;
$function$;

REVOKE EXECUTE ON FUNCTION public.get_topshot_open_auction_values(uuid[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_topshot_open_auction_values(uuid[]) TO postgres, service_role;

CREATE OR REPLACE FUNCTION public.get_topshot_open_auction_wallet(p_wallet text, p_limit integer DEFAULT 25)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT jsonb_build_object(
  -- solana-lower: flow-only (Top Shot wallets are Flow hex addresses; wmc stores them lowercased)
    'wallet', lower(p_wallet),
    'list_read_at', (SELECT max(a.last_seen_at) FROM public.topshot_atlas_auctions a),
    'wallet_has_moments', EXISTS (SELECT 1 FROM public.wallet_moments_cache w
                                   WHERE w.collection_id = '95f28a17-224a-4025-96ad-adf8a4c63bfd'
  -- solana-lower: flow-only (Top Shot wallets are Flow hex addresses; wmc stores them lowercased)
                                     AND w.wallet_address = lower(p_wallet)),
    'auctions', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
               'auction_id', o.auction_id,
               'title', o.title,
               'closes_at', o.current_end_at,
               'values_read_at', o.prices_fetched_at,
               'eligible_moments', COALESCE(h.moments, 0),
               'eligible_editions', COALESCE(h.editions, 0),
               'total_official_value', COALESCE(h.total, 0),
               'top', COALESCE(h.top, '[]'::jsonb))
             ORDER BY o.current_end_at NULLS LAST, o.auction_id)
        FROM public.topshot_open_trade_in_auctions() o
        LEFT JOIN LATERAL (
          WITH held AS (
            SELECT e.external_id::text AS edition_key, e.player_name, e.set_name,
                   COALESCE(e.subedition_name, 'Standard') AS printing, e.tier::text AS tier,
                   p.asp_cents, count(*)::int AS moments
              FROM public.topshot_atlas_auction_prices p
              JOIN public.editions e ON e.id = p.edition_id
              JOIN public.wallet_moments_cache w
                ON w.collection_id = e.collection_id
               AND w.edition_key = e.external_id::text
  -- solana-lower: flow-only (Top Shot wallets are Flow hex addresses; wmc stores them lowercased)
               AND w.wallet_address = lower(p_wallet)
             WHERE p.auction_id = o.auction_id
               AND p.last_seen_at >= o.prices_fetched_at
               AND e.collection_id = '95f28a17-224a-4025-96ad-adf8a4c63bfd'
             GROUP BY e.external_id, e.player_name, e.set_name, e.subedition_name, e.tier, p.asp_cents
          )
          SELECT (SELECT sum(g.moments)::int FROM held g) AS moments,
                 (SELECT count(*)::int FROM held g) AS editions,
                 (SELECT round(sum(g.moments * g.asp_cents) / 100.0, 2) FROM held g) AS total,
                 (SELECT jsonb_agg(t.j ORDER BY t.total_cents DESC, t.edition_key)
                    FROM (SELECT g.moments * g.asp_cents AS total_cents, g.edition_key,
                                 jsonb_build_object(
                                   'edition_key', g.edition_key,
                                   'player_name', g.player_name,
                                   'set_name', g.set_name,
                                   'printing', g.printing,
                                   'tier', g.tier,
                                   'official_value', round(g.asp_cents / 100.0, 2),
                                   'moments', g.moments,
                                   'total', round(g.moments * g.asp_cents / 100.0, 2)) AS j
                            FROM held g
                           ORDER BY g.moments * g.asp_cents DESC, g.edition_key
                           LIMIT greatest(1, least(coalesce(p_limit, 25), 100))) t) AS top
        ) h ON true
    ), '[]'::jsonb));
$function$;

REVOKE EXECUTE ON FUNCTION public.get_topshot_open_auction_wallet(text, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_topshot_open_auction_wallet(text, integer) TO postgres, service_role;
