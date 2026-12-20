-- audit_20261220_wmc_prune_second_daily_slot
--
-- Adds a second daily run of public.prune_stale_wmc() as pg_cron job `rpc-wmc-prune-evening`
-- ('54 3 * * *' UTC = 7:54 PM PST / 8:54 PM PDT), username cron_heavy. Live jobid 1051. The morning job
-- 1024 `rpc-weekly-wmc-prune` ('54 13 * * *' = 5:54 AM PST) is unchanged.
--
-- WHY: the 120 s per-run budget (20261213190500, cut from 450 s so the prune stops holding the disk) never
-- drains the backlog. Every run since 12-17 has stopped_early=true: candidates 492 → 520 → 483 → 521, with
-- 40 / 89 / 16 / 64 wallets pruned per run (12-20 5:54 AM PT: 110,488 rows deleted, 457 wallets not reached).
-- Inflow is ~54 newly stale wallets a day, mostly first-time onboarding wallets that age past 14 days.
-- One slot runs at roughly the inflow rate; two slots should drain the ~450 backlog in about a week. A
-- bigger budget was NOT chosen, because that is the IO-hogging shape the 12-13 change removed.
-- Slot choice: statement-timeout kills in pipeline_runs by PT hour over 12-18..12-20 put 7–9 PM PT among
-- the quietest hours (0–2 a day), outside the 3–6 AM, 3–4 PM and 10 PM PT clusters. Job 303 (:57) also
-- writes wmc; since 20261220031620 it commits every ~45 s slice, so the lock overlap is short.
-- The function is unchanged: same 14-day rule, seeded/saved-wallet exclusions and Candy proof floors.
--
-- Revert: SELECT cron.unschedule('rpc-wmc-prune-evening');  (as cron_heavy: SET LOCAL ROLE cron_heavy first)
do $$
begin
  if exists (select 1 from pg_namespace where nspname = 'cron')
     and exists (select 1 from pg_roles where rolname = 'cron_heavy')
     and not exists (select 1 from cron.job where jobname = 'rpc-wmc-prune-evening') then
    set local role cron_heavy;
    perform cron.schedule('rpc-wmc-prune-evening', '54 3 * * *', 'SELECT public.prune_stale_wmc()');
    reset role;
  end if;
end $$;
