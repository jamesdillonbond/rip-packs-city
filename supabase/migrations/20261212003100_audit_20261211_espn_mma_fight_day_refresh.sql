-- audit_20261211_espn_mma_fight_day_refresh
--
-- The UFC Strike fight card (get_ufc_fight_card, 20261212003000) shows a card's results the morning after,
-- because the scoreboard lane re-reads the current year once a day (measured: last read 1:16 AM PT 12-11).
-- On a fight day (an event starting in the next 6 hours or in the last 30) the current year is re-read
-- every 3 hours instead, so a card's winners land the same night and a late replacement within hours.
-- Cost: about 12 extra reads of one ESPN year (≈1.4 MB each) per UFC event, ~4 events a month.
--
-- Body is 20261126191332's plus the fight-day arm; nothing else changed.
-- Pin: supabase/tests/espn_mma_scoreboard_drain.sql (b2).
--
-- Revert: re-apply espn_mma_scoreboard_dispatch() from 20261126191332_audit_20261126_ufc_fight_results_lane.sql
-- and point __tests__/db-invariants-drift-guard.test.ts back at it.

CREATE OR REPLACE FUNCTION public.espn_mma_scoreboard_dispatch()
returns int
language plpgsql security definer
set search_path = pg_catalog, public
as $$
declare
  r     record;
  v_req bigint;
  v_n   int := 0;
  v_fight_day boolean;
begin
  if not pg_try_advisory_xact_lock(hashtext('espn_mma_scoreboard_dispatch')::bigint) then
    return 0;
  end if;
  -- a card starts within 6 h or started within 30 h: results and late changes arrive tonight
  select exists (
    select 1 from public.espn_mma_fight_sides s
     where s.event_at between now() - interval '30 hours' and now() + interval '6 hours'
  ) into v_fight_day;
  for r in
    select y.year
      from generate_series(1993, extract(year from now())::int) y(year)
      left join public.espn_mma_year_fetches f on f.year = y.year
     where f.year is null
        or (f.status = 'error' and f.attempts < 3 and coalesce(f.fetched_at, f.requested_at) < now() - interval '1 hour')
        or (f.status = 'requested' and f.requested_at < now() - interval '1 hour')
        -- the current year keeps adding events: once a day
        or (y.year = extract(year from now())::int and f.status = 'ok' and f.fetched_at < now() - interval '1 day')
        -- and every 3 hours on a fight day
        or (y.year = extract(year from now())::int and f.status = 'ok' and v_fight_day and f.fetched_at < now() - interval '3 hours')
     order by y.year desc
     limit 12
  loop
    v_req := net.http_get('https://site.api.espn.com/apis/site/v2/sports/mma/ufc/scoreboard?dates=' || r.year, timeout_milliseconds => 30000);
    insert into public.espn_mma_year_fetches as f (year, status, request_id, requested_at, attempts)
    values (r.year, 'requested', v_req, now(), 1)
    on conflict (year) do update
       set status = 'requested', request_id = excluded.request_id, requested_at = now(),
           attempts = case when f.status = 'ok' then 1 else f.attempts + 1 end;
    v_n := v_n + 1;
  end loop;
  return v_n;
end
$$;
-- anon-exec: revoked (espn_mma_scoreboard_dispatch) — unchanged grants; revoked from PUBLIC, anon, authenticated below.
revoke execute on function public.espn_mma_scoreboard_dispatch() from public, anon, authenticated;
grant execute on function public.espn_mma_scoreboard_dispatch() to postgres, service_role;
