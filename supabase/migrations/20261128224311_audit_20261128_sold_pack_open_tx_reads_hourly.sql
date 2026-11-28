-- audit_20261128_sold_pack_open_tx_reads_hourly
-- The sold-pack open-tx drain is done: 2:40 PM PT 11-28, every readable sold pack (Top Shot and
-- All Day) with a rip and no pulls on record has been read at least once; the only ones left are
-- 323 Top Shot packs waiting on an http_429 retry, 0 never read, 0 in flight (outcomes: 4,792
-- pulls, 223 contents, 323 http_429). New work is only newly sold packs, so pg_cron 945
-- 'rpc-sold-pack-open-tx-reads' moves from '6-56/10 * * * *' to hourly ('6 * * * *'), same
-- name, same command (read from cron.job and md5-asserted, never retyped). Its
-- pipeline_cadence_watchlist row widens to the hourly sibling's (sold-pack-pull-seed: 150/360).
-- Revert: SELECT cron.alter_job(945, schedule := '6-56/10 * * * *');
--         UPDATE pipeline_cadence_watchlist SET max_silent_minutes = 40, max_minutes_without_success = 120
--          WHERE pipeline = 'sold-pack-open-tx-reads';
DO $mig$
DECLARE
  v_cmd text;
BEGIN
  SELECT command INTO v_cmd FROM cron.job WHERE jobname = 'rpc-sold-pack-open-tx-reads';
  IF v_cmd IS NULL THEN
    RAISE EXCEPTION 'rpc-sold-pack-open-tx-reads not found';
  END IF;
  IF md5(v_cmd) <> '87736665db4d22f5769d1d2e87c79600' THEN
    RAISE EXCEPTION 'rpc-sold-pack-open-tx-reads command changed since 11-28 2:40 PM PT check';
  END IF;
  PERFORM cron.schedule('rpc-sold-pack-open-tx-reads', '6 * * * *', v_cmd);
END
$mig$;

UPDATE public.pipeline_cadence_watchlist
   SET max_silent_minutes = 150,
       max_minutes_without_success = 360,
       notes = notes || ' 2026-11-28: drain done, hourly (6 * * * *) — audit_20261128_sold_pack_open_tx_reads_hourly.'
 WHERE pipeline = 'sold-pack-open-tx-reads';
