-- audit_20261203_failure_rate_arm_quiets_a_lane_that_has_not_run_since
--
-- 2026-12-03 ~8:50 AM PT (Cowork; Trevor: "audit the rest of the pipeline from cron job").
--
-- FINDING. /api/check-alerts emailed "[RPC] 1 pipeline alert: candy-wallet-refresh" (+ Telegram)
-- about every hour from ~11 PM PT 12-02 (Resend log: 06:15Z, 07:15Z, 08:35Z, 09:55Z, … 15:15Z).
-- The row: failure_rate `high`, "3/5 runs failed (60.0 %) over the last 3 calendar days". But
-- candy-wallet-refresh is ON-DEMAND (a user opening a Candy wallet; no scheduler calls it) and its
-- newest run is 11-30 7:18 PM PT — nothing has run since. The pooled rate describes three
-- whale-wallet walks that hit their time budget two days ago, re-sent 24×/day until the window drops
-- them on 12-04. The streak split cannot clear it: it needs 20 ok runs after the last failure, and a
-- lane that stopped running gets none.
--
-- FIX. A failure_rate row whose newest failure is 24 h+ old with NO run at all since (ok or not)
-- reads `medium`: it stays on the board, it does not page. A SCHEDULED lane that stops is the silence
-- arm's job (pipeline_cadence_watchlist / detect_stalled_pipelines), not this one's, so nothing that
-- should page loses its page. The detail says why.
-- Dry run 2026-12-03 8:45 AM PT over v_pipeline_failure_rates: candy-wallet-refresh high → medium;
-- panini-collector-walk unchanged (20 ok runs since its last failure); no other rows.
--
-- Base: live prosrc md5 3a15aa74c4d68eac91aac3b9361f63f6, asserted.
-- anon-exec: unchanged (get_pipeline_alerts_core) — catalog splice of an existing function via EXECUTE; ACL preserved, asserted anon=false below.
-- REVERT: swap each ($new$, $old$) pair and re-run with the md5 guard set to this migration's output.

DO $mig$
DECLARE
  def text;
  src text;
  o1 text := $old$WHEN f.cleared_by_streak THEN 'info'$old$;
  n1 text := $new$WHEN f.cleared_by_streak THEN 'info'
          -- 2026-12-03: no run at all since a failure 24 h+ ago — a quiet lane, not a live failure.
          WHEN f.last_fail_at <= now() - interval '24 hours'
               AND COALESCE(f.ok_runs_since_last_fail, 0) = 0
               AND COALESCE(f.notok_runs_since_last_fail, 0) = 0 THEN 'medium'$new$;
  o2 text := $old$THEN ' (BEFORE THE STREAK — nothing has failed since)'$old$;
  n2 text := $new$THEN ' (BEFORE THE STREAK — nothing has failed since)'
             WHEN f.last_fail_at <= now() - interval '24 hours'
                  AND COALESCE(f.ok_runs_since_last_fail, 0) = 0
                  AND COALESCE(f.notok_runs_since_last_fail, 0) = 0
             THEN ' (NO RUN SINCE ' || to_char(f.last_fail_at AT TIME ZONE 'America/Los_Angeles', 'Mon DD HH24:MI') ||
                  ' PT — the lane has not run since this failure, so the rate is history, not a live failure: capped at medium so it does not page. An on-demand lane goes quiet when nobody calls it; a scheduled lane that stops is the silence arm''s alert)'$new$;
  frag text; nf text; n int; i int;
BEGIN
  SELECT prosrc INTO src FROM pg_proc WHERE oid = 'public.get_pipeline_alerts_core()'::regprocedure;
  IF md5(src) <> '3a15aa74c4d68eac91aac3b9361f63f6' THEN
    RAISE EXCEPTION 'get_pipeline_alerts_core drifted (prosrc md5 %); re-derive before splicing', md5(src);
  END IF;
  def := pg_get_functiondef('public.get_pipeline_alerts_core()'::regprocedure);
  FOR i IN 1..2 LOOP
    frag := CASE i WHEN 1 THEN o1 ELSE o2 END;
    nf   := CASE i WHEN 1 THEN n1 ELSE n2 END;
    n := (length(def) - length(replace(def, frag, ''))) / length(frag);
    IF n <> 1 THEN RAISE EXCEPTION 'fragment % found % times, expected 1 — refusing to splice', i, n; END IF;
    def := replace(def, frag, nf);
  END LOOP;
  EXECUTE def;
  IF has_function_privilege('anon', 'public.get_pipeline_alerts_core()', 'execute') THEN
    RAISE EXCEPTION 'anon gained execute on get_pipeline_alerts_core()';
  END IF;
  IF jsonb_typeof(public.get_pipeline_alerts_core()) <> 'array' THEN
    RAISE EXCEPTION 'get_pipeline_alerts_core() no longer returns an array';
  END IF;
END $mig$;
