-- 2026-12-06 (Cowork cloud, Panini audit pass; Trevor: "Connect to the repo and do all you can") — the list behind
-- the Panini "recently sold" second walker.
--
-- The scheduled walk prices 8.4-10.2k editions a day against a 62,099-edition catalogue: a ~6.5-day pass, so a
-- sale reaches RPC a median 80-145 hours after it happened. 11,031 editions had a sale in the last 30 days. The
-- runner can already start a second process beside a scheduled run (scripts/panini-focus-child.mjs, built 11-22
-- for the NWSL catch-up); this function lets the ingest route hand that child the recently sold editions instead.
--
-- One jsonb array, not a set: PostgREST clamps a set-returning function at 1,000 rows. The route keeps the
-- editions last seen 36-120 hours ago (younger ones need no walk; older ones are the scheduled walk's next
-- targets, so the two processes do not walk the same card). Measured at apply: 11,031 sold in 30 days, 5,359 in
-- that window, 371 kB.
--
-- anon-exec: revoked (panini_recently_sold_pskus) — new fn; REVOKE FROM PUBLIC, anon, authenticated below; service_role granted.
--
-- Revert: set Vercel env PANINI_HOT_WALK=0 and redeploy (the route then never asks), or
-- DROP FUNCTION public.panini_recently_sold_pskus(integer) after reverting the route.

CREATE OR REPLACE FUNCTION public.panini_recently_sold_pskus(p_days integer DEFAULT 30)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT COALESCE(jsonb_agg(q.x), '[]'::jsonb)
    FROM (SELECT DISTINCT s.edition_external_id AS x
            FROM panini_sales s
           WHERE s.sold_at > now() - make_interval(days => LEAST(GREATEST(COALESCE(p_days, 30), 1), 90))
             AND s.amount_usd > 0) q
$function$;

REVOKE EXECUTE ON FUNCTION public.panini_recently_sold_pskus(integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.panini_recently_sold_pskus(integer) TO service_role;

COMMENT ON FUNCTION public.panini_recently_sold_pskus(integer) IS
  'Panini editions (external_id) with a recorded sale in the last p_days days (1-90), as one jsonb array. Feeds the recently-sold second walker: /api/cron/panini-ingest GET keeps those last seen 36-120 h ago (2026-12-06).';
