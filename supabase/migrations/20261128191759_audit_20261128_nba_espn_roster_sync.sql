-- audit_20261128_nba_espn_roster_sync
--
-- WHY. Noah Penda (Orlando, ESPN id 5214637) was on Trevor's Top Shot Fast Break cards but not in
-- nba_players, so his card could not be matched. Players reach nba_players only through
-- nba_espn_drain(): the projections feed (which keeps only players with 2026-27 averages) and box
-- scores (which list only players who dressed). Penda has been OUT (hamstring) all season, so
-- neither path ever saw him. Every injured-all-season or not-yet-debuted player has the same gap,
-- and a traded player's current_team_abbr only moves when he next plays.
--
-- WHAT. ESPN's team rosters (site.api.espn.com …/teams/<id>/roster) list every rostered player,
-- injured included. nba_espn_roster_sync(), on its own table and pg_cron job so the main ESPN drain is
-- untouched:
--   * drains every roster response that has landed: each athlete goes through the same resolver as
--     the drain (nba_resolve_espn_player — espn_id, then name/alias, else insert), then
--     current_team_abbr / is_active_2026 / position are refreshed;
--   * re-links fast_break_topshot_cards rows whose name had no player, now that one exists;
--   * dispatches the 30 roster requests when none went out in the last 20 hours (daily).
--   It fails the run (ok=false) on any non-200, timeout, or a 200 without athletes[]; a team returning
--   fewer than 10 athletes is also a failure (a truncated roster is not a roster).
-- Schedule: pg_cron 'rpc-nba-espn-roster-sync' '13,19 15 * * *' (7:13 dispatch → 7:19 AM PST drain).
-- Revert: select cron.unschedule('rpc-nba-espn-roster-sync');
--         drop function public.nba_espn_roster_sync(); drop table public.nba_espn_roster_requests;
--         Players it inserted stay: they are ordinary nba_players rows, the same ones the drain would
--         insert the night they first play.
set local lock_timeout = '3s';

create table if not exists public.nba_espn_roster_requests (
  request_id    bigint      primary key,
  espn_team_id  int         not null,
  dispatched_at timestamptz not null default now(),
  drained_at    timestamptz,
  outcome       jsonb
);
alter table public.nba_espn_roster_requests enable row level security;
revoke all on public.nba_espn_roster_requests from anon, authenticated;

-- when-others-timeout-blind: intentional — the per-team handler below ("exception when others") records a team's failure
-- and continues to the next team; a 57014 kill must end the statement, not be swallowed into the next team. (The guard
-- anchors this marker at the declaration, not the handler — 2026-11-28, comment only, no body change.)
create or replace function public.nba_espn_roster_sync()
returns jsonb
language plpgsql
set search_path to 'pg_catalog', 'public'
as $function$
declare
  v_started   timestamptz := clock_timestamp();
  q           record;
  a           record;
  v_body      jsonb;
  v_abbr      text;
  v_pid       uuid;
  v_outcome   text;
  v_teams     int := 0;
  v_athletes  int := 0;
  v_inserted  int := 0;
  v_matched   int := 0;
  v_conflicts int := 0;
  v_relinked  int := 0;
  v_dispatched int := 0;
  v_errors    text[] := '{}';
  v_n         int;
  i           int;
  v_req       bigint;
