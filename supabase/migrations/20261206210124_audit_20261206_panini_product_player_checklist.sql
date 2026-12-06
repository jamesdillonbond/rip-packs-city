-- audit_20261206: Panini PRODUCT checklist — "a card of every player in the product", by PANINI USERNAME
-- (2026-12-06 ~1:15 PM PT, Cowork cloud, Panini audit pass; Trevor: "look for new features we should bring over from
-- other collections"). The Top Shot series checklist's job (a Moment of every player in a series, 11-23) for a
-- Panini product page.
--
-- Subject: the product's catalogued cards that name ONE subject (panini_product_rollup.product_set_ids ->
-- panini_editions; a name carrying "|" is a dual / multi-subject card and is left out, since it is not a player
-- to collect). One row per player (case-insensitive name).
--
-- Ownership (p_username given): the same two sources as get_panini_player_checklist, never mixed: 'profile'
-- (panini_user_holdings, minus a card the serial read has since seen under another owner) else 'seen'
-- (panini_card_serials.owner, burnt excluded, a LOWER BOUND). A player is owned when the username holds ANY of
-- that player's cards in the product. username_seen = false means RPC has read nothing under the name.
--
-- The card shown per player: one the username holds when it holds any; else the cheapest way in. Cost uses the
-- player checklist's rule per card: 'ask' = lowest ask re-confirmed in 7 days within 3x FMV; 'fmv' = the FMV when
-- no such ask; 'ask_no_fmv' = a confirmed ask on a card with no FMV (summed apart); NULL = unpriced (counted).
-- A priced way in ('ask' / 'fmv') is preferred over 'ask_no_fmv', which is preferred over unpriced.
-- No FMV confidence is returned (internal only, 10-18).
--
-- Measured 12-06 on the largest product (2026 Prizm World Cup, 5,400 cards, 658 players) with the largest
-- profile: 183 owned, 475 missing (363 at asks, 112 at FMV, 0 unpriced), about $4,826 to finish.
--
-- Served by the route's service-role read; anon/authenticated cannot execute.
-- Revert: DROP FUNCTION public.get_panini_product_player_checklist(text, text);

