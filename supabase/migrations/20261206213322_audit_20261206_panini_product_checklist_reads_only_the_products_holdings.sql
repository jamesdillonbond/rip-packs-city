-- audit_20261206: Panini product checklist reads only the product's holdings (follow-up to 20261206210124)
-- 2026-12-06 ~1:35 PM PT (Cowork cloud). The first version joined a username's WHOLE public profile to its serial
-- rows before keeping the product's cards. On the largest profile (29,422 cards) against the largest product that
-- was 221k buffers and 7.9 s, and the live route answered 503 (timeout) with a username. My "about 1 s" figure in
-- 20261206210124's header was a bad measurement (two clock reads in one statement); the anonymous read was 0.43 s
-- and stays as it was.
--
-- Change: the `prof` arm filters panini_user_holdings by psku (the held card's edition id) to the product's cards
-- BEFORE the serial join, and reports psku as the edition. Measured on that profile: psku equals the serial's
-- edition on 28,139 of 28,139 joined rows and is never NULL, so ownership is unchanged; the arm alone reads 12.6k
-- buffers in 78 ms. Nothing else in the body changes.
--
-- anon-exec: unchanged (get_panini_product_player_checklist) — CREATE OR REPLACE of an existing fn; ACL preserved, verified anon=false.
-- Revert: re-apply the body from 20261206210124.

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
    -- Only this product's holdings: psku is the held card's edition id. Joining the WHOLE profile to its serials
    -- (29,422 rows on the largest) is what made the first version slow.
    SELECT h.psku AS external_id
      FROM public.panini_user_holdings h
      JOIN u ON u.username = h.username
      LEFT JOIN public.panini_card_serials s ON s.sku = h.url_key
     WHERE (SELECT yes FROM use_profile)
       AND h.psku IN (SELECT external_id FROM ed)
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
