-- audit_20261216_parallel_on_base_watch_samples_the_unqueued_arm
-- APPLIED 2026-12-16 5:34 PM PT (Claude Code cloud, attended; Trevor: "Keep going").
-- Inbox 2026-12-07T0408Z follow-up (parallel-on-base watch).
--
-- WHY: check_topshot_parallel_sales_on_base() (pg_cron 990, `27 2,8,14,20 * * *`) has two alarm arms but
-- one sample. `extra.sample` is drawn only from the chain-confirmed "unmoved" arm, yet the error text tells
-- the reader "see extra.sample" whichever arm tripped. On 12-15 12:27 AM PT the "never queued for the chain"
-- arm tripped alone (unqueued 30, unmoved 0) and the row carried sample = null: the one trip in 9 ticks
-- could not be diagnosed (it read 0 at the next tick).
--
-- WHAT: the never-queued set becomes a CTE `unq` (referenced twice, so Postgres materializes it: one probe
-- pass feeds both the count and the sample); `extra.unqueued_sample` (and the RETURN) carries up to 5 rows
-- (nft_id, base, source, sold_at, ingested_at, oldest first); the error text names both keys. Counts,
-- arms, thresholds and ok are unchanged. md5-premised splice of the live body
-- (990799e94df7183109cfa047d6999b10 -> aed864cad5c07893889f22d70f8c525f), six anchors asserted unique,
-- header kept from pg_get_functiondef.
--
-- MEASURED: dry run (raise-at-end) green; after apply one call ok, unqueued 0, unmoved 0, key present
-- (null at 0). That call took 101.9 s against 24-59 s on recent ticks, under IO-bound reads (pgss over 130
-- calls: mean 27.9 s, max 120 s, ~27 s of each call in shared-block read time), so it does not settle cost.
-- WATCH: the 6:27 PM PT 12-16 production tick's duration_ms; revert if quiet-estate ticks run > ~70 s.
--
-- anon-exec: revoked (check_topshot_parallel_sales_on_base) — unchanged ACL (postgres, service_role);
-- asserted in the block.
--
-- REVERT: re-run this block with each (old, new) pair swapped and the premise md5 set to
--   aed864cad5c07893889f22d70f8c525f — restores body 990799e94df7183109cfa047d6999b10
--   (20261208050341 and the migrations before it).

DO $mig$
DECLARE
  v_src text; v_new text; v_def text;
  FUNCTION_NAME constant regprocedure := 'public.check_topshot_parallel_sales_on_base(integer)'::regprocedure;
  d_old constant text := E'  v_sample    jsonb;\n';
  d_new constant text := E'  v_sample    jsonb;\n  v_unq_sample jsonb;\n';
  q_old constant text := E'       WHERE s.ingested_at < now() - interval ''3 hours''\n    )\n    SELECT (SELECT count(*) FROM unmoved),\n           (SELECT count(*) FROM s\n             WHERE s.ingested_at < now() - interval ''3 hours''\n               AND NOT EXISTS (SELECT 1 FROM topshot_moment_subeditions m WHERE m.nft_id = s.nft_id)),\n';
  q_new constant text := E'       WHERE s.ingested_at < now() - interval ''3 hours''\n    ), unq AS (\n      -- referenced twice below, so Postgres materializes it: one probe pass feeds the count AND the sample\n      SELECT s.nft_id, s.base, s.source, s.sold_at, s.ingested_at\n        FROM s\n       WHERE s.ingested_at < now() - interval ''3 hours''\n         AND NOT EXISTS (SELECT 1 FROM topshot_moment_subeditions m WHERE m.nft_id = s.nft_id)\n    )\n    SELECT (SELECT count(*) FROM unmoved),\n           (SELECT count(*) FROM unq),\n';
  i_old constant text := E'           (SELECT jsonb_agg(u) FROM (SELECT * FROM unmoved LIMIT 5) u)\n      INTO v_unmoved, v_unqueued, v_atlas, v_sample;';
  i_new constant text := E'           (SELECT jsonb_agg(u) FROM (SELECT * FROM unmoved LIMIT 5) u),\n           (SELECT jsonb_agg(q) FROM (SELECT * FROM unq ORDER BY ingested_at LIMIT 5) q)\n      INTO v_unmoved, v_unqueued, v_atlas, v_sample, v_unq_sample;';
  m_old constant text := 'filing parallel sales on the Standard edition again; see extra.sample''';
  m_new constant text := 'filing parallel sales on the Standard edition again; see extra.sample (chain-confirmed, unmoved) / extra.unqueued_sample (never queued)''';
  l_old constant text := '''window_days'', p_days, ''sample'', v_sample,';
  l_new constant text := '''window_days'', p_days, ''sample'', v_sample, ''unqueued_sample'', v_unq_sample,';
  r_old constant text := '''pending_oldest_hours'', v_oldest_h, ''sample'', v_sample, ''error'', v_err';
  r_new constant text := '''pending_oldest_hours'', v_oldest_h, ''sample'', v_sample, ''unqueued_sample'', v_unq_sample, ''error'', v_err';
