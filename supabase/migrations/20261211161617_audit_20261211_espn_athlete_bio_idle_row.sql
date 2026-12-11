-- 2026-12-11 8:16 AM PT (Cowork cloud; Trevor: "Work through anything still open"). From the daytime monitor's
-- 8:05 AM PT filing (inbox 2026-12-11T1610Z, item 1).
--
-- `espn-athlete-bio` read as stalled for 2,552 minutes (line: 2,130) while pg_cron job 838 succeeded every 10
-- minutes. Confirmed in the function body, not assumed: when a tick drains nothing and requests nothing it returns
-- {idle: true} WITHOUT a pipeline_runs row. Every athlete and college has been answered (espn_athlete_bio: 7,609
-- ok, 302 no_dob, none in flight; espn_colleges: 406 ok), so every tick is idle and the lane's last row was 12-09.
-- Same class as espn-search-crosswalk (20261211014148), same fix: on an idle tick, at most once per 24 h, log one
-- row under the same pipeline name with NULL counts and extra.idle = true.
--
-- ok on that row is false only when a lookup is unanswered AND not in flight. On a tick that requested nothing,
-- that is a lookup the lane has stopped asking for (out of tries), which is the one way it stalls for real. The
-- rule reads the two status columns and needs no knowledge of the retry caps.
--
-- Patched in place with a guarded replace (the idle return must occur exactly once, or the migration raises); the
-- function is 9.6 kB and its two net.http_get legs are untouched. search_path and ACL are preserved by
-- pg_get_functiondef + CREATE OR REPLACE.
-- anon-exec: unchanged (espn_athlete_bio_tick) — body-only replace of an existing fn; ACL preserved, verified anon=false after apply.
--
-- Read back after apply: proconfig {search_path=pg_catalog, public} unchanged, not SECURITY DEFINER (as before),
-- anon EXECUTE false, `lookups_stuck` present in prosrc. The first idle tick after apply writes the row.
--
-- Revert: re-run this DO block with the replace inverted (remove everything from "-- Idle tick (2026-12-11)" to
-- the "end if;" above the idle return), or restore the body from the newest earlier migration that defines
-- espn_athlete_bio_tick (check prosrc first).

DO $mig$
DECLARE
  def text := pg_get_functiondef('public.espn_athlete_bio_tick()'::regprocedure);
  a constant text := 'return jsonb_build_object(''idle'', true);';
BEGIN
  IF position('''idle'', true, ''athletes_answered''' in def) > 0 THEN
    RAISE EXCEPTION 'espn_athlete_bio_tick already logs an idle row; nothing to patch';
  END IF;
  IF (length(def) - length(replace(def, a, ''))) / length(a) <> 1 THEN
    RAISE EXCEPTION 'the idle return must occur exactly once in the live function; it does not';
  END IF;
  def := replace(def, a,
    '-- Idle tick (2026-12-11). Once a day, say so: with no row at all, a lane whose every athlete and' || E'\n' ||
    '    -- college has been answered reads the same as a dead one (its silence watch fired 12-11 with job' || E'\n' ||
    '    -- 838 succeeding every 10 minutes). Counts are NULL (nothing was offered or written). ok is false' || E'\n' ||
    '    -- only when a lookup is unanswered AND not in flight: on a tick that requested nothing, that is a' || E'\n' ||
    '    -- lookup the lane has stopped asking for.' || E'\n' ||
    '    if not exists (select 1 from public.pipeline_runs pr' || E'\n' ||
    '                    where pr.pipeline = ''espn-athlete-bio''' || E'\n' ||
    '                      and pr.started_at > now() - interval ''24 hours'') then' || E'\n' ||
    '      perform public.log_pipeline_run(' || E'\n' ||
    '        ''espn-athlete-bio'', v_started, null::int, null::int, null::int, s.stuck = 0,' || E'\n' ||
    '        case when s.stuck > 0 then s.stuck || '' athlete or college lookup(s) unanswered and no longer requested'' end,' || E'\n' ||
    '        null, null, null,' || E'\n' ||
    '        jsonb_build_object(''idle'', true, ''athletes_answered'', s.answered, ''athletes_in_flight'', s.in_flight,' || E'\n' ||
    '                           ''lookups_stuck'', s.stuck,' || E'\n' ||
    '                           ''duration_ms'', (extract(epoch from clock_timestamp() - v_started) * 1000)::int))' || E'\n' ||
    '        from (select' || E'\n' ||
    '                (select count(*) from public.espn_athlete_bio b where b.status in (''ok'', ''no_dob''))::int as answered,' || E'\n' ||
    '                (select count(*) from public.espn_athlete_bio b where b.request_id is not null)::int as in_flight,' || E'\n' ||
    '                ((select count(*) from public.espn_athlete_bio b where b.status not in (''ok'', ''no_dob'') and b.request_id is null)' || E'\n' ||
    '                 + (select count(*) from public.espn_colleges c where c.status <> ''ok'' and c.request_id is null))::int as stuck) s;' || E'\n' ||
    '    end if;' || E'\n' ||
    '    ' || a);
  EXECUTE def;
END
$mig$;
