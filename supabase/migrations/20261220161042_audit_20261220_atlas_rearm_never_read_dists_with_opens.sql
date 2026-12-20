-- audit_20261220_atlas_rearm_never_read_dists_with_opens
--
-- 2026-12-20 ~8:15 AM PT (claude.ai chat, Trevor: "Keep going and working through anything unresolved
-- from this thread"; the thread researched Top Shot's Forge packs and Trade Tickets on 12-18).
--
-- FOUND: Gold / Silver / Star Forge (dists 9048 / 9049 / 9050) and "Trade Ticket Pack" (9015) never got
-- an Atlas summary, so RPC had no tier counts, no pool and no pack EV for them while 800 / 293 / 33 / 202
-- of them were opened (pack_supply_counter_checks.observed_opened, 12-20 7:34 AM PT).
--   Cause: their first GetDistributionContentSummary read was 12-14 ~9:54 AM–1:55 PM PT, BEFORE the drop
--   went live; Atlas answered 404 "distribution not found". topshot_pack_supply_tick's 12-21-11 "GONE"
--   rule parks a 404'd summary 30 days when the dist is disabled, OR HAS NO listed_at, or was last listed
--   48 h ago -- a not-yet-listed NEW drop matched "no listed_at" and was parked to 2027-01-11/13.
--   The 12-16 safety net (rearm_atlas_dists_behind_observed_opens) re-arms a parked dist whose opens run
--   ahead of Atlas, but only when summary_fetched_at IS NOT NULL -- a never-read dist was invisible to it.
--   Probe 12-20 8:12 AM PT: the same POST for 9049 now returns 200 (397 unopened of 1,200).
--
-- FIX (the pinned tick is NOT touched): the re-arm also takes a parked Top Shot dist that has NEVER been
-- read and that RPC has watched being opened (observed_opened > 0). Opens prove the drop exists, so a
-- 404 park on it is stale. It is made due once (next_due_at = now() - 12 h); a read sets
-- summary_fetched_at and the row leaves this arm for good. If Atlas still 404s a LISTED dist, the tick
-- counts it as a failed request (its own rule) and parks it again; then the arm re-arms it at most twice
-- an hour -- the 'never_read' count in extra makes that visible (expect 0 after one tick).
--
-- WATCH: pipeline_runs 'atlas-rearm-behind-opens' extra.never_read = 4 on the first run, then 0; and
-- topshot_atlas_dists summary_fetched_at set for 9015/9048/9049/9050 within ~1 h, pack_table_rows.gross_ev
-- for the three Forge packs once their editions pass finishes. FALSIFIER: never_read stays > 0 for 2 h
-- (Atlas really 404s a live drop -- then read topshot_atlas_pack_requests.error for the dist).
--
-- anon-exec: unchanged (revoked in 20261217034551; grants re-stated below).
--
-- Revert: re-apply the body in 20261217034551_audit_20261216_atlas_rearm_dists_behind_observed_opens.sql
--         (CREATE OR REPLACE only; schedule and watchlist row are unchanged).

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
  v_never  integer;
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
  ), never_read AS (
    -- 2026-12-20: a dist parked before its first successful read (e.g. a pre-launch 404) that RPC has
    -- watched being opened. Ranked ahead of 'behind' rows: it has no counts at all.
    SELECT a.dist_id, now() AS summary_fetched_at, a.next_due_at,
           c.observed_opened AS opens_behind
      FROM public.topshot_atlas_dists a
      JOIN public.pack_supply_counter_checks c
        ON c.collection_id = '95f28a17-224a-4025-96ad-adf8a4c63bfd'
       AND c.dist_id = a.dist_id
     WHERE a.summary_fetched_at IS NULL
       AND c.observed_opened > 0
  ), cand AS (
    SELECT x.dist_id, x.summary_fetched_at
      FROM (SELECT b.*, 1 AS arm FROM behind b UNION ALL SELECT n.*, 0 AS arm FROM never_read n) x
     WHERE x.next_due_at > now()
     ORDER BY x.arm, x.opens_behind DESC, x.dist_id
     LIMIT greatest(1, least(coalesce(p_limit, 40), 200))
  ), upd AS (
    UPDATE public.topshot_atlas_dists a
       SET next_due_at = least(c.summary_fetched_at, now() - interval '12 hours')
      FROM cand c
     WHERE a.dist_id = c.dist_id
    RETURNING a.dist_id
  )
  SELECT (SELECT array_agg(u.dist_id ORDER BY u.dist_id) FROM upd u),
         (SELECT count(*) FROM behind),
         (SELECT count(*) FROM never_read)
    INTO v_ids, v_behind, v_never;

  v_extra := jsonb_build_object('rearmed', coalesce(cardinality(v_ids), 0),
                                'behind', v_behind,
                                'never_read', v_never,
                                'dist_ids', coalesce(to_jsonb(v_ids), '[]'::jsonb));
  PERFORM public.log_pipeline_run('atlas-rearm-behind-opens', true, v_extra);
  RETURN jsonb_build_object('ok', true) || v_extra;
END
$function$;

REVOKE EXECUTE ON FUNCTION public.rearm_atlas_dists_behind_observed_opens(integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rearm_atlas_dists_behind_observed_opens(integer) TO postgres, service_role;
