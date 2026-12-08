-- audit_20261208_pack_ev_latest_refresh_reads_the_heap_once
-- anon-exec: refresh_mv_pack_ev_latest — pre-existing hardened ACL (anon=false, authenticated=false, cron_heavy=true); CREATE OR REPLACE preserves it, this migration changes only the function body.
SET LOCAL lock_timeout = '5s';
--
-- WHY (measured 2026-12-08 ~7 AM PT, Claude Code local): job 73 (`3,33 * * * *`, cron_heavy) was one of the two
-- long night-time cron_heavy refreshes the 12-08 overnight handoff named (item 10). pg_stat_statements:
-- 5,542 calls, mean 28 s, max 597 s, **631k buffers / 26k disk reads per call** — to build a 2,696-row view.
--   1. The planner answers the view's `DISTINCT ON (pack_listing_id) … ORDER BY pack_listing_id, snapshotted_at DESC`
--      with an Index Scan of idx_pack_ev_history_listing_time: ~971k heap tuples fetched one by one, in key order,
--      from a 285 MB / 36.5k-page heap. EXPLAIN (ANALYZE, BUFFERS) of the view's own query, same minute:
--        index walk (today's plan)        1,148,388 buffers (16,136 read)  7.2 s
--        seq scan + in-memory quicksort      36,506 buffers (12,734 read)  9.8 s   (Sort Memory 200,664 kB)
--      31x fewer buffers, ~20 % fewer disk reads, same rows (2,696). The time is a wash; buffers are the measure.
--   2. The 08-30 watermark gate's premise ("snapshots land hourly, ~half of ticks skip") no longer holds:
--      mv_pack_ev_latest_refresh_state reads 4,646 refreshed / 92 skipped. Top Shot snapshots at :25/:28 hourly,
--      Pinnacle at :18, and All Day + Golazos every 30 min at :07-:08 / :37-:38, so every :03 and :33 tick sees
--      a new max. The gate stays (it is still correct and costs ~1 ms); its comment now says what it does.
--
-- WHAT: turn index and bitmap scans off for the REFRESH statement ONLY, with work_mem 384MB so the sort stays in
-- memory (200 MB at 1.13M history rows; the table grows ~330k rows/week since 11-23, so it will spill to temp in a
-- few weeks — a spill is still a sequential read, not a 1M-tuple random walk). The settings are applied with
-- set_config(..., true) immediately before the REFRESH and RESTORED immediately after it, because a function-level
-- `SET enable_indexscan = off` also turns the gate's max(snapshotted_at) into a 36k-buffer parallel seq scan
-- (measured: 35,936 hit / 564 read, 389 ms, vs the ~1 ms index probe). Precedent for planner switches on a refresh:
-- 20261021150457 (refresh_panini_holder_concentration). The CONCURRENTLY diff joins two 2.7k-row sets; it does not
-- need an index.
--
-- VERIFY: pg_stat_statements for `SELECT public.refresh_mv_pack_ev_latest()` — shared blocks per call over the next
-- production ticks must fall from ~631k toward ~40k (the 36.5k scan + the diff). Read the next PRODUCTION row,
-- not a probe (CLAUDE.md: a correctness probe is silent about cost). Falsifier: blocks/call unchanged means the
-- REFRESH did not plan under these settings — revert.
--
-- REVERT: re-apply the body from 20260830222057_audit_20260830_mv_pack_ev_latest_refresh_watermark_gate.sql
--         (identical but for the set_config / restore lines and the comment).

CREATE OR REPLACE FUNCTION public.refresh_mv_pack_ev_latest()
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
SET statement_timeout TO '120s'
AS $function$
DECLARE
  v_hist_max timestamptz;
  v_seen timestamptz;
  v_idx text;
  v_bmp text;
  v_mem text;
BEGIN
  -- ~1 ms via idx_pack_ev_history_snapshotted_at_desc
  SELECT max(snapshotted_at) INTO v_hist_max FROM public.pack_ev_history;
  SELECT last_seen_snapshot INTO v_seen FROM public.mv_pack_ev_latest_refresh_state WHERE id;
  IF v_hist_max IS NOT NULL AND v_seen IS NOT NULL AND v_hist_max <= v_seen THEN
    -- Nothing new since the last refresh. Rare since All Day / Golazos snapshot every 30 min (2026-12-08:
    -- 4,646 refreshed vs 92 skipped), but correct and ~1 ms.
    UPDATE public.mv_pack_ev_latest_refresh_state SET skipped_count = skipped_count + 1 WHERE id;
    RETURN;
  END IF;
  -- 2026-12-08: read the history heap ONCE (seq scan + sort, 36.5k buffers) instead of walking
  -- idx_pack_ev_history_listing_time tuple by tuple (1.15M buffers). For this statement only; restored below
  -- so the gate above keeps its index probe on the next call in the same session.
  v_idx := current_setting('enable_indexscan');
  v_bmp := current_setting('enable_bitmapscan');
  v_mem := current_setting('work_mem');
  PERFORM set_config('enable_indexscan', 'off', true);
  PERFORM set_config('enable_bitmapscan', 'off', true);
  PERFORM set_config('work_mem', '384MB', true);
  REFRESH MATERIALIZED VIEW CONCURRENTLY public.mv_pack_ev_latest;
  PERFORM set_config('enable_indexscan', v_idx, true);
  PERFORM set_config('enable_bitmapscan', v_bmp, true);
  PERFORM set_config('work_mem', v_mem, true);
  UPDATE public.mv_pack_ev_latest_refresh_state
     SET last_seen_snapshot = v_hist_max, refreshed_at = now(), refreshed_count = refreshed_count + 1
   WHERE id;
END;
$function$;
