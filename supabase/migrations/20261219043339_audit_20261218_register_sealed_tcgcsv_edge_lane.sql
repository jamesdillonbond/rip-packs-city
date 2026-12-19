-- 2026-12-18 · 8:33 PM PT — register pg_cron job 1020 `rpc-sealed-tcgcsv-ingest`
-- (edge fn `ingest-tcgcsv-sealed`) in edge_lane_watch, so the sentinel's
-- "UNREGISTERED edge lane" WARN stops firing for a lane that IS observed:
-- it logs pipeline `sealed-tcgcsv-ingest` (98/98 ok in the 73 h window,
-- already on pipeline_cadence_watchlist via 20261214013913).
-- Revert: DELETE FROM public.edge_lane_watch WHERE jobname = 'rpc-sealed-tcgcsv-ingest';
INSERT INTO public.edge_lane_watch (jobname, fn_name, observed_via, pipeline_name, severity, is_active, note)
SELECT 'rpc-sealed-tcgcsv-ingest', 'ingest-tcgcsv-sealed', 'pipeline_runs', 'sealed-tcgcsv-ingest', 'warn', true,
       'Covered by the sentinel pipeline arms + pipeline_cadence_watchlist (20261214013913). Registered 2026-12-18 after the unregistered-lane WARN; 98/98 ok runs in 73 h.'
WHERE NOT EXISTS (SELECT 1 FROM public.edge_lane_watch WHERE jobname = 'rpc-sealed-tcgcsv-ingest');

DO $$
BEGIN
  IF (SELECT count(*) FROM public.edge_lane_watch WHERE jobname = 'rpc-sealed-tcgcsv-ingest' AND is_active) <> 1 THEN
    RAISE EXCEPTION 'edge_lane_watch row for rpc-sealed-tcgcsv-ingest not exactly one';
  END IF;
END $$;
