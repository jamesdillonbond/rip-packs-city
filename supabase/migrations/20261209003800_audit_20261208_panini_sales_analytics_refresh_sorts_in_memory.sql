-- audit_20261208_panini_sales_analytics_refresh_sorts_in_memory
-- anon-exec: refresh_panini_sales_analytics — pre-existing hardened ACL (postgres, service_role, cron_heavy; no anon/authenticated); CREATE OR REPLACE preserves it, this migration changes only the function body.
SET LOCAL lock_timeout = '5s';
--
-- WHY (measured 2026-12-08 ~4:45 PM PT, Claude Code local): job 984 (`2,32 * * * *`, cron_heavy) is the other
-- long cron_heavy refresh the 12-08 overnight handoff named (item 10). It runs 18-38 s every 30 min to rebuild a
-- snapshot only it writes (the Analytics tab reads panini_sales_analytics_cached). EXPLAIN (ANALYZE, BUFFERS) of
-- panini_sales_analytics(30)'s body, same minute, at the server's work_mem (12MB):
--   shared hit=257,526 read=9,455 · temp read=32,212 written=25,094 (~200 MB written to disk per call)
-- The temp is serial_premium: an all-time pass over 1.16M sales sorted twice — Sort Method: external merge,
-- Disk: 57 MB and 51 MB. At work_mem 64MB it still spills (temp 21.7k/21.7k); at 128MB and 256MB: temp 0, shared
-- 266,966 (unchanged). 48 ticks a day x ~25k temp blocks written = ~1.2M blocks (~9.6 GB) of temp IO a day removed.
--
-- WHAT: set work_mem to 192MB (128MB measured sufficient at 1.16M rows; headroom for growth) for the
-- panini_sales_analytics(30) call ONLY, via set_config(..., true), restored right after — the pattern
-- 20261208150229 uses for refresh_mv_pack_ev_latest. Output is unchanged: same query, same plan shape, the sorts
-- run in memory instead of on disk. Not a function-level SET clause (a SET clause would also apply to the upsert
-- and log call, and is avoided on this estate's committing routines).
--
-- VERIFY: pg_stat_statements for `SELECT public.refresh_panini_sales_analytics()` — temp_blks_written per call over
-- the next PRODUCTION ticks must fall from ~17-25k to ~0. Read the next production row, not a probe. Falsifier:
-- temp/call unchanged means the call did not run under the setting — revert.
--
-- REVERT: re-apply the body from 20261010171045_audit_20261010_panini_sales_analytics_reads_a_precomputed_payload.sql
--         (identical but for the v_mem / set_config lines and the comment).

CREATE OR REPLACE FUNCTION public.refresh_panini_sales_analytics()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_started  timestamptz := clock_timestamp();
  v_payload  jsonb;
  v_ms       integer;
  v_mem      text;
BEGIN
  -- 2026-12-08: serial_premium sorts all 1.16M sales twice; at the 12MB default both sorts spill
  -- (~25k temp blocks written per call). 192MB keeps them in memory. This call only; restored below.
  v_mem := current_setting('work_mem');
  PERFORM set_config('work_mem', '192MB', true);
  v_payload := public.panini_sales_analytics(30);
  PERFORM set_config('work_mem', v_mem, true);
  IF v_payload IS NULL OR jsonb_typeof(v_payload) <> 'object' THEN
    RAISE EXCEPTION 'refresh_panini_sales_analytics: panini_sales_analytics(30) returned no object';
  END IF;
  v_ms := round(extract(epoch FROM clock_timestamp() - v_started) * 1000)::int;

  INSERT INTO public.panini_sales_analytics_snapshot AS t (days, payload, computed_at, duration_ms)
  VALUES (30, v_payload, clock_timestamp(), v_ms)
  ON CONFLICT (days) DO UPDATE
    SET payload = EXCLUDED.payload, computed_at = EXCLUDED.computed_at, duration_ms = EXCLUDED.duration_ms;

  PERFORM public.log_pipeline_run('panini-sales-analytics-refresh', v_started,
    1, 1, 0, true, NULL, 'panini_blockchain', NULL, NULL,
    jsonb_build_object('days', 30, 'payload_bytes', length(v_payload::text), 'duration_ms', v_ms,
                       'window_sales', v_payload #> '{window,sales}'));

  RETURN jsonb_build_object('ok', true, 'days', 30, 'duration_ms', v_ms);
END;
$function$;
