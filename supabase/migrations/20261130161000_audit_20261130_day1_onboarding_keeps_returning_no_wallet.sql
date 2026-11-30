-- audit_20261130_day1_onboarding_keeps_returning_no_wallet
--
-- 2026-11-30 activity review (Trevor: "do all except 4-6", item 2). The 11-16 selector
-- dropped every account that came back on a second Pacific-time day ("they need no
-- nudge"). That is right for the 'wallet' segment and wrong for 'no_wallet': a member who
-- keeps coming back WITHOUT a wallet is the one the add-a-wallet email is for. Measured:
-- daniel.maltzman signed up 11-25 7:13 AM PT, opened /dashboard/packs 15 times over six
-- days, never saved a wallet, and was never sent the Day-1 email (back on 11-26 → out).
--
-- Change: one predicate. no_wallet accounts stay candidates for the whole 20–72 h window
-- whether or not they returned; wallet accounts keep the second-day exclusion. The route
-- still sends at most ONE Day-1 email per account ever (alert_deliveries dedup), so this
-- cannot repeat a send.
--
-- Base re-read live 2026-11-30 ~8:10 AM PT: md5(prosrc) aa8d10e20c4def0f590d70588ff07f54
-- = the 20261116143326 file's body. Revert: re-apply that file's CREATE OR REPLACE.
-- anon-exec: revoked (get_day1_onboarding_candidates) — REVOKE FROM PUBLIC, anon, authenticated below, service_role only.
CREATE OR REPLACE FUNCTION public.get_day1_onboarding_candidates(
  p_min_hours integer DEFAULT 20,
  p_max_hours integer DEFAULT 72
)
RETURNS TABLE(
  user_id uuid,
  email text,
  username text,
  segment text,
  fmv_usd numeric,
  moment_count bigint,
  hours_since_signup numeric
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
  WITH u AS (
    SELECT au.id, lower(au.email::text) AS email, au.created_at
    FROM auth.users au
    WHERE au.created_at <= now() - make_interval(hours => p_min_hours)
      AND au.created_at >= now() - make_interval(hours => p_max_hours)
      AND au.email IS NOT NULL
      AND au.email_confirmed_at IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM public.internal_accounts ia WHERE ia.user_id = au.id)
  ),
  w AS (
    SELECT sw.user_id,
           sum(greatest(0, coalesce(sw.cached_fmv_usd, 0) - coalesce(sw.cached_fmv_stale_usd, 0)))
             FILTER (WHERE sw.cache_updated_at IS NOT NULL) AS fmv_usd,
           sum(sw.cached_moment_count) FILTER (WHERE sw.cache_updated_at IS NOT NULL) AS moment_count,
           (array_agg(sw.username ORDER BY sw.pinned_at DESC NULLS LAST)
              FILTER (WHERE sw.username IS NOT NULL AND sw.username <> ''))[1] AS username
    FROM public.saved_wallets sw
    WHERE sw.user_id IN (SELECT id FROM u)
    GROUP BY sw.user_id
  ),
  d AS (
    SELECT ue.user_id,
           count(DISTINCT (ue.occurred_at AT TIME ZONE 'America/Los_Angeles')::date) AS days
    FROM public.usage_events ue
    WHERE ue.user_id IN (SELECT id FROM u)
      AND ue.occurred_at >= now() - make_interval(hours => p_max_hours + 24)
    GROUP BY ue.user_id
  )
  SELECT u.id,
         u.email,
         coalesce(w.username, nullif(up.username, ''), nullif(up.topshot_username, '')),
         CASE WHEN w.user_id IS NULL THEN 'no_wallet' ELSE 'wallet' END,
         CASE WHEN w.fmv_usd IS NULL THEN NULL ELSE round(w.fmv_usd, 2) END,
         w.moment_count,
         round(EXTRACT(EPOCH FROM (now() - u.created_at)) / 3600.0, 1)
  FROM u
  LEFT JOIN w ON w.user_id = u.id
  LEFT JOIN d ON d.user_id = u.id
  LEFT JOIN public.user_profiles up ON up.id = u.id
  WHERE w.user_id IS NULL OR coalesce(d.days, 0) < 2
  ORDER BY u.created_at ASC;
$function$;

REVOKE ALL ON FUNCTION public.get_day1_onboarding_candidates(integer, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_day1_onboarding_candidates(integer, integer) TO service_role;
