-- audit_20261207_wallet_pack_value_cache_heaviest_wallets_first
--
-- pg_cron job 913 (16 * * * *, postgres, statement cap 120 s) runs
-- refresh_wallet_pack_value_cache(90): a 90 s time budget checked BEFORE each wallet, so the
-- run's worst case is 90 s + the slowest single wallet + the snapshot step. It died at the
-- 120 s cap 4 times in 14 days (11-29 11:16 AM and 1:16 PM, 12-02 5:16 PM, 12-07 1:16 AM PT),
-- every time inside get_wallet_pack_history's main statement.
--
-- Measured 12-07 ~10:30 AM PT: 62 wallets, ~1.5 s each, but three hold 2,000+ packs and one
-- costs 19.0 s / 1,503,462 buffers warm (EXPLAIN ANALYZE of wallet_held_pack_value) -- 20.3 s
-- in the 10:16 AM production run (cache computed_at gaps). The old order (stalest first) puts
-- that wallet wherever the previous run left it; once an over-budget or killed run shifts
-- the order, it can start near the 90 s mark, and on a slow hour it then runs past 120 s.
-- The statement_timeout = 20s on the function is inert here: inside one CALL the timer is
-- armed once, at statement start.
--
-- Fix: order only. Never-computed wallets first; then wallets the last run did not reach
-- (older than 110 min); then heaviest first by the cached pack count. The whales run while
-- the clock is near zero, and the tail is the small wallets (<= 7.3 s observed). Every
-- wallet the old order processed in a run that fit is processed now; one that does not fit
-- goes first in the next run, as before. No other line of the body changes, and
-- CREATE OR REPLACE keeps the ACL (postgres, service_role EXECUTE).
--
-- Revert: re-apply the procedure from 20261126013806 (ORDER BY c.computed_at NULLS FIRST, s.addr).

CREATE OR REPLACE PROCEDURE public.refresh_wallet_pack_value_cache(IN p_budget_seconds integer DEFAULT 90)
LANGUAGE plpgsql
AS $$
DECLARE
  v_started timestamptz := clock_timestamp();
  w text;
  v jsonb;
  v_done integer := 0;
  v_failed integer := 0;
  v_left integer := 0;
  v_snap_started timestamptz;
  v_snap_candidates integer := 0;
  v_snap_filled integer := 0;
BEGIN
  FOR w IN
    SELECT s.addr
    FROM (SELECT DISTINCT lower(sw.wallet_addr) AS addr
          FROM public.saved_wallets sw
          WHERE sw.user_id IS NOT NULL AND sw.wallet_addr ~* '^0x[0-9a-f]{16}$') s
    LEFT JOIN public.wallet_pack_value_cache c ON c.wallet_addr = s.addr
    WHERE c.computed_at IS NULL OR c.computed_at < now() - interval '50 minutes'
    -- 12-07: never-computed first, then wallets the last run skipped (over budget or a
    -- kill), then the HEAVIEST wallets, so a whale runs while the clock is near zero.
    ORDER BY (c.computed_at IS NULL) DESC,
             (c.computed_at < now() - interval '110 minutes') DESC,
             COALESCE((c.value->>'count')::int, 0) DESC,
             s.addr
  LOOP
    IF clock_timestamp() - v_started > make_interval(secs => p_budget_seconds) THEN
      v_left := v_left + 1;
      CONTINUE;
    END IF;
    v := public.wallet_held_pack_value(w);
    IF v IS NULL OR v ? 'error' THEN
      v_failed := v_failed + 1;
    ELSE
      INSERT INTO public.wallet_pack_value_cache (wallet_addr, value, computed_at)
      VALUES (w, v, clock_timestamp())
      ON CONFLICT (wallet_addr) DO UPDATE SET value = EXCLUDED.value, computed_at = EXCLUDED.computed_at;
      v_done := v_done + 1;
    END IF;
    COMMIT;
  END LOOP;
  PERFORM public.log_pipeline_run('wallet-pack-value-cache', v_started, v_done + v_failed + v_left,
    v_done, v_failed, v_failed = 0, NULL, NULL, NULL, NULL,
    jsonb_build_object('filled', v_done, 'failed', v_failed, 'over_budget', v_left,
                       'seconds', round(extract(epoch FROM clock_timestamp() - v_started))));
  COMMIT;

  -- 11-25: today's portfolio snapshot pack columns, from the cache (was job 901).
  v_snap_started := clock_timestamp();
  SELECT count(*) INTO v_snap_candidates
    FROM public.portfolio_snapshots ps
   WHERE ps.snapshot_date = CURRENT_DATE AND ps.pack_low_ask_usd IS NULL;

  IF v_snap_candidates > 0 THEN
    WITH targets AS (
      SELECT ps.id, ps.owner_key
        FROM public.portfolio_snapshots ps
       WHERE ps.snapshot_date = CURRENT_DATE AND ps.pack_low_ask_usd IS NULL
    ), owner_wallets AS (
      SELECT DISTINCT sw.user_id::text AS owner_key, lower(sw.wallet_addr) AS addr
        FROM public.saved_wallets sw
       WHERE sw.wallet_addr ~* '^0x[0-9a-f]{16}$'
    ), agg AS (
      SELECT t.id,
             count(ow.addr) AS wallets,
             count(c.wallet_addr) FILTER (WHERE c.computed_at > now() - interval '2 hours'
                                            AND NOT (c.value ? 'error')) AS fresh,
             round(COALESCE(sum((c.value->>'capped_ask_usd')::numeric), 0), 2) AS low_ask,
             COALESCE(sum((c.value->>'count')::int), 0) AS held,
             COALESCE(sum((c.value->>'capped_ask_count')::int), 0) AS listed
        FROM targets t
        LEFT JOIN owner_wallets ow ON ow.owner_key = t.owner_key
        LEFT JOIN public.wallet_pack_value_cache c ON c.wallet_addr = ow.addr
       GROUP BY t.id
    )
    UPDATE public.portfolio_snapshots ps
       SET pack_low_ask_usd  = a.low_ask,
           pack_held_count   = a.held,
           pack_listed_count = a.listed
      FROM agg a
     WHERE ps.id = a.id
       AND a.fresh = a.wallets;
    GET DIAGNOSTICS v_snap_filled = ROW_COUNT;

    PERFORM public.log_pipeline_run('portfolio-snapshot-packs', v_snap_started, v_snap_candidates,
      v_snap_filled, v_snap_candidates - v_snap_filled, v_snap_filled = v_snap_candidates, NULL, NULL, NULL, NULL,
      jsonb_build_object('filled', v_snap_filled, 'unfilled', v_snap_candidates - v_snap_filled,
                         'source', 'wallet_pack_value_cache',
                         'seconds', round(extract(epoch FROM clock_timestamp() - v_snap_started))));
    COMMIT;
  END IF;
END
$$;
