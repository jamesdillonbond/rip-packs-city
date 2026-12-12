-- audit_20261211_ufc_aptos_supply_daily
--
-- The Flow → Aptos migration woke up (measured 12-11): Aptos supply was 526,733 on 12-07 (census = supply),
-- 529,058 on 12-11 — +2,325 Moments, about 120 wallets new to the census, 12-08/09 the bulk, after +232 in the
-- three weeks to 12-06 ("migration has nearly stopped", 12-06 roadmap). Nothing kept the daily total, so a
-- burst like this one is visible only by diffing someone's notes. This keeps it, once a day:
--
--   ufc_aptos_supply_daily   one row per day (UTC): Moments on Aptos, UFC Strike's own stock, distinct holders
--                            in the census (wallets only from 20261212005500), and how fresh the two sources were when read (a stale lane is
--                            recorded as stale, never as "no change")
--   snapshot_ufc_aptos_supply_daily()   pg_cron 'rpc-ufc-aptos-supply-daily', 22:23 UTC (2:23 PM PST)
--
-- Seeded with the two dated samples the 12-06/12-07 handoffs measured (source 'handoff_sample').
-- No reader yet: a "migrated this week" line needs 7 days of rows (from ~12-18).
--
-- Revert:
--   select cron.unschedule('rpc-ufc-aptos-supply-daily');
--   drop function public.snapshot_ufc_aptos_supply_daily(); drop table public.ufc_aptos_supply_daily;

create table public.ufc_aptos_supply_daily (
  day               date primary key,
  aptos_supply      bigint not null,
  issuer_held       bigint,
  census_holders    int,
  census_tokens     bigint,
  supply_read_at    timestamptz,
  census_read_at    timestamptz,
  source            text not null default 'snapshot' check (source in ('snapshot', 'handoff_sample')),
  taken_at          timestamptz not null default now()
);
alter table public.ufc_aptos_supply_daily enable row level security;
revoke all on public.ufc_aptos_supply_daily from public, anon, authenticated;
grant all on public.ufc_aptos_supply_daily to service_role;

insert into public.ufc_aptos_supply_daily (day, aptos_supply, census_tokens, source, taken_at) values
  ('2026-12-06', 526719, 526719, 'handoff_sample', '2026-12-06 21:08:00+00'),
  ('2026-12-07', 526733, 526733, 'handoff_sample', '2026-12-07 23:45:00+00');

CREATE OR REPLACE FUNCTION public.snapshot_ufc_aptos_supply_daily()
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_row public.ufc_aptos_supply_daily%rowtype;
  v_started timestamptz := clock_timestamp();
begin
  select (now() at time zone 'UTC')::date,
         sum(c.current_supply), sum(c.issuer_held),
         null, null,
         max(c.supply_read_at), max(c.census_read_at)
    into v_row.day, v_row.aptos_supply, v_row.issuer_held, v_row.census_holders, v_row.census_tokens,
         v_row.supply_read_at, v_row.census_read_at
    from public.ufc_aptos_collections c;
  -- a supply that was never read is not a total
  if v_row.aptos_supply is null or exists (select 1 from public.ufc_aptos_collections where current_supply is null and edition_id is not null) then
    perform public.log_pipeline_run(p_pipeline => 'ufc-aptos-supply-daily', p_started_at => v_started, p_rows_found => 0, p_rows_written => 0,
      p_rows_skipped => 0, p_ok => false, p_error => 'supply not read for every mapped collection', p_collection_slug => 'ufc_strike',
      p_cursor_before => null, p_cursor_after => null, p_extra => '{}'::jsonb);
    return jsonb_build_object('ok', false);
  end if;
  select count(distinct owner_address), count(*) into v_row.census_holders, v_row.census_tokens from public.ufc_aptos_census;

  insert into public.ufc_aptos_supply_daily as d (day, aptos_supply, issuer_held, census_holders, census_tokens, supply_read_at, census_read_at, source, taken_at)
  values (v_row.day, v_row.aptos_supply, v_row.issuer_held, v_row.census_holders, v_row.census_tokens, v_row.supply_read_at, v_row.census_read_at, 'snapshot', now())
  on conflict (day) do update
     set aptos_supply = excluded.aptos_supply, issuer_held = excluded.issuer_held, census_holders = excluded.census_holders,
         census_tokens = excluded.census_tokens, supply_read_at = excluded.supply_read_at, census_read_at = excluded.census_read_at,
         source = 'snapshot', taken_at = now();

  perform public.log_pipeline_run(p_pipeline => 'ufc-aptos-supply-daily', p_started_at => v_started, p_rows_found => 1, p_rows_written => 1,
    p_rows_skipped => 0, p_ok => true, p_error => null, p_collection_slug => 'ufc_strike',
    p_cursor_before => null, p_cursor_after => null, p_extra => jsonb_build_object('aptos_supply', v_row.aptos_supply, 'census_holders', v_row.census_holders,
                       'supply_age_h', round(extract(epoch from now() - v_row.supply_read_at) / 3600.0, 1)));
  return jsonb_build_object('ok', true, 'day', v_row.day, 'aptos_supply', v_row.aptos_supply, 'census_holders', v_row.census_holders);
end
$$;
-- anon-exec: revoked (snapshot_ufc_aptos_supply_daily) — new function; pg_cron (postgres) is its only caller.
revoke execute on function public.snapshot_ufc_aptos_supply_daily() from public, anon, authenticated;
grant execute on function public.snapshot_ufc_aptos_supply_daily() to postgres, service_role;

select cron.schedule('rpc-ufc-aptos-supply-daily', '23 22 * * *', $c$select public.snapshot_ufc_aptos_supply_daily()$c$);