-- anon-exec: revoked (get_panini_product_player_checklist) — new fn; REVOKE FROM PUBLIC, anon, authenticated below.
CREATE OR REPLACE FUNCTION public.get_panini_product_player_checklist(p_slug text, p_username text DEFAULT NULL)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$
  WITH r AS (
    SELECT r.product_set_ids, r.name FROM public.panini_product_rollup r WHERE r.slug = p_slug LIMIT 1
  ), u AS (
    SELECT NULLIF(lower(btrim(p_username)), '') AS username
  ), ed AS (
    SELECT pe.external_id, btrim(pe.player_name) AS player_name, e.name, pe.thumbnail_url,
           pe.set_name, pe.parallel, pe.mint_cap, pe.tier::text AS tier,
           CASE WHEN f.fmv_usd > 0 THEN f.fmv_usd END AS fmv_usd
      FROM r
      JOIN public.panini_editions pe ON pe.product_set_id = ANY (r.product_set_ids)
      JOIN public.editions e
        ON e.collection_id = 'd1a0a7f5-609a-49f4-a1a7-4eaac55b020b'::uuid
       AND e.external_id = pe.external_id
      LEFT JOIN public.edition_fmv_current f ON f.edition_id = e.id
     WHERE nullif(btrim(pe.player_name), '') IS NOT NULL
       AND pe.player_name NOT LIKE '%|%'
  ), asks AS (
    SELECT ed.external_id, x.low_ask
      FROM ed
     CROSS JOIN LATERAL (
       SELECT min(s.price_usd) AS low_ask
         FROM public.panini_card_serials s
        WHERE s.edition_external_id = ed.external_id
          AND s.is_listed AND s.price_usd > 0 AND s.captured_at > now() - interval '7 days'
       OFFSET 0
     ) x
  ), use_profile AS (
    SELECT EXISTS (SELECT 1 FROM public.panini_user_holdings h, u WHERE h.username = u.username) AS yes
  ), prof AS (
    SELECT coalesce(s.edition_external_id, h.psku) AS external_id
      FROM public.panini_user_holdings h
      JOIN u ON u.username = h.username
      LEFT JOIN public.panini_card_serials s ON s.sku = h.url_key
     WHERE (SELECT yes FROM use_profile)
       AND NOT (coalesce(s.owner, '') <> '' AND lower(s.owner) <> u.username AND s.captured_at > h.last_seen_at)
  ), seen AS (
    SELECT s.edition_external_id AS external_id
      FROM public.panini_card_serials s
      JOIN u ON s.owner <> '' AND lower(s.owner) = u.username
     WHERE NOT (SELECT yes FROM use_profile)
       AND s.serial_state IS DISTINCT FROM 'BURNT'
  ), owned AS (
    SELECT o.external_id, count(*)::int AS copies
      FROM (SELECT external_id FROM prof UNION ALL SELECT external_id FROM seen) o
     WHERE o.external_id IN (SELECT external_id FROM ed)
     GROUP BY o.external_id
  ), priced AS (
    SELECT ed.*, a.low_ask AS low_ask_usd,
           CASE WHEN a.low_ask IS NOT NULL AND ed.fmv_usd IS NOT NULL AND a.low_ask <= ed.fmv_usd * 3 THEN a.low_ask
                WHEN ed.fmv_usd IS NOT NULL THEN ed.fmv_usd
                WHEN a.low_ask IS NOT NULL THEN a.low_ask END AS cost_usd,
           CASE WHEN a.low_ask IS NOT NULL AND ed.fmv_usd IS NOT NULL AND a.low_ask <= ed.fmv_usd * 3 THEN 'ask'
                WHEN ed.fmv_usd IS NOT NULL THEN 'fmv'
                WHEN a.low_ask IS NOT NULL THEN 'ask_no_fmv' END AS cost_source,
           COALESCE(o.copies, 0) AS copies
      FROM ed
      LEFT JOIN asks a ON a.external_id = ed.external_id
      LEFT JOIN owned o ON o.external_id = ed.external_id
  ), per AS (
    -- One row per player: the card shown is one the username HOLDS when it holds any, else the cheapest way in
    -- (a live ask or an FMV first, then an ask on an unpriced card, then an unpriced card).
    SELECT DISTINCT ON (lower(p.player_name))
           p.*,
           count(*) OVER w AS player_cards,
           sum(p.copies) OVER w AS player_copies
      FROM priced p
    WINDOW w AS (PARTITION BY lower(p.player_name))
     ORDER BY lower(p.player_name),
              (p.copies > 0) DESC,
              CASE p.cost_source WHEN 'ask' THEN 0 WHEN 'fmv' THEN 0 WHEN 'ask_no_fmv' THEN 1 ELSE 2 END,
              p.cost_usd ASC NULLS LAST, p.mint_cap DESC NULLS LAST, p.external_id
  ), shaped AS (
    SELECT per.*, CASE WHEN (SELECT username FROM u) IS NULL THEN NULL ELSE per.player_copies::int END AS owned_count
      FROM per
  ), need AS (
    SELECT * FROM shaped WHERE (SELECT username FROM u) IS NULL OR owned_count = 0
  )
  SELECT CASE WHEN NOT EXISTS (SELECT 1 FROM r) THEN NULL ELSE jsonb_build_object(
    'product', (SELECT name FROM r),
    'product_slug', p_slug,
    'username', (SELECT username FROM u),
    'source', CASE WHEN (SELECT username FROM u) IS NULL THEN NULL
                   WHEN (SELECT yes FROM use_profile) THEN 'profile' ELSE 'seen' END,
    'username_seen', CASE WHEN (SELECT username FROM u) IS NULL THEN NULL
                          WHEN (SELECT yes FROM use_profile) THEN true
                          ELSE EXISTS (SELECT 1 FROM public.panini_card_serials s, u
                                        WHERE s.owner <> '' AND lower(s.owner) = u.username) END,
    'profile_read_at', CASE WHEN (SELECT yes FROM use_profile) THEN (
        SELECT coalesce(w.last_complete_at, w.last_walk_at) FROM public.panini_collector_walks w, u
         WHERE w.username = u.username) END,
    'total', (SELECT count(*) FROM shaped),
    'owned', CASE WHEN (SELECT username FROM u) IS NULL THEN NULL ELSE (SELECT count(*) FROM shaped WHERE owned_count > 0) END,
    'missing', CASE WHEN (SELECT username FROM u) IS NULL THEN NULL ELSE (SELECT count(*) FROM need) END,
    'cost_at_ask_usd',     round(COALESCE((SELECT sum(cost_usd) FROM need WHERE cost_source = 'ask'), 0), 2),
    'priced_at_ask',       (SELECT count(*) FROM need WHERE cost_source = 'ask'),
    'cost_at_fmv_usd',     round(COALESCE((SELECT sum(cost_usd) FROM need WHERE cost_source = 'fmv'), 0), 2),
    'priced_at_fmv',       (SELECT count(*) FROM need WHERE cost_source = 'fmv'),
    'cost_ask_no_fmv_usd', round(COALESCE((SELECT sum(cost_usd) FROM need WHERE cost_source = 'ask_no_fmv'), 0), 2),
    'priced_ask_no_fmv',   (SELECT count(*) FROM need WHERE cost_source = 'ask_no_fmv'),
    'unpriced',            (SELECT count(*) FROM need WHERE cost_source IS NULL),
    'cards', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
               'external_id', x.external_id, 'name', x.name, 'player_name', x.player_name,
               'set_name', x.set_name, 'parallel', x.parallel,
               'product_name', NULL, 'tier', x.tier, 'mint_cap', x.mint_cap, 'thumbnail_url', x.thumbnail_url,
               'fmv_usd', x.fmv_usd, 'low_ask_usd', x.low_ask_usd,
               'cost_usd', x.cost_usd, 'cost_source', x.cost_source, 'owned_count', x.owned_count,
               'player_cards', x.player_cards)
             ORDER BY lower(x.player_name))
        FROM shaped x), '[]'::jsonb)
  ) END
$function$;

REVOKE ALL ON FUNCTION public.get_panini_product_player_checklist(text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_panini_product_player_checklist(text, text) TO service_role;

COMMENT ON FUNCTION public.get_panini_product_player_checklist(text, text) IS
  'Panini product checklist (2026-12-06): one row per player in the product (dual cards left out), whether a Panini USERNAME holds any card of that player there (public profile, else serials seen under the name, never mixed), and the cheapest way in for each missing player by source: 7-day confirmed ask within 3x FMV, else FMV, else an ask on an unpriced card (summed apart), else unpriced. NULL = unknown product slug.';
