-- The pack page's "Observed pack lifecycle" section failed on big Top Shot packs, mostly in the evening and overnight
-- (8 pages in the 23 h to 8:31 AM PT 12-31, all between 6:29 PM and 3:22 AM PT; the database took 5.2 to 15.5 s against
-- the page's 5 s limit). get_pack_lifecycle_row reads every open of the pack from an index. That is a few hundred blocks
-- after pack_rips is vacuumed (3:37 AM PT daily), but the re-valuing jobs rewrite opens all day and each rewritten open
-- sends the read to the table: 745 to 1,600 such visits on the packs that failed, five hours after the 12-31 vacuum, and
-- 3,277 on dist 1507 on 12-26. A pack page is opened about once a day, so those blocks come from disk.
--   * The answer of a Top Shot pack with 2,000 observed opens or more (117 of 2,725) is now STORED, by a job at minutes 1
--     and 25, up to 15 packs a run, each at least every six hours or so.
--   * get_pack_lifecycle_page(dist) returns the stored answer while it is under twelve hours old, with stored_at; anything
--     else is get_pack_lifecycle_row computed for the request, stored_at null. The page says when a stored answer was counted.
-- get_pack_lifecycle_row itself is not touched. If the job stops, reads go back to it after twelve hours.
-- WHAT CAN LAG for those packs: the section's counts and values, by six hours in normal running.
-- anon-exec: revoked (get_pack_lifecycle_page) — new function; revoked FROM PUBLIC, anon, authenticated below.
-- anon-exec: revoked (refresh_topshot_pack_lifecycle_stored) — new function; revoked FROM PUBLIC, anon, authenticated below.
-- Revert: point lib/pack-dist/fetchers.ts back at get_pack_lifecycle_row, then
--         SELECT cron.unschedule('rpc-topshot-pack-lifecycle-stored');
--         DELETE FROM public.pipeline_cadence_watchlist WHERE pipeline = 'topshot-pack-lifecycle-stored';
--         DROP FUNCTION public.get_pack_lifecycle_page(text), public.refresh_topshot_pack_lifecycle_stored(integer, integer);
--         DROP TABLE public.topshot_pack_lifecycle_stored;

CREATE TABLE public.topshot_pack_lifecycle_stored (
  dist_id                     text PRIMARY KEY,
  packs_opened                bigint,
  packs_opened_confirmed      bigint,
  packs_opened_inferred       bigint,
  packs_sealed_observed       bigint,
  moments_pulled              numeric,
  realized_pull_value_usd     numeric,
  avg_realized_value_per_pack numeric,
  observed_depletion_pct      numeric,
  computed_at                 timestamptz NOT NULL
);
ALTER TABLE public.topshot_pack_lifecycle_stored ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.topshot_pack_lifecycle_stored FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.topshot_pack_lifecycle_stored TO service_role;
COMMENT ON TABLE public.topshot_pack_lifecycle_stored IS
  'get_pack_lifecycle_row answers for Top Shot packs with 2,000 observed opens or more, whose live read can pass the pack page''s 5 s limit. Written only by refresh_topshot_pack_lifecycle_stored() (pg_cron rpc-topshot-pack-lifecycle-stored). Read only by get_pack_lifecycle_page.';

CREATE OR REPLACE FUNCTION public.refresh_topshot_pack_lifecycle_stored(p_max integer DEFAULT 15, p_budget_seconds integer DEFAULT 45)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE
  v_started timestamptz := clock_timestamp();
  v_dist    text;
  v_written integer := 0;
  v_due     integer;
BEGIN
  -- Due: a pack with 2,000 observed opens or more, never stored or stored over 5 h 40 min ago (so that with runs 24 and
  -- 36 minutes apart its turn comes within about six hours).
  SELECT count(*)::int INTO v_due
    FROM pack_observed_values o LEFT JOIN topshot_pack_lifecycle_stored s ON s.dist_id = o.dist_id
   WHERE o.collection_id = '95f28a17-224a-4025-96ad-adf8a4c63bfd' AND o.n_opened >= 2000
     AND (s.dist_id IS NULL OR s.computed_at < now() - interval '340 minutes');

  FOR v_dist IN
    SELECT o.dist_id
      FROM pack_observed_values o LEFT JOIN topshot_pack_lifecycle_stored s ON s.dist_id = o.dist_id
     WHERE o.collection_id = '95f28a17-224a-4025-96ad-adf8a4c63bfd' AND o.n_opened >= 2000
       AND (s.dist_id IS NULL OR s.computed_at < now() - interval '340 minutes')
     ORDER BY s.computed_at NULLS FIRST, o.dist_id
     LIMIT greatest(1, least(coalesce(p_max, 15), 200))
  LOOP
    -- A kill undoes the whole run, so no new pack is started once the budget is spent.
    EXIT WHEN clock_timestamp() - v_started >= make_interval(secs => coalesce(p_budget_seconds, 45));
    INSERT INTO topshot_pack_lifecycle_stored AS t
      (dist_id, packs_opened, packs_opened_confirmed, packs_opened_inferred, packs_sealed_observed, moments_pulled,
       realized_pull_value_usd, avg_realized_value_per_pack, observed_depletion_pct, computed_at)
    SELECT v_dist, l.packs_opened, l.packs_opened_confirmed, l.packs_opened_inferred, l.packs_sealed_observed, l.moments_pulled,
           l.realized_pull_value_usd, l.avg_realized_value_per_pack, l.observed_depletion_pct, clock_timestamp()
      FROM get_pack_lifecycle_row(v_dist) l
    ON CONFLICT (dist_id) DO UPDATE SET
      packs_opened = excluded.packs_opened, packs_opened_confirmed = excluded.packs_opened_confirmed,
      packs_opened_inferred = excluded.packs_opened_inferred, packs_sealed_observed = excluded.packs_sealed_observed,
      moments_pulled = excluded.moments_pulled, realized_pull_value_usd = excluded.realized_pull_value_usd,
      avg_realized_value_per_pack = excluded.avg_realized_value_per_pack,
      observed_depletion_pct = excluded.observed_depletion_pct, computed_at = excluded.computed_at;
    v_written := v_written + 1;
  END LOOP;

  RETURN jsonb_build_object('ok', true, 'written', v_written, 'due', v_due,
    'compute_ms', (extract(epoch FROM clock_timestamp() - v_started) * 1000)::integer);
EXCEPTION WHEN query_canceled OR OTHERS THEN
  -- query_canceled is named: OTHERS alone does not catch a statement-timeout kill (57014). Everything above is undone.
  RETURN jsonb_build_object('ok', false, 'written', 0, 'error', SQLERRM, 'sqlstate', SQLSTATE);
END
$function$;

REVOKE EXECUTE ON FUNCTION public.refresh_topshot_pack_lifecycle_stored(integer, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.refresh_topshot_pack_lifecycle_stored(integer, integer) TO postgres;

CREATE OR REPLACE FUNCTION public.get_pack_lifecycle_page(p_dist_id text)
RETURNS TABLE(packs_opened bigint, packs_opened_confirmed bigint, packs_opened_inferred bigint, packs_sealed_observed bigint, moments_pulled numeric, realized_pull_value_usd numeric, avg_realized_value_per_pack numeric, observed_depletion_pct numeric, stored_at timestamptz)
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
  WITH st AS MATERIALIZED (
    SELECT s.* FROM topshot_pack_lifecycle_stored s
     WHERE s.dist_id = p_dist_id AND s.computed_at >= now() - interval '12 hours'
  )
  SELECT st.packs_opened, st.packs_opened_confirmed, st.packs_opened_inferred, st.packs_sealed_observed, st.moments_pulled,
         st.realized_pull_value_usd, st.avg_realized_value_per_pack, st.observed_depletion_pct, st.computed_at
    FROM st
  UNION ALL
  -- stored_at null = computed for this request. Not run at all when a stored answer stands in.
  SELECT l.packs_opened, l.packs_opened_confirmed, l.packs_opened_inferred, l.packs_sealed_observed, l.moments_pulled,
         l.realized_pull_value_usd, l.avg_realized_value_per_pack, l.observed_depletion_pct, NULL::timestamptz
    FROM get_pack_lifecycle_row(p_dist_id) l
   WHERE NOT EXISTS (SELECT 1 FROM st)
$function$;

REVOKE EXECUTE ON FUNCTION public.get_pack_lifecycle_page(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_pack_lifecycle_page(text) TO postgres, service_role;

SELECT cron.schedule('rpc-topshot-pack-lifecycle-stored', '1,25 * * * *',
  $c$SELECT public.log_pipeline_run('topshot-pack-lifecycle-stored', now(), (x.r->>'due')::int, (x.r->>'written')::int, 0, (x.r->>'ok')::boolean, x.r->>'error', NULL, NULL, NULL, x.r || jsonb_build_object('via', 'pg_cron')) FROM (SELECT public.refresh_topshot_pack_lifecycle_stored() AS r) x$c$);

INSERT INTO public.pipeline_cadence_watchlist (pipeline, max_silent_minutes, severity, notes, is_active, max_minutes_without_success)
SELECT 'topshot-pack-lifecycle-stored', 150, 'info',
       'pg_cron rpc-topshot-pack-lifecycle-stored (minutes 1 and 25) since 2026-12-31. Stores the pack page lifecycle answer of Top Shot packs with 2,000 observed opens or more. A run with nothing due writes 0 and is ok. If it stops, get_pack_lifecycle_page goes back to the live read after twelve hours, which can pass the page''s 5 s limit for the largest packs.',
       true, 300
 WHERE NOT EXISTS (SELECT 1 FROM public.pipeline_cadence_watchlist k WHERE k.pipeline = 'topshot-pack-lifecycle-stored');
