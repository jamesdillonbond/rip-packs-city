-- 2026-12-29: rpc-sold-pack-pull-seed (job 948, hourly) re-read every pack sale of all 74 saved wallets to add ~3 packs to
-- sold_pack_work: 38-134 s a run, killed at its limit in 3 of 24. The hourly run now adds the last 3 days' sales, every
-- sale of a wallet saved in the last 2 days, and the inner packs of boxes opened in the last 3 days (0.2 s, 6k blocks);
-- the full walk runs once a day and is retried hourly if it fails. Replayed over the last 3 days: 607 packs added, 0 missed.
-- Applied to prod as version 20261230041355.
-- Revert: re-run the run_seed_sold_pack_pulls block of 20261127233707_audit_20261127_sold_pack_work_list.sql, then
--   DROP FUNCTION public.refresh_sold_pack_work_recent();
-- anon-exec: revoked (refresh_sold_pack_work_recent) — new fn, called only by run_seed_sold_pack_pulls.
CREATE OR REPLACE FUNCTION public.refresh_sold_pack_work_recent()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_ts constant uuid := '95f28a17-224a-4025-96ad-adf8a4c63bfd';
  v_ad constant uuid := 'dee28451-5d62-409e-a1ad-a83f763ac070';
  v_n integer;
BEGIN
  -- The hourly half of refresh_sold_pack_work: sales of the last 3 days, every sale of a wallet saved in the
  -- last 2 days, and the inner packs of boxes opened in the last 3 days. The full walk still runs once a day.
  WITH RECURSIVE sw AS MATERIALIZED (
    SELECT wallet_addr,
           CASE WHEN max(pinned_at) > now() - interval '2 days' THEN '-infinity'::timestamptz
                ELSE now() - interval '3 days' END AS since
      FROM public.saved_wallets GROUP BY wallet_addr
  ), found AS (
    SELECT v.collection_id, v.pack_nft_id, 0 AS depth
      FROM sw
      CROSS JOIN LATERAL (
        SELECT pp.collection_id, pp.pack_nft_id
          FROM public.pack_purchases pp
         WHERE pp.seller_address = sw.wallet_addr AND pp.sealed_at > sw.since
           AND pp.collection_id IN (v_ts, v_ad)
           AND pp.pack_nft_id ~ '^[0-9]+$'
           AND pp.custom_id IS DISTINCT FROM 'nba'
        UNION ALL
        SELECT v_ts, h.pack_nft_id FROM public.topshot_pack_sales_history h
         WHERE h.purchased AND h.storefront_address = sw.wallet_addr AND h.block_time > sw.since
           AND h.pack_nft_id ~ '^[0-9]+$'
        UNION ALL
        SELECT v_ad, h.pack_nft_id FROM public.allday_pack_sales_history h
         WHERE h.purchased AND h.storefront_address = sw.wallet_addr AND h.block_time > sw.since
           AND h.pack_nft_id ~ '^[0-9]+$'
      ) v
    UNION ALL
    SELECT b.collection_id, b.pack_nft_id, w.depth + 1
      FROM public.pack_box_contents b
      JOIN public.sold_pack_work w ON w.collection_id = b.collection_id AND w.pack_nft_id = b.box_pack_nft_id
     WHERE b.first_seen_at > now() - interval '3 days' AND w.depth < 2
  ), scope(collection_id, pack_nft_id, depth) AS (
    SELECT collection_id, pack_nft_id, depth FROM found
    UNION
    SELECT s.collection_id, b.pack_nft_id, s.depth + 1
      FROM scope s
      JOIN public.pack_box_contents b ON b.collection_id = s.collection_id AND b.box_pack_nft_id = s.pack_nft_id
     WHERE s.depth < 2
  ), ins AS (
    INSERT INTO public.sold_pack_work (collection_id, pack_nft_id, depth)
    SELECT DISTINCT ON (collection_id, pack_nft_id) collection_id, pack_nft_id, depth
      FROM scope ORDER BY collection_id, pack_nft_id, depth
    ON CONFLICT (collection_id, pack_nft_id) DO NOTHING
    RETURNING 1
  )
  SELECT count(*) INTO v_n FROM ins;
  RETURN v_n;
END
$function$;

REVOKE ALL ON FUNCTION public.refresh_sold_pack_work_recent() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.refresh_sold_pack_work_recent() TO service_role;

-- anon-exec: unchanged (run_seed_sold_pack_pulls) — CREATE OR REPLACE of an existing fn; ACL preserved, verified postgres + service_role only.
CREATE OR REPLACE FUNCTION public.run_seed_sold_pack_pulls()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
 SET statement_timeout TO '90s'
AS $function$
DECLARE
  v_new integer; v_n integer; v_err text; v_full boolean;
BEGIN
  -- 2026-12-29: the full walk re-read every pack sale of all 74 saved wallets each hour (20 s of disk) to add ~3
  -- packs. It now runs when none has finished in 23 h (a failed one is retried next hour), else the recent half.
  v_full := NOT EXISTS (
    SELECT 1 FROM public.pipeline_runs p
     WHERE p.pipeline = 'sold-pack-pull-seed' AND p.started_at > now() - interval '23 hours'
       AND p.extra->>'work_scope' = 'full' AND p.extra->>'work_added' IS NOT NULL);
  BEGIN
    IF v_full THEN
      v_new := public.refresh_sold_pack_work();
    ELSE
      v_new := public.refresh_sold_pack_work_recent();
    END IF;
  EXCEPTION WHEN query_canceled OR OTHERS THEN
    v_err := 'refresh: ' || left(SQLERRM, 280);
  END;
  BEGIN
    v_n := public.seed_sold_pack_pulls(300);
  EXCEPTION WHEN query_canceled OR OTHERS THEN
    v_err := concat_ws('; ', v_err, 'seed: ' || left(SQLERRM, 280));
  END;
  PERFORM public.log_pipeline_run('sold-pack-pull-seed', v_err IS NULL,
    jsonb_build_object('pulls_seeded', v_n, 'work_added', v_new, 'work_scope', CASE WHEN v_full THEN 'full' ELSE 'recent' END,
                       'error', v_err, 'via', 'pg_cron'));
  RETURN jsonb_build_object('pulls_seeded', v_n, 'work_added', v_new, 'error', v_err);
END
$function$;
