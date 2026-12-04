-- audit_20261204_unmapped_dispatch_stamps_resolved_rows
--
-- Claude Code cloud, written 2026-12-04 ~7:45 AM PT (attended; Trevor approved the queue). One column
-- (topshot_index_unmapped_ids.resolved_at) and one function: topshot_index_unmapped_dispatch(p_max)
-- (pg_cron 738 rpc-topshot-index-unmapped-hydrate, '2-58/4 * * * *', as postgres).
--
-- WHY. A queue row whose id has since been mapped (the daily id map, or moments) was never retired, and the
-- dispatch re-checked every one of them on every tick. Measured 12-04 ~7:40 AM PT, read-only: the queue holds
-- 294,351 rows; 113,731 are already mapped; the dispatch SELECT read 46,942 candidate rows, found 46,939 of
-- them mapped, and sent 0: 146,269 buffers (141,893 of them id-map probes) for an empty answer, 360 times a
-- day. pg_stat_statements has the call at 345,231 blocks and 2.7 s mean over 17,633 calls. The lane itself is
-- healthy (360 runs in 24 h, 0 failed, 40 ids sent, backlog 0 to 8): this is cost, not a fault.
-- WHAT.
--   1. resolved_at: stamped on the stock ticks (:02 and :30) for every live row whose id is now in either
--      map. A row is LIVE while resolved_at is NULL or older than last_seen_at; the walk only moves
--      last_seen_at for an id it cannot place, so a row it re-queues is live again without the walk changing.
--   2. Every tick's dispatch reads live rows only, and keeps its three NOT EXISTS checks, so an id mapped
--      since the last stamp is still never sent.
--   3. The stock counts are taken from the live rows straight after the stamp, in the same block, so they need
--      no second pass over the maps: the stock tick still makes one probe per live row (what the count cost
--      before), and the other 13 ticks in each half hour stop probing resolved rows.
--   4. Each step has its own block. A failure in the stock step no longer rolls back the requests the dispatch
--      queued (it did: one block around both). After a statement_timeout kill in the dispatch the stock step
--      is skipped (the timer is not re-armed after a catch) and extra.stock_skipped says so.
--   5. rows_written is 0 after a failed dispatch (it kept the count of requests that had rolled back).
--   6. rpc.unmapped_stock_tick = on / off overrides the clock for one session (the pin's seam; SET LOCAL it to
--      force a stamp-and-count by hand). Unset means the clock.
-- extra gains resolved_stamped and stock_skipped; error text is now prefixed 'dispatch: ' or 'stock: '.
-- ONE BEHAVIOUR DIFFERENCE: a stamped row whose id later LEAVES both maps is not sent again until the walk
-- sees that id unplaced again (then last_seen_at passes the stamp). Before, the next tick would have sent it.
-- The stock counts leave such a row out for the same reason.
-- THE FIRST STOCK TICK stamps the 113,731 rows already resolved (one-off); every later one stamps the increment.
-- PROOF (local Postgres 16, supabase/tests/topshot_index_unmapped_dispatch.sql): eighteen planted defects each
-- fail the pin (the dispatch ignores the stamp; a stamped row never live again; every tick a stock tick; the
-- stock step run after a dispatch kill; either handler blind to a kill; rolled-back requests still counted;
-- the stamp or the dispatch blind to which collection holds the moment; counts that include stamped rows;
-- every mapped row stamped again each tick; predicted ids not first; the in-flight and no_nft waits shortened;
-- an uncovered set sent; the stamp skipping the moments map; NULL counts replaced by 0; the override ignored).
-- NOT COVERED BY THE PIN: the plan (EXPLAIN on production 12-04 7:46 AM PT: a nested loop, one
-- topshot_moment_id_editions_pkey probe per live row), and two sessions stamping at once.
--
-- anon-exec: unchanged (topshot_index_unmapped_dispatch) — CREATE OR REPLACE of an existing fn; ACL preserved, verified has_function_privilege anon=false, authenticated=false, postgres=true (read 12-04 7:46 AM PT, after the apply).
--
-- REVERT: re-apply the function body that hashes to 7a72b16c7550fc3741fa6e1c46c8862e (20261017161643 plus
--   the two later splices: the :02/:30 gate around the stock counts and WHEN query_canceled OR OTHERS), then
--   ALTER TABLE public.topshot_index_unmapped_ids DROP COLUMN resolved_at;

SET LOCAL lock_timeout = '3s';

