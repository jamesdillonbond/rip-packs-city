-- audit_20261206_mfl_age_band_helpers_search_path_exempt_by_named_claim — 2026-12-06 5:58 PM PT (Claude cloud session).
--
-- THE DRIFT: public.check_function_search_path_drift() reported 2 rows since 20261206234516 (MFL risers / age comps,
-- 12-06 4:09 PM PT): mfl_age_at_mint_band(integer) and mfl_current_age_band(integer), SQL functions with no
-- search_path pin. They are per-row helpers (one CASE on the argument, no table, no operator lookup beyond int <=),
-- called inside get_mfl_listing_board_v2, get_mfl_fresh_age_ladder and mfl_refresh_age_multipliers. A SET clause
-- would stop them inlining (the recent_low_usd measurement: 27-36 ms -> 366-375 ms over 61k rows), so the pin is the
-- wrong fix. The check's curated exemption (20261026001535) is: an SQL function carrying a
-- 'search_path-exempt (inlined SQL helper):' comment that anon and authenticated cannot execute.
--
-- MEASURED before changing the grant: every caller is SECURITY INVOKER and executable by postgres + service_role
-- only; no app/lib/script/edge code calls either helper by RPC (lib/flow-items/read.ts carries pure TS mirrors).
-- So the anon/authenticated EXECUTE that 20261206234516 granted reaches no live path.
--
-- anon-exec: revoked (mfl_age_at_mint_band) — no anon caller; its callers run as service_role, granted below.
-- anon-exec: revoked (mfl_current_age_band) — same.
--
-- REVERT: GRANT EXECUTE ON FUNCTION public.mfl_age_at_mint_band(integer), public.mfl_current_age_band(integer)
--         TO PUBLIC, anon, authenticated; COMMENT ON FUNCTION ... IS NULL (both).

SET LOCAL lock_timeout = '3s';

REVOKE EXECUTE ON FUNCTION public.mfl_age_at_mint_band(integer) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.mfl_current_age_band(integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.mfl_age_at_mint_band(integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.mfl_current_age_band(integer) TO service_role;

COMMENT ON FUNCTION public.mfl_age_at_mint_band(integer) IS
  'search_path-exempt (inlined SQL helper): called per row inside SECURITY INVOKER MFL readers run as service_role (get_mfl_listing_board_v2, get_mfl_fresh_age_ladder); EXECUTE revoked from PUBLIC/anon/authenticated; body is one CASE on its integer argument. A SET search_path clause would stop inlining (20261026001535).';
COMMENT ON FUNCTION public.mfl_current_age_band(integer) IS
  'search_path-exempt (inlined SQL helper): called per row inside SECURITY INVOKER MFL readers run as service_role (get_mfl_listing_board_v2, mfl_refresh_age_multipliers); EXECUTE revoked from PUBLIC/anon/authenticated; body is one CASE on its integer argument. A SET search_path clause would stop inlining (20261026001535).';

DO $post$
BEGIN
  IF EXISTS (
    SELECT 1 FROM jsonb_array_elements(COALESCE(public.check_function_search_path_drift(), '[]'::jsonb)) r
     WHERE r->>'object_name' IN ('mfl_age_at_mint_band(integer)', 'mfl_current_age_band(integer)')
  ) THEN
    RAISE EXCEPTION 'post: an MFL age-band helper is still reported by check_function_search_path_drift';
  END IF;
  IF NOT has_function_privilege('service_role', 'public.mfl_age_at_mint_band(integer)', 'EXECUTE')
     OR NOT has_function_privilege('service_role', 'public.mfl_current_age_band(integer)', 'EXECUTE') THEN
    RAISE EXCEPTION 'post: service_role lost EXECUTE on an MFL age-band helper';
  END IF;
END
$post$;
