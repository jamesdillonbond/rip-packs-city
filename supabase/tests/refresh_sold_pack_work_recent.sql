-- DB invariant: public.refresh_sold_pack_work_recent + public.run_seed_sold_pack_pulls — the hourly run adds the packs
-- saved wallets sold in the last 3 days, ALL sales of a wallet saved in the last 2 days, and the inner packs of boxes
-- opened in the last 3 days; the full walk runs when none has finished in 23 h, and a failed one is retried.
-- DDL below is a VERBATIM copy of the committed migration 
-- (supabase/migrations/20261230041355_audit_20261229_sold_pack_work_hourly_run_reads_only_recent_sales.sql);
-- __tests__/db-invariants-drift-guard.test.ts fails CI if this copy drifts.
-- Runs inside a rolled-back transaction so it leaves no residue.

BEGIN;

CREATE TABLE saved_wallets (wallet_addr text, pinned_at timestamptz DEFAULT now());
CREATE TABLE pack_purchases (collection_id uuid, pack_nft_id text, custom_id text, seller_address text, sealed_at timestamptz);
CREATE TABLE topshot_pack_sales_history (pack_nft_id text, purchased boolean, storefront_address text, block_time timestamptz);
CREATE TABLE allday_pack_sales_history (pack_nft_id text, purchased boolean, storefront_address text, block_time timestamptz);
CREATE TABLE pack_box_contents (collection_id uuid, box_pack_nft_id text, pack_nft_id text, first_seen_at timestamptz);
CREATE TABLE sold_pack_work (collection_id uuid, pack_nft_id text, depth int, PRIMARY KEY (collection_id, pack_nft_id));
CREATE TABLE pipeline_runs (pipeline text, ok boolean, extra jsonb, started_at timestamptz DEFAULT now());
CREATE TABLE _calls (what text);
CREATE FUNCTION log_pipeline_run(p text, o boolean, e jsonb) RETURNS void LANGUAGE sql AS
  $f$ INSERT INTO pipeline_runs (pipeline, ok, extra) VALUES (p, o, e) $f$;
CREATE FUNCTION refresh_sold_pack_work() RETURNS integer LANGUAGE plpgsql AS $f$
BEGIN
  IF EXISTS (SELECT 1 FROM _calls WHERE what = 'break') THEN RAISE EXCEPTION 'full walk failed'; END IF;
  INSERT INTO _calls VALUES ('full'); RETURN 7;
END $f$;
CREATE FUNCTION seed_sold_pack_pulls(p_max int) RETURNS integer LANGUAGE sql AS $f$ SELECT 0 $f$;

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

DO $seed$
DECLARE
  ts uuid := '95f28a17-224a-4025-96ad-adf8a4c63bfd';
  ad uuid := 'dee28451-5d62-409e-a1ad-a83f763ac070';
BEGIN
  INSERT INTO saved_wallets VALUES ('0xold', now() - interval '90 days'), ('0xnew', now() - interval '1 hour'),
    -- saved long ago under one collection and again today: its history is re-read
    ('0xboth', now() - interval '90 days'), ('0xboth', now() - interval '1 hour');
  INSERT INTO pack_purchases VALUES
    (ts, '1', NULL, '0xold', now() - interval '1 hour'),     -- in
    (ts, '2', NULL, '0xold', now() - interval '10 days'),    -- old sale of an old wallet: the daily walk's job
    (ts, '3', NULL, '0xnew', now() - interval '400 days'),   -- in: newly saved wallet
    (ts, '4', 'nba', '0xold', now() - interval '1 hour'),    -- not a pack we track
    (ts, 'x5', NULL, '0xold', now() - interval '1 hour'),    -- not numeric
    (ts, '6', NULL, '0xother', now() - interval '1 hour'),   -- not a saved wallet
    (ts, '7', NULL, '0xboth', now() - interval '400 days');  -- in
  INSERT INTO topshot_pack_sales_history VALUES ('10', true, '0xold', now() - interval '1 day'),
    ('11', false, '0xold', now() - interval '1 day');        -- a listing that did not sell
  INSERT INTO allday_pack_sales_history VALUES ('20', true, '0xold', now() - interval '1 day');
  -- box 30 is on the list from long ago and was opened today; 31 is inside it, 32 inside 31
  INSERT INTO sold_pack_work VALUES (ts, '30', 0), (ts, '40', 0);
  INSERT INTO pack_box_contents VALUES (ts, '30', '31', now() - interval '1 hour'), (ts, '31', '32', now() - interval '1 hour'),
    (ts, '40', '41', now() - interval '30 days');            -- opened long ago: already walked
END $seed$;

SELECT _assert_eq(refresh_sold_pack_work_recent()::text, '7', 'adds only the new packs');
SELECT _assert_eq((SELECT string_agg(pack_nft_id || ':' || depth, ',' ORDER BY pack_nft_id::int) FROM sold_pack_work),
  '1:0,3:0,7:0,10:0,20:0,30:0,31:1,32:2,40:0', 'recent sales, a newly saved wallet''s whole history, and a newly opened box');
SELECT _assert_eq(refresh_sold_pack_work_recent()::text, '0', 'a second run adds nothing');

-- the runner: full first, then recent, then full again once 23 h have passed or the last full failed
SELECT run_seed_sold_pack_pulls();
SELECT _assert_eq((SELECT count(*)::text FROM _calls WHERE what = 'full'), '1', 'no full walk on record: runs the full walk');
SELECT run_seed_sold_pack_pulls();
SELECT _assert_eq((SELECT count(*)::text FROM _calls WHERE what = 'full'), '1', 'a full walk within 23 h: runs the recent half');
SELECT _assert_eq((SELECT count(*)::text FROM pipeline_runs WHERE extra->>'work_scope' = 'recent' AND ok), '1', 'and says so');
UPDATE pipeline_runs SET started_at = now() - interval '24 hours';
INSERT INTO _calls VALUES ('break');
SELECT run_seed_sold_pack_pulls();
SELECT _assert_eq((SELECT count(*)::text FROM pipeline_runs WHERE NOT ok AND extra->>'error' LIKE 'refresh: full walk failed%'), '1', 'a failed full walk is recorded as failed');
DELETE FROM _calls WHERE what = 'break';
SELECT run_seed_sold_pack_pulls();
SELECT _assert_eq((SELECT count(*)::text FROM _calls WHERE what = 'full'), '2', 'and retried on the next run');

SELECT '✓ refresh_sold_pack_work_recent invariants pass' AS result;
ROLLBACK;
