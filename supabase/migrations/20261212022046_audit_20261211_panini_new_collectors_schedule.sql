COMMENT ON FUNCTION public.refresh_panini_new_collectors() IS
  'Panini New Collectors (2026-12-11): monthly acquisition funnel (first buy on record per Panini buyer username) from panini_sales into panini_new_collectors_board (one jsonb row). ~18 s. pg_cron rpc-panini-new-collectors (cron_heavy, daily 14:37 UTC = 6:37 AM PST).';

SET LOCAL ROLE cron_heavy;
SELECT cron.schedule('rpc-panini-new-collectors', '37 14 * * *', $$SELECT public.refresh_panini_new_collectors()$$);
RESET ROLE;

DO $mig$
BEGIN
  IF (SELECT count(*) FROM cron.job WHERE jobname = 'rpc-panini-new-collectors' AND username = 'cron_heavy' AND active) <> 1 THEN
    RAISE EXCEPTION 'rpc-panini-new-collectors not scheduled as cron_heavy';
  END IF;
END
$mig$;
