-- anon-exec: thin_pack_ev_history_window — REVOKE ALL FROM PUBLIC, anon, authenticated below; service_role + postgres only (same ACL as thin_pack_ev_history_chunk).
-- anon-exec: thin_pack_ev_history_all — pre-existing procedure ACL (postgres + service_role, 20261116014326); CREATE OR REPLACE preserves it; body change only.
--
-- WHY (2026-12-21 ~10:45 AM PT, Claude Code cloud). pg_cron 889 `rpc-pack-ev-history-thin` failed at its
-- 120 s cap AGAIN at 1:01 AM PT 12-21, after 20261220180010 cut it to a 1-day window twice daily. That fix
-- priced only the per-chunk DISTINCT step ("0.5 s cold, 962 buffers") and never step 2. Measured 12-21:
-- a 1-day window is ~3,964 listings = 20 chunks; EACH chunk is ~1.2k buffers (DISTINCT walks every
-- snapshot its 200 listings ever had, across all time, on idx_pack_ev_history_listing_time) plus ~7.6k
-- buffers for step 2 (the same listing-ordered index walk plus one random heap fetch per row) — ~5.6k of
-- them COLD READS per chunk, ~112k a run. At 0.36 ms/read that is ~40 s; at the 2–3 ms/read of a night
-- IO spell it is ~280 s, past the cap. The 1:01 PM PT run passes (19 s); the 1:01 AM one does not.
--
-- FIX. One pass over the window through idx_pack_ev_history_snapshotted_at_desc: the same w → x → d
-- statement with the listing-range predicate dropped. Measured on the live window: ~7k buffers / 3.2k
-- reads / 2.4 s for all 124,910 slice rows, against ~175k buffers / ~112k reads for the 20 chunks.
-- Same thinning rule, byte-for-byte: lag/lead are PARTITION BY pack_listing_id, so a listing's rows see
-- the same neighbours whether processed alone or with the others; the chunks skip only listings with NO
-- row in [since, before), which have nothing to delete. PROVED, not argued (12-21, read-only, temp tables):
-- the delete-id sets of the two forms are EXCEPT-identical in both directions on two live 4-hour windows
-- (5,171 = 5,171 and 4,568 = 4,568, 12 chunks each, 0 / 0 differences).
-- Delete volume per run is ~4k–74k rows (pipeline_runs 12-18..12-20) on an append-only table: one
-- statement is fine, and a run that dies now rolls back whole rather than half-thinned (the next run,
-- 12 h later, re-covers the window, as before).
-- thin_pack_ev_history_chunk is left in place, unused (revert path).
--
-- VERIFY: the next 889 run (1:01 PM PT 12-21) — `pipeline_runs` 'pack-ev-history-thin' ok=true with
-- extra.batches = 1, extra.mode = 'one_pass'; cron.job_run_details 889 succeeded.
--
-- REVERT: re-apply thin_pack_ev_history_all from 20261116014326 (the chunk loop), then
--   DROP FUNCTION public.thin_pack_ev_history_window(timestamptz, timestamptz, boolean);

DO $do$
BEGIN
  IF md5((SELECT prosrc FROM pg_proc
          WHERE oid = 'public.thin_pack_ev_history_all(timestamptz,timestamptz,boolean,integer)'::regprocedure))
     IS DISTINCT FROM '25847eb7f1703b08b93e194041aec11a' THEN
    RAISE EXCEPTION 'thin_pack_ev_history_all is not the 20261116014326 body; re-read it before replacing';
  END IF;
END
$do$;

CREATE OR REPLACE FUNCTION public.thin_pack_ev_history_window(
  p_since timestamptz,
  p_before timestamptz,
  p_record boolean DEFAULT false
)
 RETURNS integer
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
DECLARE
  v_deleted integer := 0;
BEGIN
  IF p_before > now() - interval '7 days' THEN
    RAISE EXCEPTION 'thin_pack_ev_history_window: cutoff % is newer than 7 days', p_before;
  END IF;

  WITH w AS (
    SELECT h.id, h.pack_listing_id, h.snapshotted_at,
      md5(row(h.collection_id, h.dist_id, h.pack_name, h.pack_price, h.gross_ev, h.pack_ev,
              h.is_positive_ev, h.value_ratio, h.fmv_coverage_pct, h.edition_count,
              h.total_unopened, h.depletion_pct, h.primary_price, h.secondary_ask,
              h.price_source, h.primary_available, h.secondary_available, h.typical_ev)::text) AS v
    FROM public.pack_ev_history h
    -- Only a slice around the cutoff. A row whose neighbour falls outside it gets a
    -- NULL lag/lead and is KEPT, so a narrow slice can only under-delete.
    WHERE h.snapshotted_at >= p_since
      AND h.snapshotted_at <  p_before + interval '2 days'
  ), x AS (
    SELECT id, pack_listing_id, snapshotted_at, v,
           lag(v)  OVER p AS pv,
           lead(v) OVER p AS nv
    FROM w
    WINDOW p AS (PARTITION BY pack_listing_id ORDER BY snapshotted_at, id)
  ), d AS (
    DELETE FROM public.pack_ev_history h
    USING x
    WHERE h.id = x.id
      AND x.snapshotted_at < p_before
      AND x.v = x.pv AND x.v = x.nv
    RETURNING h.id, h.pack_listing_id, h.snapshotted_at
  ), b AS (
    INSERT INTO public.audit_20261115_pack_ev_history_thinned (id, pack_listing_id, snapshotted_at)
    SELECT id, pack_listing_id, snapshotted_at FROM d WHERE p_record
    RETURNING 1
  )
  SELECT count(*) INTO v_deleted FROM d;

  RETURN v_deleted;
END
$function$;

REVOKE ALL ON FUNCTION public.thin_pack_ev_history_window(timestamptz, timestamptz, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.thin_pack_ev_history_window(timestamptz, timestamptz, boolean) TO service_role;

CREATE OR REPLACE PROCEDURE public.thin_pack_ev_history_all(
  IN p_since timestamp with time zone,
  IN p_before timestamp with time zone,
  IN p_record boolean DEFAULT false,
  IN p_listings integer DEFAULT 200
)
 LANGUAGE plpgsql
AS $procedure$
DECLARE
  v_started timestamptz := clock_timestamp();
  v_total   integer := 0;
BEGIN
  PERFORM public.log_pipeline_run('pack-ev-history-thin-heartbeat', true,
    jsonb_build_object('since', p_since, 'before', p_before, 'record', p_record));
  COMMIT;
  -- 2026-12-21: ONE pass over the window (thin_pack_ev_history_window), not 200-listing chunks:
  -- the chunk loop cost ~25x the buffers and broke the 120 s cap under night IO. p_listings is
  -- kept for the signature (job 889's command passes it) and ignored.
  v_total := public.thin_pack_ev_history_window(p_since, p_before, p_record);
  PERFORM public.log_pipeline_run('pack-ev-history-thin', v_started, v_total, v_total, 0, true, NULL,
    NULL, NULL, NULL,
    jsonb_build_object('since', p_since, 'before', p_before, 'record', p_record, 'batches', 1,
                       'mode', 'one_pass',
                       'seconds', round(extract(epoch FROM clock_timestamp() - v_started))));
  COMMIT;
  -- No EXCEPTION block: COMMIT is not allowed inside one. A run that dies leaves a
  -- heartbeat with no completion row, which is how a kill is read here.
END
$procedure$;
