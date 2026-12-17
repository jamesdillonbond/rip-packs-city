-- audit_20261216_fast_break_atlas_lane_cron
--
-- Schedules and cadence rows for the two lanes created in
-- audit_20261216_fast_break_atlas_lane_and_market_summary_check.
--
--   rpc-fast-break-atlas               18,48 * * * *    SELECT public.fast_break_atlas_tick()
--     Every 30 minutes; each tick is a handful of row writes and at most 7 pg_net requests. Minutes 18 and
--     48 are off the banned anchors (0, 1, 20, 21, 40, 41); :18 held 23 jobs on 12-16, the least of :02-:19.
--   rpc-topshot-market-summary-check   23 10,11 * * *   SELECT public.topshot_market_summary_check_tick()
--     2:23 AM PT asks Top Shot for its trailing-24 h summary; 3:23 AM PT collects it (the function waits
--     at least 30 minutes so the sale indexers have reached the window's end) and counts RPC's side.
--
-- Revert: SELECT cron.unschedule('rpc-fast-break-atlas'); SELECT cron.unschedule('rpc-topshot-market-summary-check');
--         UPDATE public.pipeline_cadence_watchlist SET is_active = false
--          WHERE pipeline IN ('fast-break-atlas', 'topshot-market-summary-check');
SELECT cron.schedule('rpc-fast-break-atlas', '18,48 * * * *', $c$SELECT public.fast_break_atlas_tick()$c$);
SELECT cron.schedule('rpc-topshot-market-summary-check', '23 10,11 * * *', $c$SELECT public.topshot_market_summary_check_tick()$c$);

INSERT INTO public.pipeline_cadence_watchlist (pipeline, max_silent_minutes, severity, notes, is_active, max_minutes_without_success)
VALUES ('fast-break-atlas', 120, 'info',
        'pg_cron rpc-fast-break-atlas (18,48 * * * *) since 2026-12-16. Fast Break contests, nightly objectives and Pro requirements from Atlas GameEngineService (fast_break_atlas_tick); logs every tick. Silence = 4 missed ticks. ok=false = every answer collected that tick failed, or one was unreadable; one failed request among good ones stays ok and is retried. extra.nights_differ > 0 = Atlas and another writer disagree on a night''s targets (never overwritten; read extra.differ_sample).',
        true, 360)
ON CONFLICT (pipeline) DO NOTHING;
INSERT INTO public.pipeline_cadence_watchlist (pipeline, max_silent_minutes, severity, notes, is_active, max_minutes_without_success)
VALUES ('topshot-market-summary-check', 1560, 'info',
        'pg_cron rpc-topshot-market-summary-check (23 10,11 * * * UTC) since 2026-12-16. One row a day: Top Shot''s own trailing-24 h marketplace summary (Atlas GetMarketplaceSummary) against RPC sales + pack_purchases over the same window (topshot_market_summary_checks). RECORD-ONLY: ok = the comparison was made; extra.within_band (2 % purchases / 3 % volume) is unvalidated until a week of rows exists. ok=false = Top Shot''s summary could not be read.',
        true, 3000)
ON CONFLICT (pipeline) DO NOTHING;
