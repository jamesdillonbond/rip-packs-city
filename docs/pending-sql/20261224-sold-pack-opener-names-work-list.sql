-- audit_20261224: run_sold_pack_opener_names() reads the sold-pack work list instead of
-- re-deriving every sold pack's opener; rpc-allday-pull-sales-naming leaves minute 27.
--
-- 2026-12-24 (PT, late morning; Claude Code cloud, evening-audit thread, Trevor "Keep going").
--
-- 1. WHY (opener names). When the username lane has nothing in flight, the function rebuilt the
--    whole scope on every run: every pack a saved wallet sold (three sources, ~44k packs), one
--    pack_rips probe per pack, then the username join, to find the few openers with no username.
--    Measured 12-13: 49 s warm, 226k buffers, zero candidates. 72 h to 7:50 AM PT 12-24: 25 runs,
--    3 killed at the 120 s pg_cron cap, 3 more at 100 s or over, 0 names asked. Its two sibling
--    lanes had the same shape and were moved to sold_pack_work on 11-27 (20261127233707: 30-120 s
--    a tick -> 3-9 s). This one was split out forty minutes before that table existed and was
--    never moved.
--
--    WHAT. sold_pack_work gains names_next_at. Each run takes at most 6,000 DUE packs (oldest
--    due first), probes pack_rips for those only, and re-schedules each one:
--      no rip on record ............ 24 h (7 days once the pack has been on the list a week)
--      opener has a username ....... 30 days
--      opener looked up, no name ... 14 days after that attempt (the rule the old body applied)
--      opener asked this run ....... 6 h (the username lane has written its answer by then)
--      candidate the 25-name cap
--      left out .................... stays due, at the back of the due order
--    The 25-name batch, the "only when the lane has nothing in flight" gate, the container
--    search's openers and the 14-day retry are unchanged. A failed ask rolls the re-scheduling
--    back with it (one guarded block), so a pack is never pushed out on a run that asked nothing.
--
--    SCOPE, read 11:20 AM PT 12-24: sold_pack_work (47,476 rows; 1,877 are a sold box's inner
--    packs) is refreshed hourly from the same three sources with the same predicates
--    (refresh_sold_pack_work, 20261127233707). pack_purchases sold by a saved wallet: Top Shot
--    11,067, All Day 43, no other collection and no non-numeric pack id, so nothing the old body
--    read is outside the list. The list is wider by the inner packs of sold boxes.
--
--    COST, read 11:22 AM PT 12-24 (EXPLAIN ANALYZE of the probe over 1,000 list packs): 3,982
--    pack_rips buffers (1,027 from disk) + 1,419 wallet_usernames buffers, 1.6 s. A 6,000-pack
--    run is about 32k buffers; the whole list is due once after this migration and drains in
--    8 runs (one day), then a run reads only what came due.
--
--    Capacity: 8 runs a day x 6,000 = 48,000 looks a day against a list of 47,476 whose
--    shortest steady interval is 7 days for all but packs first seen this week.
--
-- 2. WHY (All Day naming). rpc-allday-pull-sales-naming (job 964) runs once a day at 20:27 UTC.
--    Minute 27 of that hour starts 35 jobs, the most of any minute in the hour (read 11:11 AM PT
--    12-24); the 12:27 PM PT stall on 12-23 dropped 31 job starts and this job lost its day.
--    Minute 40 starts 20. The missed-slot check restarts a job's clock when its schedule changes.
--
-- Base (live prosrc read 11:10 AM PT 12-24): run_sold_pack_opener_names md5
-- 2d4211a25e9f42b99d58d891be2996c2 (the 20261127231156 body).
--
-- anon-exec: unchanged (run_sold_pack_opener_names) — CREATE OR REPLACE of an existing fn; ACL preserved, verified anon=false and authenticated=false with has_function_privilege at 11:11 AM PT 12-24.
--
-- REVERT:
--   SELECT cron.alter_job(job_id := (SELECT jobid FROM cron.job WHERE jobname = 'rpc-allday-pull-sales-naming'), schedule := '27 20 * * *');
--   re-apply run_sold_pack_opener_names() from 20261127231156 (line 64), then
--   DROP INDEX public.sold_pack_work_names_next_idx; ALTER TABLE public.sold_pack_work DROP COLUMN names_next_at;

