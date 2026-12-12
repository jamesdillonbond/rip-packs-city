-- audit_20261211_panini_boards_logged_runs
-- 2026-12-11 evening (Cowork cloud). The three Panini refreshes added today (set completers step, new collectors,
-- product first sales) wrote no pipeline_runs row, so no cadence watch could see them stop. Each now runs through a
-- thin logged wrapper (bodies unchanged): a failed or killed body rolls back alone and is logged ok=false with its
-- error; a skip (set completers resting between cycles) is logged ok=true with `skipped`. The cron jobs keep their
-- names and schedules and call the wrappers. Cadence watches armed at info.
-- Revert: re-schedule each job on its old command (SELECT public.refresh_panini_set_completers_step(90) /
--   SELECT public.refresh_panini_new_collectors() / SELECT public.refresh_panini_product_first_sales()), then
--   DROP FUNCTION public.run_panini_set_completers_step_logged(integer), public.run_panini_new_collectors_logged(),
--   public.run_panini_product_first_sales_logged(); DELETE FROM public.pipeline_cadence_watchlist WHERE pipeline IN
--   ('panini-set-completers-step','panini-new-collectors','panini-product-first-sales');

create or replace function public.run_panini_set_completers_step_logged(p_budget_s integer default 90)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_started timestamptz := clock_timestamp();
  v_out jsonb;
  v_ok boolean := true;
  v_err text;
begin
  begin
    v_out := refresh_panini_set_completers_step(p_budget_s);
  exception when query_canceled or others then
    v_ok := false;
    v_err := SQLSTATE || ': ' || SQLERRM;
  end;
  perform log_pipeline_run('panini-set-completers-step', v_started,
                           NULL, case when v_ok then nullif(v_out->>'count_rows', '')::int end, NULL,
                           v_ok, v_err, 'panini_blockchain', NULL, case when v_ok then v_out->>'cursor' end,
                           coalesce(v_out, '{}'::jsonb) || jsonb_build_object('duration_ms', (extract(epoch from clock_timestamp() - v_started) * 1000)::int));
  return coalesce(v_out, jsonb_build_object('ok', false, 'error', v_err));
end;
$$;

create or replace function public.run_panini_new_collectors_logged()
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_started timestamptz := clock_timestamp();
  v_out jsonb;
  v_ok boolean := true;
  v_err text;
begin
  begin
    v_out := refresh_panini_new_collectors();
  exception when query_canceled or others then
    v_ok := false;
    v_err := SQLSTATE || ': ' || SQLERRM;
  end;
  perform log_pipeline_run('panini-new-collectors', v_started,
                           case when v_ok then nullif(v_out->>'buyers', '')::int end, case when v_ok then 1 end, NULL,
                           v_ok, v_err, 'panini_blockchain', NULL, NULL,
                           jsonb_build_object('duration_ms', (extract(epoch from clock_timestamp() - v_started) * 1000)::int));
  return coalesce(v_out, jsonb_build_object('ok', false, 'error', v_err));
end;
$$;

create or replace function public.run_panini_product_first_sales_logged()
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_started timestamptz := clock_timestamp();
  v_n integer;
  v_ok boolean := true;
  v_err text;
begin
  begin
    v_n := refresh_panini_product_first_sales();
  exception when query_canceled or others then
    v_ok := false;
    v_err := SQLSTATE || ': ' || SQLERRM;
    v_n := NULL;
  end;
  perform log_pipeline_run('panini-product-first-sales', v_started, NULL, v_n, NULL, v_ok, v_err, 'panini_blockchain', NULL, NULL,
                           jsonb_build_object('duration_ms', (extract(epoch from clock_timestamp() - v_started) * 1000)::int));
  return jsonb_build_object('ok', v_ok, 'error', v_err, 'products', v_n);
end;
$$;

-- anon-exec: revoked (run_panini_set_completers_step_logged) — new SECURITY DEFINER wrapper; revoked from PUBLIC, anon, authenticated.
-- anon-exec: revoked (run_panini_new_collectors_logged) — new SECURITY DEFINER wrapper; revoked from PUBLIC, anon, authenticated.
-- anon-exec: revoked (run_panini_product_first_sales_logged) — new SECURITY DEFINER wrapper; revoked from PUBLIC, anon, authenticated.
revoke execute on function public.run_panini_set_completers_step_logged(integer) from public, anon, authenticated;
revoke execute on function public.run_panini_new_collectors_logged() from public, anon, authenticated;
revoke execute on function public.run_panini_product_first_sales_logged() from public, anon, authenticated;
grant execute on function public.run_panini_set_completers_step_logged(integer) to cron_heavy, service_role;
grant execute on function public.run_panini_new_collectors_logged() to cron_heavy, service_role;
grant execute on function public.run_panini_product_first_sales_logged() to cron_heavy, service_role;

set local role cron_heavy;
select cron.unschedule('rpc-panini-set-completers');
select cron.schedule('rpc-panini-set-completers', '6,16,26,36,46,56 * * * *', $c$SELECT public.run_panini_set_completers_step_logged(90)$c$);
select cron.unschedule('rpc-panini-new-collectors');
select cron.schedule('rpc-panini-new-collectors', '37 14 * * *', $c$SELECT public.run_panini_new_collectors_logged()$c$);
select cron.unschedule('rpc-panini-product-first-sales');
select cron.schedule('rpc-panini-product-first-sales', '41 14 * * *', $c$SELECT public.run_panini_product_first_sales_logged()$c$);
reset role;

insert into public.pipeline_cadence_watchlist (pipeline, max_silent_minutes, max_minutes_without_success, severity, is_active, notes)
values
  ('panini-set-completers-step', 40, 120, 'info', true, 'pg_cron rpc-panini-set-completers (cron_heavy, every 10 min at :06) -> run_panini_set_completers_step_logged(90) (2026-12-11). Logs every tick, including the 20 h rest between cycles (skipped). ok=false = a step rolled back; read last_error. Board /insights/panini-set-completers + set pages + Sets-tab ranks.'),
  ('panini-new-collectors', 1560, 2940, 'info', true, 'pg_cron rpc-panini-new-collectors (cron_heavy, daily 14:37 UTC) -> run_panini_new_collectors_logged() (2026-12-11). ~18 s. Board /insights/panini-new-collectors shows its rebuild time, so silence costs freshness, never a false number.'),
  ('panini-product-first-sales', 1560, 2940, 'info', true, 'pg_cron rpc-panini-product-first-sales (cron_heavy, daily 14:41 UTC) -> run_panini_product_first_sales_logged() (2026-12-11). ~3 s. "Newest products" on /panini-blockchain/product + concierge panini_newest_products.')
on conflict (pipeline) do nothing;

do $mig$
begin
  if (select count(*) from cron.job where username = 'cron_heavy' and active and
        (jobname, command) in (('rpc-panini-set-completers', 'SELECT public.run_panini_set_completers_step_logged(90)'),
                               ('rpc-panini-new-collectors', 'SELECT public.run_panini_new_collectors_logged()'),
                               ('rpc-panini-product-first-sales', 'SELECT public.run_panini_product_first_sales_logged()'))) <> 3
     or (select count(*) from cron.job where jobname in ('rpc-panini-set-completers','rpc-panini-new-collectors','rpc-panini-product-first-sales')) <> 3 then
    raise exception 'post-condition: the three Panini jobs must call their logged wrappers as cron_heavy';
  end if;
end
$mig$;
