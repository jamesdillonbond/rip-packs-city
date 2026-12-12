-- audit_20261211_ufc_aptos_supply_daily_wallets_only
--
-- Follow-up to 20261212004500, same session: its first run counted 3,556 "holders" against the 3,010 wallets the
-- 12-07 read measured, because a listed Moment's on-chain owner is its listing object (≈555 live Rarible
-- listings), not a wallet. census_holders now counts wallets only. The 12-12 row is rewritten by the re-run below.
--
-- Revert: re-apply the function from 20261212004500.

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
  -- a listed Moment's on-chain owner is its listing object, not a wallet (12-06 handoff): count wallets only
  select count(distinct c.owner_address) filter (where l.listing_address is null), count(*)
    into v_row.census_holders, v_row.census_tokens
    from public.ufc_aptos_census c
    left join (select distinct listing_address from public.ufc_aptos_listings) l on l.listing_address = c.owner_address;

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
-- anon-exec: revoked (snapshot_ufc_aptos_supply_daily) — unchanged grants; pg_cron (postgres) is its only caller.
revoke execute on function public.snapshot_ufc_aptos_supply_daily() from public, anon, authenticated;
grant execute on function public.snapshot_ufc_aptos_supply_daily() to postgres, service_role;
