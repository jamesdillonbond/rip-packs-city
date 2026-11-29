-- audit_20261128_sold_pack_open_tx_reads_hourly_after_mainnet27_drain
-- 6:40 PM PT 11-28: the sold-pack open-tx drain is finished. Since the 20-a-tick mainnet27 cap
-- (20261128225041, 2:50 PM PT) every tick read 20 with 0 http_429; the 429 backlog is gone (outcomes:
-- 5,182+ pulls, 232 contents, 0 http_429) and the last 7 candidates were dispatched at 6:26 PM.
-- New work is only newly sold packs, so pg_cron 945 'rpc-sold-pack-open-tx-reads' moves from
-- '6-56/10 * * * *' to hourly ('6 * * * *'), same name and command (read from cron.job and
-- md5-asserted, never retyped); its pipeline_cadence_watchlist row widens to 150/360.
-- Revert: SELECT cron.alter_job(945, schedule := '6-56/10 * * * *');
--         UPDATE pipeline_cadence_watchlist SET max_silent_minutes = 40, max_minutes_without_success = 120
--          WHERE pipeline = 'sold-pack-open-tx-reads';
DO $mig$
DECLARE
  v_cmd text;
BEGIN
  SELECT command INTO v_cmd FROM cron.job WHERE jobname = 'rpc-sold-pack-open-tx-reads';
  IF v_cmd IS NULL OR md5(v_cmd) <> '87736665db4d22f5769d1d2e87c79600' THEN
    RAISE EXCEPTION 'rpc-sold-pack-open-tx-reads missing or its command changed';
  END IF;
  PERFORM cron.schedule('rpc-sold-pack-open-tx-reads', '6 * * * *', v_cmd);
END
$mig$;

UPDATE public.pipeline_cadence_watchlist
   SET max_silent_minutes = 150,
       max_minutes_without_success = 360,
       notes = notes || ' 2026-11-28 6:40 PM PT: drain done incl. the mainnet27 429 backlog; hourly (6 * * * *) — audit_20261128_sold_pack_open_tx_reads_hourly_after_mainnet27_drain.'
 WHERE pipeline = 'sold-pack-open-tx-reads';
