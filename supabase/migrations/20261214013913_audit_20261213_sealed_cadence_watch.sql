-- 2026-12-13 PT (cloud): arm the cadence watch for the sealed-product lanes (docs/physical/README.md "Sealed product (TCGCSV)").
-- sealed-tcgcsv-ingest: pg_cron 1020 `7,17,27,37,47,57 0,1,21,22,23 * * *` UTC (1:07–5:57 PM PST); every tick logs, an idle
--   tick logs ok with 0 rows. The longest NORMAL gap is 5:57 PM → 1:07 PM PST = 1,150 min, so 1,440 (24 h) = a whole day missed.
-- sealed-release-alert: Vercel cron `13 2 * * *` (daily 6:13 PM PST); 1,560 (26 h) = one missed day plus slack.
-- Both 'info': internal tools, no public surface reads them.
-- Revert: DELETE FROM public.pipeline_cadence_watchlist WHERE pipeline IN ('sealed-tcgcsv-ingest','sealed-release-alert');
INSERT INTO public.pipeline_cadence_watchlist (pipeline, max_silent_minutes, severity, notes, is_active, max_minutes_without_success)
VALUES
  ('sealed-tcgcsv-ingest', 1440, 'info',
   'pg_cron rpc-sealed-tcgcsv-ingest (job 1020, every 10 min 21:07–01:57 UTC) -> edge fn ingest-tcgcsv-sealed, since 2026-12-13. Silence = no sealed prices for a day (the archive backfill can fill it later). ok=false = TCGCSV unreachable or a category name no longer matches (error names the closest real names).',
   true, 1440),
  ('sealed-release-alert', 1560, 'info',
   'Vercel cron /api/cron/sealed-release-alert (13 2 * * * UTC = 6:13 PM PST), since 2026-12-13. Silence = the release-week alert is not running. ok=false = candidate read failed or neither Telegram nor email accepted the alert.',
   true, 3000)
ON CONFLICT (pipeline) DO NOTHING;

DO $mig$
BEGIN
  IF (SELECT count(*) FROM public.pipeline_cadence_watchlist
      WHERE pipeline IN ('sealed-tcgcsv-ingest','sealed-release-alert') AND is_active) <> 2 THEN
    RAISE EXCEPTION 'post-condition: both sealed lanes must be on the cadence watchlist';
  END IF;
END
$mig$;
