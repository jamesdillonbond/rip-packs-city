-- audit_20261218_heavy_wallet_pack_history_cache_budget_240
--
-- 2026-12-18 (PT, 9:26 PM; Claude Code cloud, attended autonomous session; Trevor: "work autonomously … fix any
-- issues you encounter").
--
-- WHY: jobid 1033 (`rpc-heavy-wallet-pack-history-cache`, cron_heavy, 600 s) was killed at 600 s on 12-17 12:23 PM PT
-- UNDER the 420 s budget from 20261215173122. The budget is checked BEFORE each key, so it bounds when the last key
-- STARTS, not when it ends: one wallet, 8 keys, and a single key took 30–314 s over the 36 h read (slowest_ms per run:
-- 30k–64k on 13 runs, 131k / 157k / 163k / 193k / 220k / 255k / 314k on the slow ones). 420 + 314 = 734 > 600. A kill
-- rolls back the whole run, its pipeline_runs row included, so it refreshes nothing and is visible only in
-- cron.job_run_details.
--
-- WHAT (md5-asserted one-line splice, base 5de9209f9cfcc52be248cbbe95ec16c1): the budget 420 → 240 s, so the
-- slowest single key on record (314 s) still ends at ≤ 554 s. Normal runs (110–204 s, 8 written, skipped 0) are
-- unaffected; on a slow tick more keys are skipped, and they go first next tick (stalest-first order). Readers keep
-- the last good cache row (labelled with its age) for a skipped key, as before.
-- ACLs: CREATE OR REPLACE keeps them (postgres, service_role, cron_heavy) — asserted.
-- anon-exec: not granted — ops-only pg_cron job; ACL asserted below (refresh_heavy_wallet_pack_history_cache)
--
-- Live body after: prosrc md5 bbe391548676f52d98cd4b58f31dbe9a.
-- REVERT: re-run this DO block with the two literals swapped (240 → 420), asserting base = the "after" md5.

DO $mig$
DECLARE
  v_oid oid;
  v_src text;
  v_def text;
  a1 constant text := E'  -- 2026-12-15: a run budget under the role''s 600 s (two of the first six runs were killed at 600 s).\n  v_budget_s constant int := 420;';
  n1 constant text := E'  -- 2026-12-15: a run budget under the role''s 600 s (two of the first six runs were killed at 600 s).\n'
    || E'  -- 2026-12-18: 420 -> 240. The check bounds when the last key STARTS; one key has taken 314 s.\n'
    || E'  v_budget_s constant int := 240;';
BEGIN
  SELECT p.oid, p.prosrc INTO v_oid, v_src FROM pg_proc p
   WHERE p.proname = 'refresh_heavy_wallet_pack_history_cache' AND p.pronamespace = 'public'::regnamespace;
  IF v_oid IS NULL THEN RAISE EXCEPTION 'function not found'; END IF;
  IF md5(v_src) <> '5de9209f9cfcc52be248cbbe95ec16c1' THEN
    RAISE EXCEPTION 'base drift: prosrc md5 % (expected 5de9209f9cfcc52be248cbbe95ec16c1)', md5(v_src);
  END IF;
  IF (length(v_src) - length(replace(v_src, a1, ''))) / length(a1) <> 1 THEN
    RAISE EXCEPTION 'anchor a1 must occur exactly once';
  END IF;
  v_def := pg_get_functiondef(v_oid);
  IF (length(v_def) - length(replace(v_def, a1, ''))) / length(a1) <> 1 THEN
    RAISE EXCEPTION 'anchor a1 must occur exactly once in the definition';
  END IF;
  EXECUTE replace(v_def, a1, n1);

  SELECT p.prosrc INTO v_src FROM pg_proc p WHERE p.oid = v_oid;
  IF position('v_budget_s constant int := 240;' IN v_src) = 0 OR position(':= 420;' IN v_src) > 0 THEN
    RAISE EXCEPTION 'post-condition: budget not 240';
  END IF;
  IF has_function_privilege('anon', v_oid, 'execute') OR has_function_privilege('authenticated', v_oid, 'execute')
     OR NOT has_function_privilege('cron_heavy', v_oid, 'execute') OR NOT has_function_privilege('service_role', v_oid, 'execute') THEN
    RAISE EXCEPTION 'post-condition: ACL changed';
  END IF;
  RAISE NOTICE 'after md5 %', md5(v_src);
END
$mig$;
