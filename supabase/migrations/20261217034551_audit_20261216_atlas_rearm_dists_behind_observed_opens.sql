-- audit_20261216_atlas_rearm_dists_behind_observed_opens
--
-- 2026-12-16 ~8:00 PM PT (claude.ai cloud chat; Trevor: "Do all you can ... Don't stop until you've
-- exhausted your capabilities").
--
-- FOUND while checking whether Atlas GetDistributionContentSummary would add anything to pack supply
-- (it would not: topshot_pack_supply_tick has read it into topshot_atlas_dists since 10-03).
-- pack_table_rows publishes the Atlas opened / unopened / depletion counts for a Top Shot pack unless the
-- opens RPC has watched (pack_supply_counter_checks.observed_opened, a floor) exceed Atlas's opened count;
-- then it publishes NULL. The floor is counted up to its own checked_at, once a day (12-16: 7:34 PM PT).
-- The Atlas summary is re-read daily at best (the lane runs ~1.3 h behind a ~2,100-a-day queue). So for
-- any pack still being opened the floor is newer than the Atlas read, runs ahead of it, and the page loses
-- its counts until the next ordinary re-read:
--   12-16 7:55 PM PT: 48 of 2,782 freshly-read Top Shot dists were in that state, and in all 48 the check
--   was newer than the Atlas read. They are the packs being opened now: Origins Standard (Atlas read 36 h
--   old, 1,240 opens behind), Origins Collector, Rare Air, Standard Forge, Rookie Debut Collector, the
--   three Trade Ticket packs. 38 of the 48 were behind by 1 % of the drop or less.
--   Dist 8940 (WNBA Finals Trade Ticket Pack): Atlas 8,238 opened at 2:46 PM PT, floor 8,249 at 7:34 PM PT,
--   and a direct Atlas read at 7:02 PM PT said 8,249. Nothing was contradicted; the read was old.
--
-- FIX, without touching the pinned tick or the view's refutation rule (the detector stays as strict as it
-- is; the stale read is what goes away): a half-hourly re-arm, same pattern as
-- rearm_atlas_dists_minted_after_empty_read (20261112031831). A Top Shot Atlas row whose opened count is
-- below a floor counted AFTER its summary was read, and which is parked into the future, is made due ahead
-- of the ordinary queue. Once re-read, the summary is newer than the check, so the row is not a candidate
-- again until the next daily check: at most ONE extra summary read per dist per day (plus an editions
-- re-pass when its tier counts moved, which the daily read would have fetched anyway). On 12-16 that is 48
-- of the lane's ~2,880 daily request slots.
--   A dist whose Atlas count is still below the floor after the re-read is a real contradiction; the view
--   keeps publishing NULL for it and this function leaves it alone until the next check.
--
-- Minutes 25 and 55: the two quietest of the hour over the previous 6 h (203 s and 194 s of cron work),
-- off the banned anchors (0, 1, 20, 21, 40, 41).
--
-- WATCH: pipeline_runs 'atlas-rearm-behind-opens' extra.behind should fall from 48 to single digits within
-- ~1 h of each daily counter check and extra.rearmed should be 0 on most runs. FALSIFIER: extra.behind
-- stays where it was after the re-armed rows show a newer summary_fetched_at, which would mean Atlas
-- really under-counts opens on those dists and the NULLs were right.
--
-- anon-exec: revoked (rearm_atlas_dists_behind_observed_opens) — new fn; pg_cron (postgres) only.
--
-- Revert: SELECT cron.unschedule('rpc-atlas-rearm-behind-opens');
--         DROP FUNCTION public.rearm_atlas_dists_behind_observed_opens(integer);
--         UPDATE public.pipeline_cadence_watchlist SET is_active = false WHERE pipeline = 'atlas-rearm-behind-opens';

CREATE OR REPLACE FUNCTION public.rearm_atlas_dists_behind_observed_opens(p_limit integer DEFAULT 40)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
SET statement_timeout TO '30s'
AS $function$
DECLARE
  v_ids    text[];
  v_behind integer;
  v_extra  jsonb;
BEGIN
  WITH behind AS (
    SELECT a.dist_id, a.summary_fetched_at, a.next_due_at,
           c.observed_opened - (a.total_pack_count - a.unopened_count) AS opens_behind
      FROM public.topshot_atlas_dists a
      JOIN public.pack_supply_counter_checks c
        ON c.collection_id = '95f28a17-224a-4025-96ad-adf8a4c63bfd'
       AND c.dist_id = a.dist_id
     WHERE a.total_pack_count > 0
       AND a.unopened_count BETWEEN 0 AND a.total_pack_count
       AND a.summary_fetched_at IS NOT NULL
       AND c.checked_at > a.summary_fetched_at
       AND c.observed_opened > (a.total_pack_count - a.unopened_count)
  ), cand AS (
    SELECT b.dist_id, b.summary_fetched_at
      FROM behind b
     WHERE b.next_due_at > now()
     ORDER BY b.opens_behind DESC, b.dist_id
     LIMIT greatest(1, least(coalesce(p_limit, 40), 200))
  ), upd AS (
    UPDATE public.topshot_atlas_dists a
       SET next_due_at = least(c.summary_fetched_at, now() - interval '12 hours')
      FROM cand c
     WHERE a.dist_id = c.dist_id
    RETURNING a.dist_id
  )
  SELECT (SELECT array_agg(u.dist_id ORDER BY u.dist_id) FROM upd u),
         (SELECT count(*) FROM behind)
    INTO v_ids, v_behind;

  v_extra := jsonb_build_object('rearmed', coalesce(cardinality(v_ids), 0),
                                'behind', v_behind,
                                'dist_ids', coalesce(to_jsonb(v_ids), '[]'::jsonb));
  PERFORM public.log_pipeline_run('atlas-rearm-behind-opens', true, v_extra);
  RETURN jsonb_build_object('ok', true) || v_extra;
END
$function$;

REVOKE EXECUTE ON FUNCTION public.rearm_atlas_dists_behind_observed_opens(integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rearm_atlas_dists_behind_observed_opens(integer) TO postgres, service_role;

SELECT cron.schedule('rpc-atlas-rearm-behind-opens', '25,55 * * * *',
  $cron$SELECT public.rearm_atlas_dists_behind_observed_opens(40)$cron$);

INSERT INTO public.pipeline_cadence_watchlist (pipeline, max_silent_minutes, severity, notes, is_active, max_minutes_without_success)
VALUES ('atlas-rearm-behind-opens', 120, 'info',
        'pg_cron rpc-atlas-rearm-behind-opens (25,55 * * * *) since 2026-12-16. Makes a Top Shot Atlas pack summary due again when RPC has watched more opens than it counted, after it was read (rearm_atlas_dists_behind_observed_opens); logs every run. Silence = 4 missed runs. extra.behind is the number of packs whose page is without counts for that reason.',
        true, 360)
ON CONFLICT (pipeline) DO NOTHING;
