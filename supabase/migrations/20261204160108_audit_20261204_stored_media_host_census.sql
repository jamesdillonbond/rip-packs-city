-- audit_20261204_stored_media_host_census
--
-- WHY. proxy.ts sends an ENUMERATED img-src / media-src. A stored image URL on a host that
-- is not in it is refused by the browser before a byte moves, and the page shows a blank
-- tile with nothing logged server-side. On 2026-12-04 four Candy MLB editions were found
-- that way (assets.candy.io), by a browser sweep, months after the rows were written.
-- Nothing compared what is STORED with what the policy ALLOWS.
--
-- WHAT. get_stored_media_hosts(): one row per (source column, host) over the catalogue
-- columns that hold absolute image or video URLs, with a count and a sample. It reports;
-- it does not judge. The policy lives in code (proxy.ts, mirrored in
-- lib/media/avatar-proxy.ts under a test), so the comparison is made by the caller:
-- /api/cron/data-integrity, once a day.
--
-- POPULATION, and what is NOT in it:
--   · 19 source columns (below). Only values that begin http:// or https:// are counted:
--     a same-origin path ('/…'), Panini's relative asset path ('pack/…') and placeholder
--     text are not hosts, and each reader already handles them.
--   · NOT wallet_moments_cache.image_url (5.6 M rows) or pack_nft_identity.dist_image_url
--     (1.0 M): too large for a daily scan, and both are copied from catalogue rows that
--     are in the population.
--   · NOT mfl_pack_templates.image_url: no page selects it (grep 2026-12-04; a test holds
--     that claim). Two test templates there sit on a host outside the policy.
--   · NOT avatar columns: those go through /api/public/avatar-media by their own rule.
--
-- COST, measured 2026-12-04 ~8:00 AM PT on production: 620 k rows read, 48,750 buffers,
-- 2.7 s with half the pages cold. One call a day.
--
-- anon-exec: revoked (get_stored_media_hosts) — new function; REVOKE FROM PUBLIC, anon, authenticated below, service_role only.
--
-- REVERT: DROP FUNCTION public.get_stored_media_hosts(); and remove the leg from
-- app/api/cron/data-integrity/route.ts.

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
