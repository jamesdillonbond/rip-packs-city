-- audit_20261219_job_303_calls_the_sliced_refresh
--
-- Switches pg_cron job 303 (`rpc-refresh-wmc-fmv-changed`, `7-57/10`, cron_heavy) from one 360 s transaction
-- to public.refresh_wmc_fmv_changed_sliced (20261220031620), which commits every ~45 s slice. See that file
-- for the reason: 15 of 15 `candy-wallet-refresh` lock-timeout failures in 24 h started inside a job-303 run.
--
-- Proven first: a one-off cron_heavy job (jobid 1049, `zz-rwfc-sliced-test`, 12-19 7:24 PM PT) ran
-- `CALL public.refresh_wmc_fmv_changed_sliced(30, 200000, 160, 75)`. It succeeded ("CALL"), so the COMMIT path
-- raised no 2D000 under pg_cron. The job was unscheduled.
--
-- HOW: cron.alter_job cannot do this from here. cron_heavy has no EXECUTE on it (42501), and as postgres it
-- answers "Job 303 does not exist or you don't own it". cron.schedule with an EXISTING job name for the SAME
-- user updates that job in place (same jobid), and cron_heavy can call it, so this re-schedules
-- 'rpc-refresh-wmc-fmv-changed' as cron_heavy with an unchanged schedule and a new command. On a fresh database
-- (no such job) the guard skips it.
--
-- Revert (same mechanism):
--   SET LOCAL ROLE cron_heavy;
--   SELECT cron.schedule('rpc-refresh-wmc-fmv-changed', '7-57/10 * * * *', 'SELECT public.refresh_wmc_fmv_changed(30, 200000)');
do $$
begin
  if exists (select 1 from cron.job where jobid = 303 and jobname = 'rpc-refresh-wmc-fmv-changed' and username = 'cron_heavy') then
    set local role cron_heavy;
    perform cron.schedule('rpc-refresh-wmc-fmv-changed', '7-57/10 * * * *',
                          'CALL public.refresh_wmc_fmv_changed_sliced(30, 200000)');
    reset role;
  end if;
end
$$;
