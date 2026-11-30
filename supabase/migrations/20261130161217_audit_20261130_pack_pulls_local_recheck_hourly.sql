-- audit_20261130_pack_pulls_local_recheck_hourly
--
-- 2026-11-30 (PT, ~8:10 AM; Claude Code cloud, autonomous pass). IO, measured (48-min pg_stat_statements diff, scratch
-- audit_20261130_pgss_snap): run_wallet_pack_pulls_lane() (pg_cron 619, every 5 min) read ~18.4k disk blocks per call.
-- The cost is collect_wallet_pack_pulls() step (2), "resolve editions from what we already hold": it takes the 4,000
-- oldest-checked unresolved pulls and probes 12 sources for each (moments, allday_pack_pull, golazos, wmc, 8 sales
-- partitions, topshot_ownership, nft_edition_map, Atlas events). The unresolved pool is 3,900 rows — under the 4,000
-- cap — so EVERY tick re-probed EVERY unresolved pull: 84,651 buffers / 6,492 disk reads / 3.9 s, measured. In the 24 h
-- to 8:10 AM PT the step named 7 pulls in 288 runs (3 runs named anything); pulls_new 0.
--
-- WHAT. One predicate on the candidate set: a pull is re-probed only when never checked (local_checked_at IS NULL —
-- a NEW pull is still named on its first tick) or last checked over an hour ago. The oldest-checked-first rotation
-- and everything else are unchanged; ~325 rows a tick instead of 3,900 (~12x less). Cost of the change: a long-tail
-- pull that becomes resolvable (a sale / ownership walk / wmc row naming it appears later) is named within ~1 h
-- instead of ~5 min. idx_pack_open_pulls_unresolved (local_checked_at NULLS FIRST) WHERE edition_id IS NULL still
-- serves the read.
--
-- md5-asserted splice against the live body (371f815b2cad09f6074b6496875db2fd = 20261127201001's), anchor unique,
-- header rebuilt from the live functiondef.
-- anon-exec: unchanged (collect_wallet_pack_pulls) — CREATE OR REPLACE of an existing fn; ACL preserved, asserted below.
-- REVERT: re-run the DO block with the replacement inverted (or re-apply 20261127201001's function).
DO $mig$
DECLARE
  v_src text; v_new text; v_def text;
  a1 constant text := E'    WHERE p.edition_id IS NULL\n    ORDER BY p.local_checked_at NULLS FIRST\n    LIMIT 4000';
  n1 constant text := E'    WHERE p.edition_id IS NULL\n      -- 2026-11-30: re-probe a pull at most hourly (the whole 3,900-row pool was re-probed every 5 min for ~7 names/day)\n      AND (p.local_checked_at IS NULL OR p.local_checked_at < now() - interval ''1 hour'')\n    ORDER BY p.local_checked_at NULLS FIRST\n    LIMIT 4000';
BEGIN
  SELECT p.prosrc INTO v_src FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
   WHERE n.nspname = 'public' AND p.proname = 'collect_wallet_pack_pulls';
  IF md5(v_src) <> '371f815b2cad09f6074b6496875db2fd' THEN
    RAISE EXCEPTION 'base drifted: prosrc md5 % is not the body this splice was written against', md5(v_src);
  END IF;
  IF (length(v_src) - length(replace(v_src, a1, ''))) / length(a1) <> 1 THEN
    RAISE EXCEPTION 'anchor is not unique';
  END IF;
  v_new := replace(v_src, a1, n1);
  IF position('p.local_checked_at < now() - interval ''1 hour''' in v_new) = 0 THEN
    RAISE EXCEPTION 'transform did not land';
  END IF;
  SELECT pg_get_functiondef(p.oid) INTO v_def FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
   WHERE n.nspname = 'public' AND p.proname = 'collect_wallet_pack_pulls';
  IF position(v_src in v_def) = 0 THEN RAISE EXCEPTION 'body not found verbatim in the functiondef'; END IF;
  EXECUTE replace(v_def, v_src, v_new);
END
$mig$;

DO $mig$
BEGIN
  IF has_function_privilege('anon', 'public.collect_wallet_pack_pulls()', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.collect_wallet_pack_pulls()', 'EXECUTE') THEN
    RAISE EXCEPTION 'anon/authenticated EXECUTE on collect_wallet_pack_pulls';
  END IF;
END
$mig$;

-- READ BACK 2026-11-30 8:18 AM PT, production caller (pg_cron 619): the 8:14 AM PT tick ran 3.4 s (the four before it
-- 18.5–28.6 s), succeeded, wallet-pack-pulls ok. Live prosrc md5 after: 4f8ad4928518d5517fa3079cb19738f6.
