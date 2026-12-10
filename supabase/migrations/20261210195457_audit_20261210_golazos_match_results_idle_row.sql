-- 2026-12-10 (Cowork cloud, ~11:55 AM PT; Trevor: "Keep going and work through all you can").
--
-- Inbox 2026-12-10T1907Z (daytime monitor): `golazos-match-results` crossed its 14-day silence line and now sits
-- in detect_stalled_pipelines() on every sweep. The lane is healthy. Measured ~11:50 AM PT: both cron jobs (934
-- dispatch, 935 drain) active and succeeding; 545 of 545 Golazos match dates fetched 'ok' (0 not ok, 0 errors);
-- newest Golazos game_date is 2023-06-04, so there is nothing left to request. The drain logs only when it drained
-- a date, so "finished" and "dead" read the same.
--
-- Fix: on an idle tick, at most once per 24 h, the drain logs one row under the SAME pipeline name with NULL counts
-- and extra.idle = true, carrying dates_pending / dates_exhausted. ok = false only when a date has used all three
-- attempts and is still not fetched. Nothing else in the body changes (base = live md5(prosrc)
-- 914878225a479877a6fd078dc1e149b9 = 20261126165600's body, read ~11:50 AM PT). No watchlist change is needed.
-- anon-exec: unchanged (espn_soccer_scoreboard_drain) — CREATE OR REPLACE of an existing fn; ACL preserved, verified has_function_privilege anon=false, authenticated=false.
--
-- Read back after apply (20261210195457, 11:55 AM PT): md5(prosrc) e00e3c0c2687539207e940bc10f5deb4 = this file's body;
-- anon=false, authenticated=false (unchanged).
--
-- Revert: re-apply the espn_soccer_scoreboard_drain() block from 20261126165600 (md5 914878225a47…).
CREATE OR REPLACE FUNCTION public.espn_soccer_scoreboard_drain()
returns jsonb
language plpgsql security definer
set search_path = pg_catalog, public
as $$
declare
  v_started  timestamptz := clock_timestamp();
  q          record;
  v_body     jsonb;
  v_kept     int;
  v_reqs     int := 0;
  v_errs     int := 0;
  v_rows     int := 0;
  v_err_text text;
  v_error    text;
  v_ok       boolean;
  v_pending   int;
  v_exhausted int;
begin
  if not pg_try_advisory_xact_lock(hashtext('espn_soccer_scoreboard_drain')::bigint) then
    return jsonb_build_object('skipped', 'concurrent');
  end if;

  for q in
    select f.league, f.match_date, f.request_id, r0.status_code, r0.content, r0.error_msg, r0.timed_out
      from public.espn_soccer_scoreboard_fetches f
      left join net._http_response r0 on r0.id = f.request_id
     where f.status = 'requested'
       and (r0.id is not null or f.requested_at < now() - interval '10 minutes')
     order by f.requested_at
     limit 60
  loop
    v_reqs := v_reqs + 1;
    begin
      if q.status_code is null or q.status_code <> 200 or q.timed_out then
        raise exception 'espn scoreboard % % (%): %', q.league, q.match_date, coalesce(q.status_code::text, 'no-response'),
          left(coalesce(q.error_msg, q.content, ''), 120);
      end if;
      v_body := q.content::jsonb;
      if jsonb_typeof(v_body->'events') <> 'array' then
        raise exception 'espn scoreboard % %: no events array', q.league, q.match_date;
      end if;

      insert into public.espn_soccer_matches as m
        (league, event_id, match_date, kickoff, home_name, away_name, home_score, away_score, completed, refreshed_at)
      select q.league, ev->>'id', q.match_date, (ev->>'date')::timestamptz,
             (select c->'team'->>'displayName' from jsonb_array_elements(ev->'competitions'->0->'competitors') c where c->>'homeAway' = 'home' limit 1),
             (select c->'team'->>'displayName' from jsonb_array_elements(ev->'competitions'->0->'competitors') c where c->>'homeAway' = 'away' limit 1),
             (select nullif(c->>'score', '')::int from jsonb_array_elements(ev->'competitions'->0->'competitors') c where c->>'homeAway' = 'home' and c->>'score' ~ '^\d+$' limit 1),
             (select nullif(c->>'score', '')::int from jsonb_array_elements(ev->'competitions'->0->'competitors') c where c->>'homeAway' = 'away' and c->>'score' ~ '^\d+$' limit 1),
             (ev->'status'->'type'->>'completed')::boolean,
             now()
        from jsonb_array_elements(v_body->'events') ev
       where ev->>'id' is not null
      on conflict (league, event_id) do update
         set match_date = excluded.match_date, kickoff = excluded.kickoff, home_name = excluded.home_name,
             away_name = excluded.away_name, home_score = excluded.home_score, away_score = excluded.away_score,
             completed = excluded.completed, refreshed_at = now();
      get diagnostics v_kept = row_count;
      v_rows := v_rows + v_kept;

      update public.espn_soccer_scoreboard_fetches
         set status = 'ok', fetched_at = now(), events = v_kept, last_error = null
       where league = q.league and match_date = q.match_date;
    -- when-others-timeout-blind: intentional — record this date's failure and continue to the next;
    -- the loop is bounded (60 dates) and a statement_timeout kill of the whole drain leaves every
    -- undrained date 'requested' for the next tick (re-requested after an hour), which is correct.
    exception when others then
      get stacked diagnostics v_err_text = message_text;
      v_errs := v_errs + 1;
      update public.espn_soccer_scoreboard_fetches
         set status = 'error', fetched_at = now(), last_error = left(v_err_text, 300)
       where league = q.league and match_date = q.match_date;
      v_error := coalesce(v_error || ' | ', '') || left(v_err_text, 200);
    end;
  end loop;

  if v_reqs = 0 then
    -- Idle tick. Once a day, say so: with no row at all a lane that has nothing left to fetch is
    -- indistinguishable from a dead one (the 14-day silence watch fired on 2026-12-10 for exactly that).
    -- Counts are NULL (nothing was offered or written); ok is false only when a date has used up its
    -- three attempts and is still not fetched, which is the one way this lane stalls for real.
    if not exists (select 1 from public.pipeline_runs pr
                    where pr.pipeline = 'golazos-match-results'
                      and pr.started_at > now() - interval '24 hours') then
      select count(*) filter (where f.status is distinct from 'ok'),
             count(*) filter (where f.status in ('error', 'requested') and f.attempts >= 3)
        into v_pending, v_exhausted
        from (select distinct x.match_date
                from public.editions e
                join public.collections c on c.id = e.collection_id and c.slug = 'laliga_golazos'
                cross join lateral (values (e.game_date), (e.game_date - 1)) x(match_date)
               where e.game_date is not null) d
        left join public.espn_soccer_scoreboard_fetches f on f.league = 'esp.1' and f.match_date = d.match_date;
      perform public.log_pipeline_run(
        'golazos-match-results', v_started, null::int, null::int, null::int, v_exhausted = 0,
        case when v_exhausted > 0 then v_exhausted || ' match date(s) out of attempts and not fetched' end,
        null, null, null,
        jsonb_build_object('idle', true, 'dates_pending', v_pending, 'dates_exhausted', v_exhausted,
                           'dates_ok', (select count(*) from public.espn_soccer_scoreboard_fetches where status = 'ok'),
                           'duration_ms', (extract(epoch from clock_timestamp() - v_started) * 1000)::int));
    end if;
    return jsonb_build_object('drained', 0);
  end if;

  v_ok := v_errs = 0 or v_errs < v_reqs / 4.0;

  perform public.log_pipeline_run(
    'golazos-match-results', v_started, v_reqs, v_rows, 0, v_ok, v_error,
    null, null, null,
    jsonb_build_object('dates', v_reqs, 'date_errors', v_errs, 'matches_written', v_rows,
                       'dates_ok', (select count(*) from public.espn_soccer_scoreboard_fetches where status = 'ok'),
                       'date_errors_total', (select count(*) from public.espn_soccer_scoreboard_fetches where status = 'error'),
                       'duration_ms', (extract(epoch from clock_timestamp() - v_started) * 1000)::int));

  return jsonb_build_object('ok', v_ok, 'dates', v_reqs, 'errors', v_errs, 'matches', v_rows, 'error', v_error);
end
$$;
