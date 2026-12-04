CREATE OR REPLACE FUNCTION public.get_stored_media_hosts()
 RETURNS TABLE(src text, kind text, host text, n bigint, n_plain_http bigint, sample text)
 LANGUAGE sql
 STABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$
  WITH u AS (
              SELECT 'editions.thumbnail_url'::text AS src, 'image'::text AS kind, thumbnail_url AS v FROM public.editions WHERE thumbnail_url IS NOT NULL
    UNION ALL SELECT 'editions.video_url', 'video', video_url FROM public.editions WHERE video_url IS NOT NULL
    UNION ALL SELECT 'flow_items.image_url', 'image', image_url FROM public.flow_items WHERE image_url IS NOT NULL
    UNION ALL SELECT 'panini_editions.thumbnail_url', 'image', thumbnail_url FROM public.panini_editions WHERE thumbnail_url IS NOT NULL
    UNION ALL SELECT 'panini_editions.video_url', 'video', video_url FROM public.panini_editions WHERE video_url IS NOT NULL
    UNION ALL SELECT 'cached_listings.thumbnail_url', 'image', thumbnail_url FROM public.cached_listings WHERE thumbnail_url IS NOT NULL
    UNION ALL SELECT 'panini_user_holdings.image_url', 'image', image_url FROM public.panini_user_holdings WHERE image_url IS NOT NULL
    UNION ALL SELECT 'ballerz_templates.image_url', 'image', image_url FROM public.ballerz_templates WHERE image_url IS NOT NULL
    UNION ALL SELECT 'atlas_pack_market.image_url', 'image', image_url FROM public.atlas_pack_market WHERE image_url IS NOT NULL
    UNION ALL SELECT 'pack_distributions.image_url', 'image', image_url FROM public.pack_distributions WHERE image_url IS NOT NULL
    UNION ALL SELECT 'pack_listings_cache.image_url', 'image', image_url FROM public.pack_listings_cache WHERE image_url IS NOT NULL
    UNION ALL SELECT 'sets.cover_art_url', 'image', cover_art_url FROM public.sets WHERE cover_art_url IS NOT NULL
    UNION ALL SELECT 'pinnacle_catalog.thumbnail_url', 'image', thumbnail_url FROM public.pinnacle_catalog WHERE thumbnail_url IS NOT NULL
    UNION ALL SELECT 'pinnacle_editions.thumbnail_url', 'image', thumbnail_url FROM public.pinnacle_editions WHERE thumbnail_url IS NOT NULL
    UNION ALL SELECT 'candy_packs.image_url', 'image', image_url FROM public.candy_packs WHERE image_url IS NOT NULL
    UNION ALL SELECT 'panini_pack_drops.image_url', 'image', image_url FROM public.panini_pack_drops WHERE image_url IS NOT NULL
    UNION ALL SELECT 'trophy_moments.thumbnail_url', 'image', thumbnail_url FROM public.trophy_moments WHERE thumbnail_url IS NOT NULL
    UNION ALL SELECT 'trophy_moments.video_url', 'video', video_url FROM public.trophy_moments WHERE video_url IS NOT NULL
    UNION ALL SELECT 'challenges.image_url', 'image', image_url FROM public.challenges WHERE image_url IS NOT NULL
  )
  SELECT u.src, u.kind,
         lower(substring(u.v from '^[A-Za-z]+://([^/:?#]+)')) AS host,
         count(*)::bigint AS n,
         count(*) FILTER (WHERE u.v ~* '^http://')::bigint AS n_plain_http,
         left(min(u.v), 200) AS sample
    FROM u
   WHERE u.v ~* '^https?://'
   GROUP BY 1, 2, 3
$function$;

REVOKE EXECUTE ON FUNCTION public.get_stored_media_hosts() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_stored_media_hosts() TO service_role;

COMMENT ON FUNCTION public.get_stored_media_hosts() IS
  'One row per (source column, host) over the catalogue image/video URL columns. Reports only; /api/cron/data-integrity compares it with the CSP host list. service_role only.';