DO $guard$
DECLARE v_md5 text;
BEGIN
  SELECT md5(trim(regexp_replace(prosrc, '\s+', ' ', 'g'))) INTO v_md5
    FROM pg_proc WHERE oid = 'public.topshot_index_unmapped_dispatch(integer)'::regprocedure;
  IF v_md5 IS DISTINCT FROM '7a72b16c7550fc3741fa6e1c46c8862e' AND v_md5 IS DISTINCT FROM '0667cc63635d727eae2d581c592c578f' THEN
    RAISE EXCEPTION 'topshot_index_unmapped_dispatch is not the body this was written against (md5 %); re-read it before replacing', v_md5;
  END IF;
END $guard$;

ALTER TABLE public.topshot_index_unmapped_ids ADD COLUMN IF NOT EXISTS resolved_at timestamptz;
COMMENT ON COLUMN public.topshot_index_unmapped_ids.resolved_at IS
  'When topshot_index_unmapped_dispatch last found this id mapped (the daily id map, or moments). A row is live while this is NULL or older than last_seen_at (the walk re-queued it). Stamped on the :02 / :30 ticks only. audit_20261204.';

CREATE OR REPLACE FUNCTION public.topshot_index_unmapped_dispatch(p_max integer DEFAULT 40)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_started timestamptz := clock_timestamp();
  r record; v_req bigint; v_n int := 0; v_backlog int; v_skipped int; v_unpredicted int; v_err text;
  v_resolved int; v_n1 int; v_n2 int;
  v_killed boolean := false;
  -- The stock ticks (:02 and :30): the only ticks that stamp resolved rows and count the stock.
  -- rpc.unmapped_stock_tick (on / off) overrides the clock for one session: the pin uses it, and an
  -- operator can force a stamp-and-count with SET LOCAL. Unset, or any other value, means the clock.
  v_force text := current_setting('rpc.unmapped_stock_tick', true);
  v_stock boolean := CASE v_force WHEN 'on' THEN true WHEN 'off' THEN false
                                  ELSE extract(minute FROM v_started)::int % 30 < 4 END;
  v_script text := encode(convert_to($cdc$import TopShot from 0x0b2a3299cc857e29
access(all) fun main(address: Address, id: UInt64): {String: String} {
  let acct = getAccount(address)
  let col = acct.capabilities.borrow<&{TopShot.MomentCollectionPublic}>(/public/MomentCollection) ?? panic("no collection")
  let nft = col.borrowMoment(id: id) ?? panic("no nft")
  let sub = TopShot.getMomentsSubedition(nftID: id)
  return {"setID": nft.data.setID.toString(), "playID": nft.data.playID.toString(), "serial": nft.data.serialNumber.toString(), "sub": sub == nil ? "" : sub!.toString()}
}$cdc$, 'UTF8'), 'base64');
BEGIN
  -- 2026-12-04: a queue row whose id has since been mapped was never retired, so every 4-minute tick
  -- probed all of them again: 46,939 of the 46,942 rows the dispatch read were already mapped, 141k
  -- buffers a tick to find 0 to send. Rows are now STAMPED resolved_at on the stock ticks and every
  -- tick skips a stamped row. A row is live again when the walk re-queues it (last_seen_at moves past
  -- the stamp). The dispatch keeps its three NOT EXISTS checks, so an id mapped since the last stamp
  -- is still never sent.
  -- Each step has its own block: a failure in the stock step no longer rolls back the requests the
  -- dispatch queued.
  BEGIN
    FOR r IN
      SELECT u.nft_id::text AS nft_id, u.wallet
        FROM public.topshot_index_unmapped_ids u
       WHERE (u.resolved_at IS NULL OR u.last_seen_at > u.resolved_at)
         AND NOT (u.predicted_set IS NOT NULL
                  AND (u.predicted_set < 219
                       OR EXISTS (SELECT 1 FROM public.topshot_index_dune_sets d WHERE d.set_id_onchain = u.predicted_set)))
         AND NOT EXISTS (SELECT 1 FROM public.moments m
                          WHERE m.nft_id = u.nft_id::text AND m.collection_id = '95f28a17-224a-4025-96ad-adf8a4c63bfd')
         AND NOT EXISTS (SELECT 1 FROM public.topshot_moment_id_editions t WHERE t.id = u.nft_id)
         AND NOT EXISTS (SELECT 1 FROM public.topshot_moment_hydrate_requests q
                          WHERE q.nft_id = u.nft_id::text
                            AND q.dispatched_at > now() - CASE
                                  WHEN q.outcome IN ('no_nft', 'no_collection') THEN interval '30 days'
                                  WHEN q.outcome IS NULL THEN interval '10 minutes'
                                  ELSE interval '1 day' END)
       ORDER BY (u.predicted_set IS NOT NULL) DESC, u.last_seen_at DESC, u.nft_id DESC
       LIMIT GREATEST(p_max, 0)
    LOOP
      v_req := net.http_post(
        url := 'https://rest-mainnet.onflow.org/v1/scripts?block_height=sealed',
        body := jsonb_build_object(
          'script', v_script,
          'arguments', jsonb_build_array(
            encode(convert_to('{"type":"Address","value":"' || r.wallet || '"}', 'UTF8'), 'base64'),
            encode(convert_to('{"type":"UInt64","value":"' || r.nft_id || '"}', 'UTF8'), 'base64'))),
        headers := '{"Content-Type":"application/json"}'::jsonb,
        timeout_milliseconds := 20000);
      INSERT INTO public.topshot_moment_hydrate_requests (request_id, nft_id, wallet) VALUES (v_req, r.nft_id, r.wallet);
      v_n := v_n + 1;
    END LOOP;
  EXCEPTION WHEN query_canceled OR OTHERS THEN
    v_err := 'dispatch: ' || left(SQLERRM, 280);
    -- the block rolled back: nothing it queued stayed queued
    v_n := 0;
    -- After a statement_timeout kill the timer is not re-armed, so nothing unbounded may run: the
    -- stock step is skipped.
    v_killed := (SQLSTATE = '57014');
  END;

  -- 2026-10-17: the stock work (~1.15 M buffers) runs on the :02/:30 ticks only; other ticks log NULL,
  -- never 0.
  IF v_stock AND NOT v_killed THEN
    BEGIN
      -- Stamp every live row whose id is now mapped (the daily id map, or moments). Two statements,
      -- each one indexed probe per live row, the plan the stock count used.
      UPDATE public.topshot_index_unmapped_ids u
         SET resolved_at = clock_timestamp()
       WHERE (u.resolved_at IS NULL OR u.last_seen_at > u.resolved_at)
         AND EXISTS (SELECT 1 FROM public.topshot_moment_id_editions t WHERE t.id = u.nft_id);
      GET DIAGNOSTICS v_n1 = ROW_COUNT;
      UPDATE public.topshot_index_unmapped_ids u
         SET resolved_at = clock_timestamp()
       WHERE (u.resolved_at IS NULL OR u.last_seen_at > u.resolved_at)
         AND EXISTS (SELECT 1 FROM public.moments m
                      WHERE m.nft_id = u.nft_id::text AND m.collection_id = '95f28a17-224a-4025-96ad-adf8a4c63bfd');
      GET DIAGNOSTICS v_n2 = ROW_COUNT;

      -- The stock is what is still live after the stamp above, in this same block: a live row is one
      -- that is in neither map as of this tick, so the counts need no second pass over the maps.
      SELECT count(*) FILTER (WHERE NOT skippable),
             count(*) FILTER (WHERE skippable),
             count(*) FILTER (WHERE predicted_at IS NULL)
        INTO v_backlog, v_skipped, v_unpredicted
        FROM (
          SELECT u.predicted_at,
                 (u.predicted_set IS NOT NULL
                  AND (u.predicted_set < 219
                       OR EXISTS (SELECT 1 FROM public.topshot_index_dune_sets d WHERE d.set_id_onchain = u.predicted_set))) AS skippable
            FROM public.topshot_index_unmapped_ids u
           WHERE (u.resolved_at IS NULL OR u.last_seen_at > u.resolved_at)
        ) x;
      -- assigned last: a step that fails above leaves every stock figure NULL
      v_resolved := v_n1 + v_n2;
    EXCEPTION WHEN query_canceled OR OTHERS THEN
      v_err := coalesce(v_err || ' | ', '') || 'stock: ' || left(SQLERRM, 280);
      -- the stamps rolled back with the block and nothing was counted: every stock figure is still NULL
    END;
  END IF;

  PERFORM public.log_pipeline_run('topshot-index-unmapped-hydrate', v_started, v_backlog, v_n, v_skipped,
    v_err IS NULL, v_err, 'nba_top_shot', NULL, NULL,
    jsonb_build_object('dispatched', v_n, 'backlog', v_backlog, 'skipped_predicted_uncovered', v_skipped,
                       'unpredicted', v_unpredicted, 'resolved_stamped', v_resolved,
                       'stock_skipped', (v_stock AND v_killed), 'via', 'pg_cron',
                       'duration_ms', (extract(epoch FROM clock_timestamp() - v_started) * 1000)::int));
  RETURN jsonb_build_object('dispatched', v_n, 'backlog', v_backlog, 'skipped_predicted_uncovered', v_skipped,
                            'unpredicted', v_unpredicted, 'resolved_stamped', v_resolved, 'error', v_err);
END
$function$;