BEGIN
  SELECT prosrc INTO v_src FROM pg_proc WHERE oid = FUNCTION_NAME;
  IF md5(v_src) <> '990799e94df7183109cfa047d6999b10' THEN
    RAISE EXCEPTION 'premise: check_topshot_parallel_sales_on_base changed since read (md5 %)', md5(v_src);
  END IF;
  IF (length(v_src) - length(replace(v_src, d_old, ''))) / length(d_old) <> 1 THEN RAISE EXCEPTION 'anchor d'; END IF;
  IF (length(v_src) - length(replace(v_src, q_old, ''))) / length(q_old) <> 1 THEN RAISE EXCEPTION 'anchor q'; END IF;
  IF (length(v_src) - length(replace(v_src, i_old, ''))) / length(i_old) <> 1 THEN RAISE EXCEPTION 'anchor i'; END IF;
  IF (length(v_src) - length(replace(v_src, m_old, ''))) / length(m_old) <> 1 THEN RAISE EXCEPTION 'anchor m'; END IF;
  IF (length(v_src) - length(replace(v_src, l_old, ''))) / length(l_old) <> 1 THEN RAISE EXCEPTION 'anchor l'; END IF;
  IF (length(v_src) - length(replace(v_src, r_old, ''))) / length(r_old) <> 1 THEN RAISE EXCEPTION 'anchor r'; END IF;
  v_new := replace(v_src, d_old, d_new);
  v_new := replace(v_new, q_old, q_new);
  v_new := replace(v_new, i_old, i_new);
  v_new := replace(v_new, m_old, m_new);
  v_new := replace(v_new, l_old, l_new);
  v_new := replace(v_new, r_old, r_new);
  IF (length(v_new) - length(replace(v_new, 'v_unq_sample', ''))) / length('v_unq_sample') <> 4 THEN
    RAISE EXCEPTION 'post: expected v_unq_sample in exactly four places';
  END IF;
  v_def := pg_get_functiondef(FUNCTION_NAME);
  IF (length(v_def) - length(replace(v_def, v_src, ''))) / length(v_src) <> 1 THEN RAISE EXCEPTION 'def does not carry prosrc verbatim'; END IF;
  EXECUTE replace(v_def, v_src, v_new);
  IF (SELECT md5(prosrc) FROM pg_proc WHERE oid = FUNCTION_NAME) <> md5(v_new) THEN RAISE EXCEPTION 'post: body did not land'; END IF;
  IF has_function_privilege('anon', 'public.check_topshot_parallel_sales_on_base(integer)', 'EXECUTE') THEN RAISE EXCEPTION 'post: anon-executable'; END IF;
  IF NOT has_function_privilege('service_role', 'public.check_topshot_parallel_sales_on_base(integer)', 'EXECUTE') THEN RAISE EXCEPTION 'post: service_role lost EXECUTE'; END IF;
  RAISE NOTICE 'new md5 %', md5(v_new);
END $mig$;