begin
  if not pg_try_advisory_xact_lock(hashtext('nba_espn_roster_sync')::bigint) then
    return jsonb_build_object('skipped', 'concurrent');
  end if;

  for q in
    select rr.request_id, rr.espn_team_id, r0.status_code, r0.content, r0.error_msg, r0.timed_out
      from public.nba_espn_roster_requests rr
      left join net._http_response r0 on r0.id = rr.request_id
     where rr.drained_at is null
       and (r0.id is not null or rr.dispatched_at < now() - interval '10 minutes')
     order by rr.dispatched_at
  loop
    begin
      if q.status_code is null or q.status_code <> 200 or coalesce(q.timed_out, false) then
        raise exception 'espn roster team % %: %', q.espn_team_id, coalesce(q.status_code::text, 'no-response'),
          coalesce(q.error_msg, left(coalesce(q.content, ''), 120));
      end if;
      v_body := q.content::jsonb;
      if jsonb_typeof(v_body->'athletes') is distinct from 'array' then
        raise exception 'espn roster team % 200 without athletes[]', q.espn_team_id;
      end if;
      v_n := jsonb_array_length(v_body->'athletes');
      if v_n < 10 then
        raise exception 'espn roster team % returned only % athletes', q.espn_team_id, v_n;
      end if;
      v_abbr := public.nba_espn_team_abbr(q.espn_team_id);
      if v_abbr is null then
        raise exception 'espn roster: unknown team id %', q.espn_team_id;
      end if;

      for a in
        select x->>'id' as espn_id,
               coalesce(nullif(x->>'fullName', ''), x->>'displayName') as full_name,
               x->'position'->>'abbreviation' as position
          from jsonb_array_elements(v_body->'athletes') x
         where coalesce(x->>'id', '') <> '' and coalesce(x->>'fullName', x->>'displayName', '') <> ''
      loop
        select r.player_id, r.outcome into v_pid, v_outcome
          from public.nba_resolve_espn_player(a.espn_id, a.full_name, v_abbr, a.position) r;
        v_athletes := v_athletes + 1;
        if v_outcome = 'conflict' then v_conflicts := v_conflicts + 1; continue; end if;
        if v_outcome = 'inserted' then v_inserted := v_inserted + 1;
        elsif v_outcome = 'matched_by_name' then v_matched := v_matched + 1; end if;
        update public.nba_players
           set current_team_abbr = v_abbr,
               position = coalesce(position, a.position),
               is_active_2026 = true,
               last_synced_at = now()
         where id = v_pid
           and (current_team_abbr is distinct from v_abbr or is_active_2026 is distinct from true or position is null);
      end loop;

      update public.nba_espn_roster_requests
         set drained_at = now(), outcome = jsonb_build_object('ok', true, 'athletes', v_n)
       where request_id = q.request_id;
      v_teams := v_teams + 1;
    -- when-others-timeout-blind: intentional — per-team loop that records and continues; a 57014
    -- kill must end the statement, not be swallowed into the next team.
    exception when others then
      v_errors := v_errors || sqlerrm;
      update public.nba_espn_roster_requests
         set drained_at = now(), outcome = jsonb_build_object('ok', false, 'error', sqlerrm)
       where request_id = q.request_id;
    end;
  end loop;

  -- Cards synced from Top Shot before their player existed.
  update public.fast_break_topshot_cards c
     set nba_player_id = m.id
    from (select c2.user_id, c2.run_id, c2.game_date, c2.player_name,
                 (select coalesce(np.id, npa.nba_player_id)
                    from (select public.normalize_player_name(c2.player_name) as k) kk
                    left join public.nba_players np on np.full_name_normalized = kk.k
                    left join public.nba_player_aliases npa on npa.alias_normalized = kk.k
                   limit 1) as id
            from public.fast_break_topshot_cards c2
           where c2.nba_player_id is null) m
   where c.nba_player_id is null and m.id is not null
     and c.user_id = m.user_id and c.run_id = m.run_id and c.game_date = m.game_date
     and c.player_name = m.player_name;
  get diagnostics v_relinked = row_count;

  if not exists (select 1 from public.nba_espn_roster_requests
                  where dispatched_at > now() - interval '20 hours') then
    for i in 1..30 loop
      v_req := net.http_get(
        url := 'https://site.api.espn.com/apis/site/v2/sports/basketball/nba/teams/' || i || '/roster',
        timeout_milliseconds := 20000);
      insert into public.nba_espn_roster_requests (request_id, espn_team_id) values (v_req, i);
      v_dispatched := v_dispatched + 1;
    end loop;
  end if;

  perform public.log_pipeline_run(
    'nba-espn-roster', v_started, v_athletes, v_inserted, v_conflicts,
    cardinality(v_errors) = 0,
    case when cardinality(v_errors) = 0 then null else left(array_to_string(v_errors, '; '), 1000) end,
    null, null, null,
    jsonb_build_object('teams_drained', v_teams, 'athletes', v_athletes, 'inserted', v_inserted,
                       'matched_by_name', v_matched, 'conflicts', v_conflicts,
                       'cards_relinked', v_relinked, 'dispatched', v_dispatched,
                       'errors', cardinality(v_errors)));

  return jsonb_build_object('teams_drained', v_teams, 'athletes', v_athletes, 'inserted', v_inserted,
                            'matched_by_name', v_matched, 'conflicts', v_conflicts,
                            'cards_relinked', v_relinked, 'dispatched', v_dispatched, 'errors', v_errors);
end
$function$;
revoke execute on function public.nba_espn_roster_sync() from public, anon, authenticated;
grant execute on function public.nba_espn_roster_sync() to postgres, service_role;
-- anon-exec: revoked (nba_espn_roster_sync) — new function; writes nba_players, pg_cron caller is postgres.

select cron.schedule('rpc-nba-espn-roster-sync', '13,19 15 * * *', $$select public.nba_espn_roster_sync()$$);
