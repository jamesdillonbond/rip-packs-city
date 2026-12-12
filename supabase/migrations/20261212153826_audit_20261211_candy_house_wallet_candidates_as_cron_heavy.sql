-- audit_20261211_candy_house_wallet_candidates_as_cron_heavy
--
-- 2026-12-11 ~8:10 PM PT. The first scheduled run of rpc-candy-house-wallet-candidates (jobid 1005, as postgres,
-- 120 s budget) took 82 s at 7:49 PM PT during the evening IO spell — two thirds of its budget. A killed run
-- leaves the trust arm's precompute row to age into a false 999 breach after 24 h. Move it to cron_heavy (600 s).
--
-- Rollback: SET LOCAL ROLE cron_heavy; SELECT cron.unschedule('rpc-candy-house-wallet-candidates'); RESET ROLE;
--   SELECT cron.schedule('rpc-candy-house-wallet-candidates', '49 3,15 * * *', $$SELECT public.refresh_candy_house_wallet_candidates()$$);
--   REVOKE EXECUTE ON FUNCTION public.refresh_candy_house_wallet_candidates() FROM cron_heavy;

GRANT EXECUTE ON FUNCTION public.refresh_candy_house_wallet_candidates() TO cron_heavy;

SELECT cron.unschedule('rpc-candy-house-wallet-candidates');

SET LOCAL ROLE cron_heavy;
SELECT cron.schedule('rpc-candy-house-wallet-candidates', '49 3,15 * * *', $$SELECT public.refresh_candy_house_wallet_candidates()$$);
RESET ROLE;

DO $mig$
BEGIN
  IF (SELECT count(*) FROM cron.job WHERE jobname = 'rpc-candy-house-wallet-candidates'
        AND username = 'cron_heavy' AND schedule = '49 3,15 * * *' AND active
        AND command = 'SELECT public.refresh_candy_house_wallet_candidates()') <> 1 THEN
    RAISE EXCEPTION 'post-condition: the cron_heavy job did not land exactly once';
  END IF;
END
$mig$;
