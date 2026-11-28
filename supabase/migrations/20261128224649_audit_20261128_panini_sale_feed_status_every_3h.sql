-- audit_20261128_panini_sale_feed_status_every_3h
--
-- WHY (Claude Code, 2026-11-28 afternoon; inbox 2026-11-28T2153Z, the daytime monitor's statement-timeout recurrence).
-- refresh_panini_sale_feed_status (pg_cron 714, hourly at :53) aggregates every panini_card_serials row (6.57M rows,
-- 8.7 GB heap) for five counters. Measured today: ~790k buffers per run (EXPLAIN ANALYZE: 95k heap fetches per worker,
-- 43k disk reads = 10.5 s of IO, 8.3 s with 2 workers) and 3.2 s warm via the function. Production runs are cold and
-- serial (PL/pgSQL SELECT INTO runs without parallel workers): p50 34.8 s (11-25) -> 48.7 s (11-28), max 117 s against
-- a 120 s kill; 2 of today's 12 runs were killed. The cost is fixed per run and grows with the table, so a cheaper SLOT
-- (#253's :53 move) cannot hold it. The lever is the NUMBER of runs.
-- Its only reader is the public panini-squeeze sale_price_feed disclosure. Its time-sensitive field is feed_ok ("a sale
-- in the last 3 days"); the counts are labelled floors. An hourly refresh buys nothing a 3-hourly one does not.
--
-- WHAT. Job 714 runs every 3 h at :53 (8 runs/day instead of 24, about -12M buffers/day). The view's snapshot window
-- grows 2h15m -> 6h15m, the same rule as before (2 periods + 15 min), so one missed tick still serves the snapshot and
-- never the live 6.5M-row fallback inside an anon request. The view is otherwise byte-for-byte the live definition
-- (re-read 11-28), recreated WITH (security_invoker = on) because CREATE OR REPLACE VIEW resets reloptions. The cadence
-- watchlist rescales by the ratio 20261115034156 used (3 periods + 5 / 4 periods + 5): 545 silent / 725 without success.
-- A cadence change is also an alarm change (cron-and-schedulers.md).
--
-- REVERT: SELECT cron.alter_job(714, schedule := '53 * * * *'); recreate the view with '02:15:00' (20261110222110);
--         UPDATE public.pipeline_cadence_watchlist SET max_silent_minutes = 185, max_minutes_without_success = 245
--         WHERE pipeline = 'panini-sale-feed-status-refresh';

SET lock_timeout = '3s';

CREATE OR REPLACE VIEW public.panini_sale_feed_status WITH (security_invoker = on) AS
 WITH snap AS (
         SELECT panini_sale_feed_status_snapshot.newest_sale_at,
            panini_sale_feed_status_snapshot.total_serials,
            panini_sale_feed_status_snapshot.priced_serials,
            panini_sale_feed_status_snapshot.preserved_fossils,
            panini_sale_feed_status_snapshot.sales_recorded_7d,
            panini_sale_feed_status_snapshot.computed_at
           FROM panini_sale_feed_status_snapshot
          WHERE panini_sale_feed_status_snapshot.computed_at > (now() - '06:15:00'::interval)
        ), live AS (
         SELECT l.newest_sale_at,
            l.total_serials,
            l.priced_serials,
            l.preserved_fossils,
            l.sales_recorded_7d,
            l.computed_at
           FROM ( SELECT max(panini_card_serials.last_sale_at) AS newest_sale_at,
                    count(*) AS total_serials,
                    count(*) FILTER (WHERE panini_card_serials.last_sale_usd IS NOT NULL) AS priced_serials,
                    count(*) FILTER (WHERE panini_card_serials.last_sale_preserved_at IS NOT NULL) AS preserved_fossils,
                    count(*) FILTER (WHERE panini_card_serials.last_sale_at > (now() - '7 days'::interval)) AS sales_recorded_7d,
                    now() AS computed_at
                   FROM panini_card_serials) l
          WHERE NOT (EXISTS ( SELECT 1
                   FROM snap))
        ), supply AS (
         SELECT snap.newest_sale_at,
            snap.total_serials,
            snap.priced_serials,
            snap.preserved_fossils,
            snap.sales_recorded_7d,
            snap.computed_at,
            'snapshot'::text AS status_source
           FROM snap
        UNION ALL
         SELECT live.newest_sale_at,
            live.total_serials,
            live.priced_serials,
            live.preserved_fossils,
            live.sales_recorded_7d,
            live.computed_at,
            'live'::text AS status_source
           FROM live
        )
 SELECT newest_sale_at::date AS last_supplied_on,
    CURRENT_DATE - newest_sale_at::date AS days_since_last_supplied,
    total_serials,
    priced_serials,
    preserved_fossils,
    round(100.0 * priced_serials::numeric / NULLIF(total_serials, 0)::numeric, 2) AS pct_serials_priced,
    newest_sale_at > (now() - '3 days'::interval) AS feed_ok,
    newest_sale_at,
    sales_recorded_7d,
    'nftSalesData (SALES HISTORY tab), since 2026-08-08'::text AS feed_source,
    status_source,
    computed_at AS status_computed_at
   FROM supply;

SELECT cron.alter_job(714, schedule := '53 */3 * * *');

UPDATE public.pipeline_cadence_watchlist
   SET max_silent_minutes = 545,
       max_minutes_without_success = 725,
       notes = notes || ' | 2026-11-28: rescaled to the 3-hourly period (job 714 1 h -> 3 h): 545 silent / 725 without success, ~3 periods, so one missed tick (which the view''s 6h15m window absorbs) does not WARN.'
 WHERE pipeline = 'panini-sale-feed-status-refresh'
   AND max_silent_minutes = 185;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_class WHERE relname = 'panini_sale_feed_status' AND reloptions @> ARRAY['security_invoker=on']) THEN
    RAISE EXCEPTION 'panini_sale_feed_status lost security_invoker';
  END IF;
  IF pg_get_viewdef('public.panini_sale_feed_status'::regclass) NOT LIKE '%06:15:00%' THEN
    RAISE EXCEPTION 'view window not widened';
  END IF;
  IF (SELECT schedule FROM cron.job WHERE jobid = 714) <> '53 */3 * * *' THEN
    RAISE EXCEPTION 'job 714 schedule not moved';
  END IF;
  IF (SELECT max_silent_minutes FROM public.pipeline_cadence_watchlist WHERE pipeline = 'panini-sale-feed-status-refresh') <> 545 THEN
    RAISE EXCEPTION 'watchlist not rescaled';
  END IF;
  IF has_table_privilege('anon', 'public.panini_sale_feed_status', 'SELECT') THEN
    RAISE EXCEPTION 'panini_sale_feed_status is anon-readable';
  END IF;
END $$;
