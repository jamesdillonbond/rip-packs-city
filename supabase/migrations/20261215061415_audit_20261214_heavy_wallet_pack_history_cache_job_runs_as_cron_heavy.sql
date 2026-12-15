-- audit_20261214_heavy_wallet_pack_history_cache_job_runs_as_cron_heavy — 2026-12-14 ~10:20 PM PT (Cowork cloud;
-- Trevor "Keep going").
--
-- rpc-heavy-wallet-pack-history-cache (20261215055359) was scheduled with the `SET statement_timeout = '…'; SELECT …`
-- shape that can freeze the whole pg_cron scheduler (docs/reference/database.md;
-- __tests__/migration-cron-command-is-one-statement.test.ts caught it before the push). Re-scheduled as a one-statement
-- command owned by cron_heavy (600 s role budget; the first fill ran 1 min 38 s), the same fix 20261215055812 gave
-- rpc-match-reconstructed-rips. Also removes the spent one-off fill job (rpc-heavy-pack-history-cache-oneoff).
--
-- Revert: SET LOCAL ROLE cron_heavy; SELECT cron.unschedule('rpc-heavy-wallet-pack-history-cache'); RESET ROLE;
--         then re-schedule from 20261215055359.

SET LOCAL lock_timeout = '3s';

DO $mig$
BEGIN
  IF (SELECT count(*) FROM cron.job WHERE jobname = 'rpc-heavy-wallet-pack-history-cache' AND username = 'postgres') <> 1 THEN
    RAISE EXCEPTION 'expected exactly one postgres-owned rpc-heavy-wallet-pack-history-cache job (20261215055359): re-read cron.job';
  END IF;
END
$mig$;

SELECT cron.unschedule('rpc-heavy-wallet-pack-history-cache');
SELECT cron.unschedule(jobid) FROM cron.job WHERE jobname = 'rpc-heavy-pack-history-cache-oneoff';

GRANT EXECUTE ON FUNCTION public.refresh_heavy_wallet_pack_history_cache(integer) TO cron_heavy;

SET LOCAL ROLE cron_heavy;
SELECT cron.schedule('rpc-heavy-wallet-pack-history-cache', '23 */2 * * *',
  $$SELECT public.refresh_heavy_wallet_pack_history_cache()$$);
RESET ROLE;

DO $mig$
BEGIN
  IF (SELECT count(*) FROM cron.job WHERE jobname = 'rpc-heavy-wallet-pack-history-cache'
        AND username = 'cron_heavy' AND schedule = '23 */2 * * *' AND active
        AND command = 'SELECT public.refresh_heavy_wallet_pack_history_cache()') <> 1
     OR (SELECT count(*) FROM cron.job WHERE jobname = 'rpc-heavy-wallet-pack-history-cache') <> 1 THEN
    RAISE EXCEPTION 'post-condition: the cron_heavy job did not land exactly once';
  END IF;
END
$mig$;
