-- Wallet "Top 9" (2026-12-20, Trevor: "Yes do it all" on the Rare Candy intel — its "My Top 9" posts).
-- get_wallet_top_nine(wallet): the wallet's 9 most valuable Moments/Pins at current FMV, for the public
-- /share/<wallet>/top9 page and its 1200×630 card. Same exposure as /share/<wallet>, which already shows
-- the wallet's total and its top players; no wallet address or total is returned.
-- Rank-then-decorate: the top 9 (collection, edition_key) come from an index-only read of
-- idx_wmc_wallet_coll_ek_fmv_tier, and only those 9 are joined back for names and art. Measured on the
-- largest wallet (48,627 Moments) 2026-12-20: the naive ORDER BY fmv read 39.6k heap blocks / 10.5 s
-- cold; this shape 35k index buffers / 3.5 s cold (the card is CDN-cached). Moments with no edition_key
-- are left out (they cannot be named or pictured). Art follows get_user_top_owned_moments: Top Shot's
-- per-Moment media URL, else wmc image, edition thumbnail, Pinnacle thumbnail (not the placeholder).
-- Revert: DROP FUNCTION public.get_wallet_top_nine(text);

-- anon-exec: revoked (get_wallet_top_nine) — new SECDEF reader; read server-side with service_role only.
CREATE FUNCTION public.get_wallet_top_nine(p_wallet text)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
SET statement_timeout TO '30s'
AS $function$
  WITH k AS (
    SELECT DISTINCT collection_id, edition_key FROM (
      SELECT w.collection_id, w.edition_key
        FROM wallet_moments_cache w
       WHERE w.wallet_address = p_wallet AND w.edition_key IS NOT NULL AND w.fmv_usd > 0
       ORDER BY w.fmv_usd DESC
       LIMIT 9
    ) t
  ), r AS (
    SELECT m.moment_id, m.collection_id, m.edition_key, coalesce(m.character_name, m.player_name) AS name,
           m.set_name, m.tier, m.serial_number, m.mint_count, m.fmv_usd, m.image_url
      FROM k
      JOIN wallet_moments_cache m
        ON m.wallet_address = p_wallet AND m.collection_id = k.collection_id AND m.edition_key = k.edition_key
     WHERE m.fmv_usd > 0
     ORDER BY m.fmv_usd DESC, m.serial_number ASC NULLS LAST
     LIMIT 9
  )
  SELECT coalesce(jsonb_agg(jsonb_build_object(
           'collection', c.slug,
           'name', r.name,
           'set', r.set_name,
           'tier', r.tier,
           'serial', r.serial_number,
           'mint', coalesce(r.mint_count, e.circulation_count),
           'fmv_usd', round(r.fmv_usd, 2),
           'link_key', r.edition_key,
           'image', CASE WHEN c.slug = 'nba_top_shot' AND r.moment_id IS NOT NULL
                           THEN 'https://assets.nbatopshot.com/media/' || r.moment_id || '/image?width=512'
                         ELSE coalesce(r.image_url, e.thumbnail_url,
                                       NULLIF(pe.thumbnail_url, 'https://assets.disneypinnacle.com/on-chain/pinnacle.jpg')) END
         ) ORDER BY r.fmv_usd DESC, r.serial_number ASC NULLS LAST), '[]'::jsonb)
    FROM r
    JOIN collections c ON c.id = r.collection_id
    LEFT JOIN editions e ON e.collection_id = r.collection_id AND e.external_id = r.edition_key
    LEFT JOIN pinnacle_editions pe ON c.slug = 'disney_pinnacle' AND pe.edition_key = r.edition_key
$function$;
REVOKE EXECUTE ON FUNCTION public.get_wallet_top_nine(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_wallet_top_nine(text) TO postgres, service_role;
