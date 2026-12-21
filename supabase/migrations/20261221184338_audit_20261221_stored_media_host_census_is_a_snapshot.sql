-- audit_20261221_stored_media_host_census_is_a_snapshot
--
-- anon-exec: revoked (compute_stored_media_hosts) — new function; REVOKE FROM PUBLIC, anon, authenticated below, service_role only.
-- anon-exec: revoked (refresh_stored_media_host_census) — new function; REVOKE FROM PUBLIC, anon, authenticated below; pg_cron runs it as postgres.
-- anon-exec: revoked (get_stored_media_hosts) — re-created (return shape gains measured_at); REVOKE FROM PUBLIC, anon, authenticated below, service_role only.
--
-- WHY (2026-12-21 ~10:43 AM PT, Claude Code cloud). 20261204160108 sized get_stored_media_hosts() as
-- "One call a day" (48,750 buffers, 2.7 s). /api/cron/data-integrity has a second, external caller every
-- 15 minutes (pgss snapshots: exactly 8 calls per 2 h since 12-04; GitHub's ops-monitor delivers ~1/day), so
-- the census ran 96x a day. Measured over the 24 h to 10:05 AM PT 12-21: 97 calls, 78,434 buffers and
-- 46,165 COLD READS per call, 9.5 s mean -- 4.5 M disk reads a day, among the top five statements on an
-- IO-bound instance. And 9.5 s is past the route's 6 s client bound, so most of those answers were never
-- read: an abort does not cancel the statement, PostgREST runs it to the end.
--
-- FIX: the established snapshot pattern (get_fmv_activity_gap / refresh_fmv_activity_gap).
--   · compute_stored_media_hosts() -- the 20261204160108 census, body byte-identical, renamed.
--   · stored_media_host_census     -- its rows + measured_at. RLS on, no policies, service_role reads.
--   · refresh_stored_media_host_census() -- INSERT the new census, then DELETE only older rows (one
--     transaction; a reader sees the old snapshot or the new one, never neither). A census of ZERO rows
--     raises and keeps the previous snapshot: every source column holds rows, so 0 means a broken read.
--   · get_stored_media_hosts() -- same six columns + measured_at, read from the snapshot (~1 buffer page).
--   · pg_cron rpc-stored-media-host-census, '24 7,19 * * *' UTC = 11:24 PM / 11:24 AM PT (minute 24 is one
--     of the least-booked; away from :00/:02 and the 3-5:30 AM PT IO window). 2x a day, against 96.
-- The route (same push) flags a snapshot older than 26 h, so a dead refresher cannot read as clean.
--
-- REVERT: SELECT cron.unschedule('rpc-stored-media-host-census');
--   DROP FUNCTION public.get_stored_media_hosts(); DROP FUNCTION public.refresh_stored_media_host_census();
--   re-apply get_stored_media_hosts from 20261204160108; DROP FUNCTION public.compute_stored_media_hosts();
--   DROP TABLE public.stored_media_host_census; and revert the route's age check.

DO $do$
BEGIN
  IF md5((SELECT prosrc FROM pg_proc WHERE oid = 'public.get_stored_media_hosts()'::regprocedure))
     IS DISTINCT FROM '92627884ed3c8335b39e8bc569528a82' THEN
    RAISE EXCEPTION 'get_stored_media_hosts is not the 20261204160108 body; re-read it before replacing';
  END IF;
END
$do$;

CREATE OR REPLACE FUNCTION public.compute_stored_media_hosts()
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

REVOKE EXECUTE ON FUNCTION public.compute_stored_media_hosts() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.compute_stored_media_hosts() TO service_role;

CREATE TABLE IF NOT EXISTS public.stored_media_host_census (
  src          text        NOT NULL,
  kind         text        NOT NULL,
  host         text,
  n            bigint      NOT NULL,
  n_plain_http bigint      NOT NULL,
  sample       text,
  measured_at  timestamptz NOT NULL
);
ALTER TABLE public.stored_media_host_census ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.stored_media_host_census FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.stored_media_host_census TO service_role;
COMMENT ON TABLE public.stored_media_host_census IS
  'Snapshot of compute_stored_media_hosts(), written by refresh_stored_media_host_census() (pg_cron 2x a day). Read via get_stored_media_hosts(). service_role only.';

CREATE OR REPLACE FUNCTION public.refresh_stored_media_host_census()
 RETURNS integer
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_at timestamptz := clock_timestamp();
  v_n  integer;
BEGIN
  INSERT INTO public.stored_media_host_census (src, kind, host, n, n_plain_http, sample, measured_at)
  SELECT c.src, c.kind, c.host, c.n, c.n_plain_http, c.sample, v_at
  FROM public.compute_stored_media_hosts() c;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  IF v_n = 0 THEN
    RAISE EXCEPTION 'refresh_stored_media_host_census: the census read zero rows; keeping the previous snapshot';
  END IF;
  DELETE FROM public.stored_media_host_census WHERE measured_at < v_at;
  RETURN v_n;
END
$function$;

REVOKE EXECUTE ON FUNCTION public.refresh_stored_media_host_census() FROM PUBLIC, anon, authenticated;

DROP FUNCTION public.get_stored_media_hosts();
CREATE FUNCTION public.get_stored_media_hosts()
 RETURNS TABLE(src text, kind text, host text, n bigint, n_plain_http bigint, sample text, measured_at timestamptz)
 LANGUAGE sql
 STABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT s.src, s.kind, s.host, s.n, s.n_plain_http, s.sample, s.measured_at
  FROM public.stored_media_host_census s
$function$;

REVOKE EXECUTE ON FUNCTION public.get_stored_media_hosts() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_stored_media_hosts() TO service_role;
COMMENT ON FUNCTION public.get_stored_media_hosts() IS
  'The stored media host census SNAPSHOT (stored_media_host_census, refreshed 2x a day by pg_cron), one row per (source column, host), with measured_at. /api/cron/data-integrity compares it with the CSP host list and flags a stale snapshot. service_role only.';

SELECT public.refresh_stored_media_host_census();

SELECT cron.schedule('rpc-stored-media-host-census', '24 7,19 * * *', 'SELECT public.refresh_stored_media_host_census()');

DO $do$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.stored_media_host_census) THEN
    RAISE EXCEPTION 'post-condition: the census snapshot is empty';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'rpc-stored-media-host-census' AND active) THEN
    RAISE EXCEPTION 'post-condition: pg_cron rpc-stored-media-host-census is not scheduled';
  END IF;
END
$do$;
