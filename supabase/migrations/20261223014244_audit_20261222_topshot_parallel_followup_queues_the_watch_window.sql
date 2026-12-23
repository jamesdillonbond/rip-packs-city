-- 2026-12-22 ~5:41 PM PT (Claude Code cloud; Trevor: "Keep going").
-- topshot_parallel_sales_followup v4: step 1 also queues sales SOLD in the last 7 days, the window of the
-- topshot-parallel-on-base watch (check_topshot_parallel_sales_on_base(7), job 990). Handoff 2026-12-22
-- overnight pass, item 7, part (b).
-- WHY: the queue only took sales sold or ingested within p_days (2). A sale that reached a base edition with
-- parallels after that window, by whichever writer moved it, was flagged by the watch ("never queued for
-- the chain") and queued by nothing until it aged out of the watch at 7 days, e.g. 53471933 (sold 12-19, still
-- unqueued at 12-22). The arm closes the gap whoever the moving writer is; the cause of the move is still unknown.
-- MEASURED 12-22 ~5:40 PM PT, outside an IO spell, step 1's SELECT alone: 82k buffers / 4.3 s (2 days) ->
-- 113k buffers / 1.8 s (+ 7-day arm), 216 -> 218 candidates. Step 2 (the re-key) is the part near the 120 s
-- timeout; v3 (20261223005628) already keeps step 1's rows when step 2 times out.
-- The watch is unchanged. Test: supabase/tests/topshot_parallel_sales_followup.sql (verbatim copy; new
-- assertions; a mutant without the arm is red). Guarded on the live v3 body.
-- REVERT: re-apply the body from 20261223005628_audit_20261222_topshot_parallel_followup_steps_fail_apart.sql
-- (re-read live prosrc first).
DO $guard$
DECLARE v text;
BEGIN
  SELECT md5(prosrc) INTO v FROM pg_proc WHERE oid = 'public.topshot_parallel_sales_followup(integer, integer)'::regprocedure;
  IF v IS DISTINCT FROM '04eb4c841c5571ad2cc593e924c27a99' THEN
    RAISE EXCEPTION 'topshot_parallel_sales_followup changed since it was read (md5 %); re-read it before replacing', v;
  END IF;
END
$guard$;

CREATE OR REPLACE FUNCTION public.topshot_parallel_sales_followup(p_days integer DEFAULT 2, p_resolved_days integer DEFAULT 3)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
 SET statement_timeout TO '120s'
AS $function$

DECLARE
  v_started timestamptz := clock_timestamp();
  v_ts      constant uuid := '95f28a17-224a-4025-96ad-adf8a4c63bfd';
  v_floor   timestamptz := now() - make_interval(days => GREATEST(p_days, 30));
  v_since   timestamptz := now() - make_interval(days => p_days);
  -- v4: the window of check_topshot_parallel_sales_on_base(7) (job 990), so the queue covers what the watch flags.
  v_watch   timestamptz := now() - interval '7 days';
  v_queued  integer;
  v_moved   integer;
  v_err     text;
  v_err_q   text;
  v_err_r   text;
