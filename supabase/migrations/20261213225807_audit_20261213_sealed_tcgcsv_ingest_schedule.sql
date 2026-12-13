-- audit_20261213_sealed_tcgcsv_ingest_schedule
--
-- 2026-12-13 (Claude Code cloud; Trevor: "Yes do it all" — sealed product price pipeline, part 2 of 2).
--
-- WHAT. pg_cron `rpc-sealed-tcgcsv-ingest`, `7,17,27,37,47,57 21,22,23 * * *` UTC = every 10 min from 1:07 to
-- 3:57 PM PST, starting after TCGCSV's ~20:00 UTC refresh. Each tick POSTs ingest-tcgcsv-sealed with the Vault gate
-- key (header, not ?key=), and the function advances the next unfinished game by one 110 s batch; once every game is
-- done for the day the tick is a no-op. 18 ticks/day. Applied AFTER the function was deployed from main (part 1,
-- 20261213223755, created the tables and the gate key), so no tick ever hit a missing function.
--
-- Slot: the tick is an async net.http_post (no DB time); every minute of the hour already carries ~20 jobs (13 are
-- every-minute lanes), so no slot was meaningfully quieter. Off the :00 anchor and the 0/6/12/18 hours.
-- ⚠ Sunday walks every group (not only the last 730 days); if Sunday does not finish in 18 ticks, widen the window,
-- judging by sealed_ingest_state.group_cursor / groups_total.
--
-- anon-exec: n/a (no function created or replaced).
-- REVERT: SELECT cron.unschedule('rpc-sealed-tcgcsv-ingest');
DO $mig$
BEGIN
  IF EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'rpc-sealed-tcgcsv-ingest') THEN
    RAISE EXCEPTION 'rpc-sealed-tcgcsv-ingest already scheduled';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM vault.secrets WHERE name = 'cron_gate_key__ingest-tcgcsv-sealed') THEN
    RAISE EXCEPTION 'gate key cron_gate_key__ingest-tcgcsv-sealed is missing (apply 20261213223755 first)';
  END IF;
END
$mig$;

SELECT cron.schedule(
  'rpc-sealed-tcgcsv-ingest',
  '7,17,27,37,47,57 21,22,23 * * *',
  $cmd$SELECT net.http_post(url := 'https://bxcqstmqfzmuolpuynti.supabase.co/functions/v1/ingest-tcgcsv-sealed', headers := jsonb_build_object('content-type', 'application/json', 'x-rpc-gate-key', public.cron_gate_key('ingest-tcgcsv-sealed')), body := '{}'::jsonb, timeout_milliseconds := 150000)$cmd$
);
