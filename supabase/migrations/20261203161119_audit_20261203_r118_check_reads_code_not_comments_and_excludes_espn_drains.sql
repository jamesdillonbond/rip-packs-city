-- anon-exec: unchanged (check_when_others_timeout_blind) — CREATE OR REPLACE of an existing fn; ACL preserved (service_role + postgres only), read from proacl 2026-12-03 before this write.
-- 2026-12-03 ~8:15 AM PT (Claude Code + Trevor; overnight handoff 12-03 item 1, "R118 names 8 functions").
-- Base: live prosrc md5 8bd6fb50ce62df0ea52b1acd4ab2035d = the body of 20261110060836, checked first.
--
-- Two changes, both to the CHECK; no flagged function's handler is changed.
--
-- (1) The keyword pre-filter and the handler count now read the body with `--` comments removed.
--     The three FMV offer-pull TRIGGERS (fmv_snapshots_pull_{allday,topshot}_thin_to_best_offer,
--     fmv_snapshots_pull_panini_low_to_best_offer) were flagged ONLY because their authors' comment
--     "a per-row trigger must not swallow a statement_timeout" contains `statement_timeout`. Their
--     code never touches pipeline_runs / log_pipeline_run / 999 / 57014; the handler is a bare
--     `null;` around a best-effort fmv_offer_pull_log insert and records nothing. Same defect the
--     repo guard had and fixed on 2026-09-20 (body-scoped RECORDING test; testing-and-ci.md).
--     Measured over every public plpgsql function before this write: comment stripping drops exactly
--     those 3 (+ autograph_sweep_tick, already excluded) and ADDS none.
--
-- (2) Five ESPN drains join the per-item-loop exclusion list. Each one's single WHEN OTHERS sits
--     inside the FOR loop over drained pg_net answers, stamps that item's row 'error' and continues;
--     log_pipeline_run runs AFTER the loop, outside any handler. Catching a 57014 there would let the
--     remaining items run with the timer disarmed (it is not re-armed after a catch). The handoff's
--     proposed fix (`WHEN query_canceled OR OTHERS`) would have been that defect. Each body already
--     carries its author's `when-others-timeout-blind: intentional` comment saying the same.
--
-- Expected after apply: check_when_others_timeout_blind() = [].
-- Revert: re-apply the body from 20261110060836.
CREATE OR REPLACE FUNCTION public.check_when_others_timeout_blind()
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
  SELECT coalesce(jsonb_agg(jsonb_build_object(
           'kind', 'when_others_handler_blind_to_query_canceled',
           'function', f.proname,
           'handlers', public.r118_blind_handler_count(f.src),
           'detail', 'PL/pgSQL WHEN OTHERS excludes QUERY_CANCELED: a statement_timeout kill escapes this handler and the row/sentinel it promises is never written. Use WHEN query_canceled OR OTHERS for record-and-exit handlers; if this handler sits in a per-item loop with real statements, add the function to the exclusion list with the loop argument. A handler whose only statement is <ident> := NULL is read as a parse guard and does not count (r118_blind_handler_count). The body is read with -- comments removed.'
         ) ORDER BY f.proname), '[]'::jsonb)
  FROM (
    -- 2026-12-03: read CODE, not comments — a comment naming statement_timeout is not a recorder.
    SELECT p.proname, regexp_replace(p.prosrc, '--[^\n]*', '', 'g') AS src
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
      AND p.prolang = (SELECT oid FROM pg_language WHERE lanname = 'plpgsql')
  ) f
  WHERE f.src ~* 'EXCEPTION\s+WHEN\s+OTHERS\s+THEN'
    AND f.src !~* 'WHEN\s+query_canceled'
    AND f.src ~* 'log_pipeline_run|pipeline_runs|999|statement_timeout|57014|query_canceled'
    AND public.r118_blind_handler_count(f.src) > 0
    AND f.proname NOT IN (
      -- swallow-and-continue loops with real statements in the handler, classified
      -- 2026-09-20 (R118 batch two header). collect_pack_nft_identity left this list
      -- 2026-10-02: its handler is a null-assignment guard, which the rule reads by SHAPE.
      'atlas_editions_drain', 'atlas_market_drain', 'bulk_insert_pinnacle_sales',
      'public_board_liveness_sweep', 'reconcile_all_seeded_wallet_stats',
      'refresh_series_detail_rollup', 'remap_topshot_wmc_from_onchain_map', 'analytics_smoke_run',
      'resolve_moment_id', 'submit_allow_list_request', 'roll_pack_ask_hourly_low',
      -- 2026-10-10: run_chain_arrival_refloor (20261010231932) — its one WHEN OTHERS wraps the
      -- base64/jsonb decode of ONE pg_net answer inside the per-request collect LOOP; the handler
      -- marks that request 'failed' and CONTINUEs to the next. Catching a 57014 there would let
      -- the remaining requests run past the 60 s budget (the timer is not re-armed after a catch).
      -- The run's own record is written by log_pipeline_run AFTER the loop, outside any handler.
      'run_chain_arrival_refloor',
      -- 2026-10-21: autograph_sweep_tick (20261020030228) — its one WHEN OTHERS sits inside the
      -- per-answer drain LOOP: it counts the page bad, keeps SQLERRM, stamps that request's row
      -- 'parse_or_write: …' and the loop CONTINUES to the next answer. Catching a 57014 there would
      -- let the remaining pages run with the timer disarmed; a kill must end the tick (the next tick
      -- retries). The function writes no pipeline_runs row of its own, so no record is lost.
      'autograph_sweep_tick',
      -- 2026-11-08: espn_gamelog_drain (20261108174208) — its one WHEN OTHERS sits inside the
      -- per-request drain LOOP: it marks that ESPN answer failed and CONTINUEs. A 57014 must end the
      -- tick (the request stays undrained and is retried); log_pipeline_run runs after the loop.
      'espn_gamelog_drain',
      -- 2026-11-09: candy_collections_discover_collect (20261108215922) — its one WHEN OTHERS is a
      -- per-account parse guard inside the account LOOP: a malformed account is counted and named
      -- and the rest still load. A 57014 must abort the whole collect (nothing commits, the next
      -- day's begin/collect pair retries); log_pipeline_run runs after the loop, outside any handler.
      'candy_collections_discover_collect',
      -- 2026-12-03: five ESPN drains, same per-request shape as espn_gamelog_drain. Each one's single
      -- WHEN OTHERS sits inside the FOR loop over drained pg_net answers, stamps that item's fetch /
      -- request row 'error' and CONTINUEs; log_pipeline_run runs after the loop, outside any handler.
      -- A 57014 must end the tick (undrained items stay 'requested' / drained_at NULL and are retried).
      --   moment_gamelog_drain (20261126021927; ≤60 requests), espn_soccer_scoreboard_drain
      --   (20261126165600; ≤60 dates), espn_soccer_athlete_stats_drain (20261126184303; ≤120),
      --   espn_mma_scoreboard_drain (20261126191332; ≤12 years), nba_espn_roster_sync
      --   (20261128191759; ≤30 teams/day).
      'moment_gamelog_drain', 'espn_soccer_scoreboard_drain', 'espn_soccer_athlete_stats_drain',
      'espn_mma_scoreboard_drain', 'nba_espn_roster_sync'
    );
$function$;