BEGIN
  -- v3 (2026-12-22): each step has its OWN exception block. In v2 one block wrapped both, so a
  -- step-2 timeout (4 of them in 3 days) rolled back step 1's queued rows too, and logged queued NULL.
  BEGIN
    -- 1. QUEUE unmapped NFTs sold OR ingested in the window on a base edition that has parallels.
    --    v4 (2026-12-22): ALSO any sold in the watch's 7 days. A sale that reached such a base after its
    --    p_days window (by whichever writer moved it) was flagged by the watch and queued by nothing,
    --    e.g. 53471933. Measured: +37 % buffers (82k -> 113k), 216 -> 218 candidates.
    WITH par AS MATERIALIZED (
      SELECT DISTINCT split_part(external_id, '::', 1) AS base
        FROM editions
       WHERE collection_id = v_ts AND external_id LIKE '%::%'
    ), cand AS (
      SELECT DISTINCT ON (s.nft_id) s.nft_id, e.external_id AS base
        FROM sales s
        JOIN editions e ON e.id = s.edition_id
        JOIN par ON par.base = e.external_id
       WHERE s.collection_id = v_ts
         AND s.sold_at > v_floor
         AND (s.sold_at > v_since OR s.ingested_at > v_since OR s.sold_at > v_watch)
         AND s.nft_id IS NOT NULL
         AND NOT EXISTS (SELECT 1 FROM topshot_moment_subeditions m WHERE m.nft_id = s.nft_id)
       ORDER BY s.nft_id, s.sold_at DESC
    ), ins AS (
      INSERT INTO topshot_moment_subeditions (nft_id, base_external_id, subedition_id, queued_at)
      SELECT nft_id, base, NULL, now() FROM cand
      ON CONFLICT (nft_id) DO NOTHING
      RETURNING 1
    )
    SELECT count(*) INTO v_queued FROM ins;
  EXCEPTION WHEN query_canceled OR OTHERS THEN
    v_err_q := 'queue: ' || SQLERRM;
    v_queued := NULL;
  END;

  -- Step 2 runs only if step 1 finished: a caught statement_timeout does not re-arm, so after a
  -- step-1 cancel step 2 would run unbounded (v2 also skipped it, since both shared one block).
  IF v_err_q IS NULL THEN
  BEGIN

    -- 2. RE-KEY sales of chain-confirmed parallels off their base edition (logged first):
    --    a. every sale of an NFT the chain answered for in the last p_resolved_days;
    --    b. every sale INGESTED in the last p_days, whenever its NFT was answered.
    WITH par AS MATERIALIZED (
      SELECT DISTINCT split_part(external_id, '::', 1) AS base
        FROM editions
       WHERE collection_id = v_ts AND external_id LIKE '%::%'
    ), recent AS MATERIALIZED (
      SELECT s.id, s.sold_at, s.nft_id, s.edition_id, e.external_id AS base
        FROM sales s
        JOIN editions e ON e.id = s.edition_id
        JOIN par ON par.base = e.external_id
       WHERE s.collection_id = v_ts
         AND s.sold_at > v_floor
         AND s.ingested_at > v_since
         AND s.nft_id IS NOT NULL
    ), mv AS (
      SELECT s.id, s.sold_at, s.nft_id, s.edition_id AS old_id, te.id AS new_id, ms.subedition_id
        FROM topshot_moment_subeditions ms
        JOIN sales s     ON s.nft_id = ms.nft_id AND s.collection_id = v_ts
        JOIN editions be ON be.id = s.edition_id
                        AND be.external_id NOT LIKE '%::%'
                        AND be.external_id = ms.base_external_id
        JOIN editions te ON te.collection_id = v_ts
                        AND te.external_id = be.external_id || '::' || ms.subedition_id
       WHERE ms.subedition_id > 0
         AND ms.resolved_at > now() - make_interval(days => p_resolved_days)
      UNION
      SELECT r.id, r.sold_at, r.nft_id, r.edition_id, te.id, ms.subedition_id
        FROM recent r
        JOIN topshot_moment_subeditions ms ON ms.nft_id = r.nft_id
                                          AND ms.subedition_id > 0
                                          AND ms.base_external_id = r.base
        JOIN editions te ON te.collection_id = v_ts
                        AND te.external_id = r.base || '::' || ms.subedition_id
    ), logged AS (
      INSERT INTO topshot_parallel_sales_rekey_log (sale_id, sold_at, nft_id, old_edition_id, new_edition_id, subedition_id)
      SELECT id, sold_at, nft_id, old_id, new_id, subedition_id FROM mv
      RETURNING sale_id, sold_at, old_edition_id, new_edition_id
    ), upd AS (
      UPDATE sales s SET edition_id = l.new_edition_id
        FROM logged l
       WHERE s.id = l.sale_id AND s.sold_at = l.sold_at AND s.edition_id = l.old_edition_id
      RETURNING 1
    )
    SELECT count(*) INTO v_moved FROM upd;
  EXCEPTION WHEN query_canceled OR OTHERS THEN
    v_err_r := 're-key: ' || SQLERRM;
    v_moved := NULL;
  END;
  END IF;
  v_err := NULLIF(concat_ws('; ', v_err_q, v_err_r), '');

  PERFORM log_pipeline_run(
    'topshot-parallel-sales-followup', v_started,
    NULL,
    v_moved,
    NULL,
    v_err IS NULL, v_err, 'nba_top_shot', NULL, NULL,
    jsonb_build_object('queued', v_queued, 'sales_rekeyed', v_moved,
                       'queue_error', v_err_q, 'rekey_error', v_err_r,
                       'p_days', p_days, 'p_resolved_days', p_resolved_days, 'version', 4));

  IF v_err IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', v_err, 'queued', v_queued, 'sales_rekeyed', v_moved);
  END IF;
  RETURN jsonb_build_object('ok', true, 'queued', v_queued, 'sales_rekeyed', v_moved);
END
$function$;

REVOKE ALL ON FUNCTION public.topshot_parallel_sales_followup(integer, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.topshot_parallel_sales_followup(integer, integer) TO service_role;
