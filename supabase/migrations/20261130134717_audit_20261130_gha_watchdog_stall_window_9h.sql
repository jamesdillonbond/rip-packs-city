-- audit_20261130_gha_watchdog_stall_window_9h
--
-- 2026-11-30 ~5:50 AM PT (Claude Code cloud, autonomous pass). Handoff 2026-11-30 overnight, queued item 2:
-- "gha-schedule-watchdog 6 h tolerance vs real GHA schedule cadence … Defer until a multi-day duration split
-- confirms the cadence."
--
-- MEASURED (the multi-day split the handoff asked for; the 72 h pipeline_runs retention is the whole record):
-- schedule-tagged heartbeats (sentinel-heartbeat, dead-lane-backstop-heartbeat) — 18 ticks, median gap 2.86 h,
-- gaps > 6 h: 5, > 8 h: 1 (max 8.37 h), > 9 h: 0. Every one of the five > 6 h gaps flipped the watchdog to
-- `stalled` (ok=false) until the next tick, which is the daily ~1-2 h MEDIUM "running_but_not_succeeding" cluster
-- the overnight passes attribute and dismiss. GitHub's own schedule jitter, not a stall: each gap closed itself.
--
-- WHAT: the verdict's delivery test becomes "a schedule-tagged tick in the last 9 h" (v_last_sched), and the deploy
-- grace moves 6 h -> 9 h to match (a probe younger than its window cannot assert a stall). `scheduled_ticks_6h` in
-- extra keeps its 6 h meaning — only the verdict's window moves, so no telemetry key starts lying. A real dark
-- scheduler is now flagged within 9 h instead of 6 h; the 11-17 deletion class has its own 10-minute DB watch
-- (main_tree_watch), so this watchdog is not the fast path for that.
--
-- md5-asserted splice against the live body (cceb594a1d494958fc2c11611c5abc50), each anchor unique, landing asserted.
-- anon-exec: unchanged (rpc_gha_schedule_watchdog) — CREATE OR REPLACE of an existing pg_cron-only fn; ACL preserved, asserted below.
--
-- REVERT: re-run this DO block with the two replacements inverted (live md5 after this apply: de6c714b3d0982304edde19c15e961e0).
DO $mig$
DECLARE
  v_src text; v_new text; v_def text;
  a1 constant text := 'IF v_ticks_6h > 0 THEN';
  n1 constant text := 'IF v_last_sched > now() - interval ''9 hours'' THEN   -- 2026-11-30: 9 h, not 6 (GHA schedule gaps reach 8.4 h)';
  a2 constant text := 'ELSIF v_first_tagged > now() - interval ''6 hours'' THEN';
  n2 constant text := 'ELSIF v_first_tagged > now() - interval ''9 hours'' THEN';
BEGIN
  SELECT p.prosrc INTO v_src FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
   WHERE n.nspname = 'public' AND p.proname = 'rpc_gha_schedule_watchdog';
  IF v_src IS NULL THEN RAISE EXCEPTION 'rpc_gha_schedule_watchdog() not found'; END IF;
  IF md5(v_src) <> 'cceb594a1d494958fc2c11611c5abc50' THEN
    RAISE EXCEPTION 'base drifted: prosrc md5 % is not the body this splice was written against', md5(v_src);
  END IF;
  IF (length(v_src) - length(replace(v_src, a1, ''))) / length(a1) <> 1
     OR (length(v_src) - length(replace(v_src, a2, ''))) / length(a2) <> 1 THEN
    RAISE EXCEPTION 'an anchor is not unique';
  END IF;
  v_new := replace(replace(v_src, a1, n1), a2, n2);
  IF position(n1 in v_new) = 0 OR position(n2 in v_new) = 0 OR position(a1 in v_new) > 0 THEN
    RAISE EXCEPTION 'transform did not land';
  END IF;
  -- Rebuild from the live definition so the header (args, returns, SECURITY, SET clauses) is untouched.
  SELECT pg_get_functiondef(p.oid) INTO v_def FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
   WHERE n.nspname = 'public' AND p.proname = 'rpc_gha_schedule_watchdog';
  IF position(v_src in v_def) = 0 THEN RAISE EXCEPTION 'body not found verbatim in the functiondef'; END IF;
  EXECUTE replace(v_def, v_src, v_new);
END
$mig$;

DO $mig$
BEGIN
  IF has_function_privilege('anon', 'public.rpc_gha_schedule_watchdog()', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.rpc_gha_schedule_watchdog()', 'EXECUTE') THEN
    RAISE EXCEPTION 'anon/authenticated EXECUTE on rpc_gha_schedule_watchdog';
  END IF;
END
$mig$;