SET LOCAL lock_timeout = '3s';

DO $mig$
BEGIN
  IF (SELECT md5(prosrc) FROM pg_proc WHERE oid = 'public.run_sold_pack_opener_names()'::regprocedure)
     IS DISTINCT FROM '2d4211a25e9f42b99d58d891be2996c2' THEN
    RAISE EXCEPTION 'base drifted: run_sold_pack_opener_names is not the 20261127231156 body';
  END IF;
  IF (SELECT schedule FROM cron.job WHERE jobname = 'rpc-allday-pull-sales-naming') IS DISTINCT FROM '27 20 * * *' THEN
    RAISE EXCEPTION 'rpc-allday-pull-sales-naming is not on 27 20 * * *';
  END IF;
END
$mig$;

ALTER TABLE public.sold_pack_work ADD COLUMN names_next_at timestamptz NOT NULL DEFAULT now();
CREATE INDEX sold_pack_work_names_next_idx ON public.sold_pack_work (names_next_at);
COMMENT ON COLUMN public.sold_pack_work.names_next_at IS
  'When run_sold_pack_opener_names() next looks at this pack for an opener with no username on record.';

CREATE OR REPLACE FUNCTION public.run_sold_pack_opener_names()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $fn$
DECLARE
  c_batch constant integer := 6000;
  v_wallets text[]; v_names integer := 0; v_names_err text;
  v_examined integer; v_still_due integer; v_in_flight boolean;
