-- audit_20261213_espn_mma_reads_next_year_from_november
--
-- UFC 335 (12-12) was ESPN 2026's last UFC card; the next is 2027-01-16 (Dallas). The scoreboard dispatch
-- read only years 1993..now, so ESPN's 2027 scoreboard would first be asked for on Jan 1: from the evening of
-- 12-13 (30 h after UFC 335) to Jan 1 the /ufc/overview Fight Card disappears, fighter pages show no next
-- fight and edition pages no fight-week note, although the January card is announced. Measured 12-13 9:30 AM PT:
-- espn_mma_fight_sides held 0 events after now(); espn_mma_year_fetches stopped at 2026.
--
-- Change: the newest year read is the year 60 days from now (UTC) — so from ~Nov 2 the NEXT year is read
-- too, once a day and every 3 h on a fight day, exactly like the current year. Cost: one more ESPN year
-- read (small before the schedule fills) per day for ~2 months a year. Nothing else changed.
-- Pin: supabase/tests/espn_mma_scoreboard_drain.sql (b, b3).
--
-- Revert: re-apply espn_mma_scoreboard_dispatch() from 20261212003100_audit_20261211_espn_mma_fight_day_refresh.sql,
-- then `drop function public.espn_mma_newest_year(timestamptz);`, and point
-- __tests__/db-invariants-drift-guard.test.ts back. Rows already read for the next year are harmless.

CREATE OR REPLACE FUNCTION public.espn_mma_newest_year(p_at timestamptz)
returns int
language sql immutable
set search_path = pg_catalog, public
as $$
  select extract(year from (p_at at time zone 'UTC') + interval '60 days')::int
$$;
-- anon-exec: revoked (espn_mma_newest_year) — new helper; revoked from PUBLIC, anon, authenticated below.
revoke execute on function public.espn_mma_newest_year(timestamptz) from public, anon, authenticated;
grant execute on function public.espn_mma_newest_year(timestamptz) to postgres, service_role;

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
      -- through the year 60 days out: from ~Nov 2 next year's cards are read before Jan 1 (20261213172000)
      from generate_series(1993, public.espn_mma_newest_year(now())) y(year)
      left join public.espn_mma_year_fetches f on f.year = y.year
     where f.year is null
        or (f.status = 'error' and f.attempts < 3 and coalesce(f.fetched_at, f.requested_at) < now() - interval '1 hour')
        or (f.status = 'requested' and f.requested_at < now() - interval '1 hour')
        -- the current (and, from November, next) year keeps adding events: once a day
        or (y.year >= extract(year from now())::int and f.status = 'ok' and f.fetched_at < now() - interval '1 day')
        -- and every 3 hours on a fight day
        or (y.year >= extract(year from now())::int and f.status = 'ok' and v_fight_day and f.fetched_at < now() - interval '3 hours')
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
-- anon-exec: unchanged (espn_mma_scoreboard_dispatch) — CREATE OR REPLACE of an existing fn; ACL preserved, verified has_function_privilege anon = false 12-13.
