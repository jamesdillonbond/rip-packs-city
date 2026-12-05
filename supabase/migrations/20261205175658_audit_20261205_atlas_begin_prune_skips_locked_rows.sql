-- audit_20261205_atlas_begin_prune_skips_locked_rows
--
-- Claude Code (cloud, autonomous), written 2026-12-05 ~10:10 AM PT. Three functions, one line each:
-- atlas_disney_begin, atlas_resolve_username_begin, atlas_verify_listing_begin.
--
-- WHY. `pinnacle-catalog-floor-refresh` failed at 5:45 AM PT 12-05 with
-- `live listings: offset 2000: atlas SearchMarketplaceTransactions no response (atlas_disney_begin: deadlock detected)`.
-- Each of these dispatchers ends with `DELETE FROM atlas_ondemand_requests WHERE dispatched_at < now() - 1 day`.
-- A caller that dispatches several pages inside ONE transaction keeps the row locks of its earlier prunes;
-- a second transaction pruning a later (larger) set of expired rows meets them, and the two wait on each
-- other. The prune is housekeeping for a 1-day log (7,559 rows); losing a request to it is not.
-- WHAT. The prune deletes only expired rows nobody else holds (FOR UPDATE SKIP LOCKED, at most 1,000 per
-- call); a skipped row is pruned by the next call. Nothing else in the three bodies changes (the guards
-- below pin each body's md5 as read live at ~10:05 AM PT).
-- anon-exec: unchanged (atlas_disney_begin) — CREATE OR REPLACE of an existing fn; ACL preserved, has_function_privilege('anon') = false.
-- anon-exec: unchanged (atlas_resolve_username_begin) — CREATE OR REPLACE of an existing fn; ACL preserved, has_function_privilege('anon') = false.
-- anon-exec: unchanged (atlas_verify_listing_begin) — CREATE OR REPLACE of an existing fn; ACL preserved, has_function_privilege('anon') = false.
-- REVERT: re-apply each function's previous body: atlas_disney_begin from
--   20261119040000_audit_20261118_atlas_disney_begin_pinnacle_lanes_off_studio.sql; the other two from
--   20261109150000_audit_20261109_the_4xx_arm_attributes_the_dapper_ondemand_and_studio_lanes.sql
--   (each is this file's body with the old one-line DELETE).

DO $guard$
BEGIN
  IF (SELECT md5(prosrc) FROM pg_proc WHERE oid = 'public.atlas_disney_begin(text,jsonb)'::regprocedure)
       IS DISTINCT FROM '1c07e6ee021b486cfef7b4a8f26595c8'
  OR (SELECT md5(prosrc) FROM pg_proc WHERE oid = 'public.atlas_resolve_username_begin(text)'::regprocedure)
       IS DISTINCT FROM '7532ad7da56d64080ac48f6b78fd7c95'
  OR (SELECT md5(prosrc) FROM pg_proc WHERE oid = 'public.atlas_verify_listing_begin(text)'::regprocedure)
       IS DISTINCT FROM 'b54a366bf5419fa2097790152f58466d' THEN
    RAISE EXCEPTION 'an atlas_*_begin body is not the one this was written against; re-read it before replacing';
  END IF;
END $guard$;

CREATE OR REPLACE FUNCTION public.atlas_disney_begin(p_method text, p_body jsonb)
 RETURNS bigint
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE v_id bigint;
BEGIN
  IF p_method IS NULL OR p_method NOT IN (
       'EditionService/SearchEditions',
       'MarketplaceService/SearchMarketplaceTransactions',
       'NFTService/GetNFTs') THEN
    RAISE EXCEPTION 'atlas_disney_begin: method % is not allow-listed', p_method USING ERRCODE = '22023';
  END IF;
  IF p_body IS NULL OR jsonb_typeof(p_body) <> 'object' THEN
    RAISE EXCEPTION 'atlas_disney_begin: body must be a json object' USING ERRCODE = '22023';
  END IF;
  v_id := net.http_post(
    url := 'https://api.production.atlas.dapperlabs.com/public/atlas.v1.' || p_method,
    body := p_body || jsonb_build_object('product', 'disney'),
    headers := public.atlas_market_headers('disney'),
    timeout_milliseconds := 20000);
  INSERT INTO public.atlas_ondemand_requests (request_id, fn) VALUES (v_id, 'disney:' || p_method)
  ON CONFLICT (request_id) DO NOTHING;
  -- 2026-12-05: prune only rows no other transaction holds (a multi-page caller deadlocked here)
  DELETE FROM public.atlas_ondemand_requests WHERE ctid IN (
    SELECT ctid FROM public.atlas_ondemand_requests
    WHERE dispatched_at < now() - interval '1 day'
    LIMIT 1000 FOR UPDATE SKIP LOCKED);
  RETURN v_id;
END
$function$;

CREATE OR REPLACE FUNCTION public.atlas_resolve_username_begin(p_username text)
 RETURNS bigint
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE v_id bigint;
BEGIN
  IF p_username IS NULL OR length(trim(p_username)) = 0 OR length(p_username) > 64 THEN
    RAISE EXCEPTION 'bad_username' USING ERRCODE = '22023';
  END IF;
  v_id := net.http_post(
    url := 'https://api.production.atlas.dapperlabs.com/public/atlas.v1.ProfileService/SearchUserProfiles',
    body := jsonb_build_object('product', 'nba', 'username', trim(p_username)),
    headers := public.atlas_market_headers('nba'), timeout_milliseconds := 8000);
  -- 2026-11-09: recorded so check_edge_fn_http_failures() can attribute a challenge to this lane
  INSERT INTO public.atlas_ondemand_requests (request_id, fn) VALUES (v_id, 'resolve_username')
  ON CONFLICT (request_id) DO NOTHING;
  -- 2026-12-05: prune only rows no other transaction holds (a multi-page caller deadlocked here)
  DELETE FROM public.atlas_ondemand_requests WHERE ctid IN (
    SELECT ctid FROM public.atlas_ondemand_requests
    WHERE dispatched_at < now() - interval '1 day'
    LIMIT 1000 FOR UPDATE SKIP LOCKED);
  RETURN v_id;
END $function$;

CREATE OR REPLACE FUNCTION public.atlas_verify_listing_begin(p_nft_id text)
 RETURNS bigint
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE v_id bigint;
BEGIN
  IF p_nft_id IS NULL OR p_nft_id !~ '^[0-9]{1,12}$' THEN RAISE EXCEPTION 'bad_nft_id' USING ERRCODE = '22023'; END IF;
  v_id := net.http_post(
    url := 'https://api.production.atlas.dapperlabs.com/public/atlas.v1.MarketplaceService/SearchMarketplaceTransactions',
    body := jsonb_build_object('product', 'nba', 'nftId', p_nft_id, 'limit', 20),
    headers := public.atlas_market_headers('nba'), timeout_milliseconds := 8000);
  -- 2026-11-09: recorded so check_edge_fn_http_failures() can attribute a challenge to this lane
  INSERT INTO public.atlas_ondemand_requests (request_id, fn) VALUES (v_id, 'verify_listing')
  ON CONFLICT (request_id) DO NOTHING;
  -- 2026-12-05: prune only rows no other transaction holds (a multi-page caller deadlocked here)
  DELETE FROM public.atlas_ondemand_requests WHERE ctid IN (
    SELECT ctid FROM public.atlas_ondemand_requests
    WHERE dispatched_at < now() - interval '1 day'
    LIMIT 1000 FOR UPDATE SKIP LOCKED);
  RETURN v_id;
END $function$;