BEGIN
  -- openers of sold packs with no username on record: one Atlas profile batch (<= 25) per run,
  -- dispatched into member_wallet_username_requests so resolve_member_wallet_usernames_via_atlas
  -- (pg_cron rpc-member-wallet-usernames-atlas) collects it and writes wallet_usernames -- only when
  -- that lane has nothing in flight, so it never doubles its request rate.
  --
  -- The packs come from sold_pack_work, DUE ones only (names_next_at), at most c_batch a run, and
  -- each examined pack is re-scheduled in the same statement (header of 20261224 migration).
  BEGIN
    v_in_flight := EXISTS (SELECT 1 FROM public.member_wallet_username_requests WHERE drained_at IS NULL);
    IF NOT v_in_flight THEN
      WITH due AS MATERIALIZED (
        SELECT w.collection_id, w.pack_nft_id, w.first_seen_at
          FROM public.sold_pack_work w
         WHERE w.names_next_at <= now()
         ORDER BY w.names_next_at, w.collection_id, w.pack_nft_id
         LIMIT c_batch
      ), seen AS MATERIALIZED (
        SELECT d.collection_id, d.pack_nft_id, d.first_seen_at, r.opener_address AS w,
               wu.wallet_addr IS NOT NULL AS has_row, wu.username, wu.last_attempted_at
          FROM due d
          LEFT JOIN LATERAL (SELECT r0.opener_address FROM public.pack_rips r0
                              WHERE r0.pack_nft_id = d.pack_nft_id LIMIT 1) r ON true
          LEFT JOIN public.wallet_usernames wu ON wu.wallet_addr = r.opener_address
      ), cand AS MATERIALIZED (
        SELECT o.w
          FROM (
            SELECT s.w FROM seen s
             WHERE s.w ~ '^0x[0-9a-f]{16}$'
               AND (NOT s.has_row
                    OR (s.username IS NULL AND (s.last_attempted_at IS NULL OR s.last_attempted_at < now() - interval '14 days')))
            UNION
            SELECT c.opener_address
              FROM public.sold_container_open_search c
              LEFT JOIN public.wallet_usernames wu ON wu.wallet_addr = c.opener_address
             WHERE c.opener_address ~ '^0x[0-9a-f]{16}$'
               AND (wu.wallet_addr IS NULL
                    OR (wu.username IS NULL AND (wu.last_attempted_at IS NULL OR wu.last_attempted_at < now() - interval '14 days')))
          ) o
         ORDER BY o.w
         LIMIT 25
      ), upd AS (
        UPDATE public.sold_pack_work t
           SET names_next_at = CASE
                 WHEN s.w IS NULL THEN
                   now() + CASE WHEN s.first_seen_at < now() - interval '7 days'
                                THEN interval '7 days' ELSE interval '24 hours' END
                 WHEN s.w !~ '^0x[0-9a-f]{16}$' THEN now() + interval '30 days'
                 WHEN s.has_row AND s.username IS NOT NULL THEN now() + interval '30 days'
                 WHEN s.has_row AND s.username IS NULL AND s.last_attempted_at >= now() - interval '14 days'
                   THEN s.last_attempted_at + interval '14 days'
                 WHEN s.w IN (SELECT c.w FROM cand c) THEN now() + interval '6 hours'
                 ELSE now()  -- a candidate the 25-name cap left out: still due, behind the older stamps
               END
          FROM seen s
         WHERE t.collection_id = s.collection_id AND t.pack_nft_id = s.pack_nft_id
        RETURNING 1
      )
      SELECT (SELECT array_agg(c.w ORDER BY c.w) FROM cand c), (SELECT count(*) FROM upd)
        INTO v_wallets, v_examined;

      IF v_wallets IS NOT NULL THEN
        INSERT INTO public.member_wallet_username_requests (request_id, wallets)
        VALUES (net.http_post(
                  url := public.atlas_public_base('nba', 'run_sold_pack_opener_names') || 'ProfileService/SearchUserProfiles',
                  body := jsonb_build_object('product', 'nba', 'flow_addresses', to_jsonb(v_wallets)),
                  headers := public.atlas_market_headers('nba'),
                  timeout_milliseconds := 15000),
                v_wallets);
        v_names := cardinality(v_wallets);
      END IF;
    END IF;
    SELECT count(*) INTO v_still_due FROM public.sold_pack_work WHERE names_next_at <= now();
  EXCEPTION WHEN query_canceled OR OTHERS THEN
    -- the block's writes are rolled back with it: no pack was re-scheduled on a run that failed
    v_names_err := left(SQLERRM, 300);
    v_names := 0;
    v_examined := NULL;
    v_still_due := NULL;
  END;

  PERFORM public.log_pipeline_run('sold-pack-opener-names', v_names_err IS NULL,
    jsonb_build_object('opener_names_asked', v_names, 'packs_examined', v_examined, 'packs_still_due', v_still_due,
                       'lane_in_flight', v_in_flight, 'error', v_names_err, 'via', 'pg_cron'));
  RETURN jsonb_build_object('opener_names_asked', v_names, 'packs_examined', v_examined, 'packs_still_due', v_still_due,
                            'lane_in_flight', v_in_flight, 'error', v_names_err);
END
$fn$;

SELECT cron.alter_job(
  job_id := (SELECT jobid FROM cron.job WHERE jobname = 'rpc-allday-pull-sales-naming'),
  schedule := '40 20 * * *');

DO $post$
BEGIN
  IF has_function_privilege('anon', 'public.run_sold_pack_opener_names()', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.run_sold_pack_opener_names()', 'EXECUTE') THEN
    RAISE EXCEPTION 'run_sold_pack_opener_names is executable by anon or authenticated';
  END IF;
  IF (SELECT schedule FROM cron.job WHERE jobname = 'rpc-allday-pull-sales-naming') IS DISTINCT FROM '40 20 * * *' THEN
    RAISE EXCEPTION 'rpc-allday-pull-sales-naming did not move';
  END IF;
END
$post$;
