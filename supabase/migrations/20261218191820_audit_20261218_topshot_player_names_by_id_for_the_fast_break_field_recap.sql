-- audit_20261218_topshot_player_names_by_id_for_the_fast_break_field_recap
--
-- 2026-12-18 ~11:18 AM PT (claude.ai cloud chat; Trevor 11:11 AM PT: "Keep going").
--
-- WHAT. An id-keyed directory of NBA players, read from Top Shot's own player service, so the Fast Break
-- "How the field did" panel can say WHO the field used. fast_break_atlas_contests.player_usage holds NBA
-- player ids with the share of lineups that fielded each; RPC could name only 121 of the 282 ids in it
-- (players.nba_stats_id; nba_players.nba_stats_id is empty), so the 11:00 AM panel showed no players.
--
--   public.topshot_atlas_players             player_id -> player_name, team_name, team_id, position
--   public.topshot_atlas_player_names_tick() seeds ids from player_usage, asks Atlas for up to 100 at a
--                                            time by id (PlayerService/SearchPlayers playerIds), stores
--                                            the names; pg_cron :28 and :58
--
-- WHY BY ID. A name is not a person (docs/reference/player-identity.md). The usage rows carry the NBA
-- player id, Atlas answers that id with its own name for it, and nothing here matches on a name.
-- Probe 12-18 ~11:13 AM PT: 100 ids asked, 100 players returned, 100 distinct ids, 0 blank names.
--
-- WHAT IS NOT STORED. The same response carries prices, market cap and season averages. None of it is
-- kept: the builder page asks tools not to show those figures, and RPC has its own.
--
-- RULES OF THE LANE.
--   * One request in flight. A request with no response after 10 minutes, a challenge (403/408/429/5xx)
--     or an unusable body clears the mark, and the same ids are asked again (once a tick).
--   * An id Atlas answers WITHOUT (asked, 200, not in the answer) is not known to it: asked again in 7
--     days, never guessed. The panel names a night's players only when every one of them has a name.
--   * A named row is re-read after 30 days (team and position change).
--   * Base and headers come from the routing helpers (atlas_host_routing), as every Top Shot lane's do
--     since 20261218175338; this lane gets its own row.
--   * Every request is recorded in atlas_ondemand_requests (fn 'players:nba'), which the 4xx alert arm
--     joins as 'atlas-ondemand'. topshot_atlas_players.request_id is the in-flight mark and is cleared
--     on collect, so it is not a dispatch record.
--   * ok = no failed read. A challenge is not a failure (it is asked again); a 200 with a bad body or
--     any other 4xx is.
--
-- anon-exec: revoked (topshot_atlas_player_names_tick) — new fn; EXECUTE for postgres and service_role only.
--
-- Revert: SELECT cron.unschedule('rpc-topshot-atlas-player-names');
--         DROP FUNCTION public.topshot_atlas_player_names_tick();
--         DELETE FROM public.atlas_host_routing WHERE lane = 'topshot_atlas_player_names_tick';
--         DELETE FROM public.pipeline_cadence_watchlist WHERE pipeline = 'topshot-atlas-player-names';
--         DROP TABLE public.topshot_atlas_players;
--   (the panel then shows no players again, as it did at 11:00 AM PT; nothing else reads the table).

CREATE TABLE public.topshot_atlas_players (
  player_id     text        PRIMARY KEY CHECK (player_id ~ '^[0-9]+$'),
  player_name   text,
  team_name     text,
  team_id       text,
  position      text,
  first_seen_at timestamptz NOT NULL DEFAULT now(),
  fetched_at    timestamptz,
  request_id    bigint,
  asked_at      timestamptz,
  misses        integer     NOT NULL DEFAULT 0,
  next_ask_at   timestamptz
);
CREATE INDEX topshot_atlas_players_in_flight_idx ON public.topshot_atlas_players (request_id) WHERE request_id IS NOT NULL;
ALTER TABLE public.topshot_atlas_players ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.topshot_atlas_players FROM PUBLIC, anon, authenticated;
COMMENT ON TABLE public.topshot_atlas_players IS
  'NBA player id -> the name Top Shot gives it (Atlas PlayerService/SearchPlayers by playerIds; topshot_atlas_player_names_tick). Keyed by the NBA player id that fast_break_atlas_contests.player_usage carries; nothing is matched on a name. player_name NULL = not asked yet, or Atlas answered without it (misses, next_ask_at). request_id = the lookup in flight, cleared on collect; fetched_at = when Atlas last answered for the id. Prices and season stats in the same response are not stored. 2026-12-18.';

INSERT INTO public.atlas_host_routing (lane, product, base_url, note)
VALUES ('topshot_atlas_player_names_tick', 'nba', 'https://nbatopshot.com/api/atlas/public/atlas.v1.',
        '2026-12-18: new lane, on the documented mount from its first request');

CREATE OR REPLACE FUNCTION public.topshot_atlas_player_names_tick()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  c_lane  constant text := 'topshot_atlas_player_names_tick';
  c_batch constant integer := 100;
  v_req   bigint;
  v_resp  record;
  v_body  jsonb;
  v_ids   text[];
  v_id    bigint;
  v_n     integer;
  v_seeded     integer := 0;
  v_named      integer := 0;
  v_missed     integer := 0;
  v_http_ok    integer := 0;
  v_challenged integer := 0;
  v_failed     integer := 0;
  v_pending    integer := 0;
  v_dispatched integer := 0;
  v_error text;
  v_extra jsonb;
  v_ok    boolean;
BEGIN
  BEGIN
    -- 1. every NBA player id the field has used
    INSERT INTO public.topshot_atlas_players (player_id)
    SELECT DISTINCT u ->> 'playerId'
      FROM public.fast_break_atlas_contests c
     CROSS JOIN LATERAL jsonb_array_elements(c.player_usage) u
     WHERE jsonb_typeof(c.player_usage) = 'array'
       AND (u ->> 'playerId') ~ '^[0-9]+$'
    ON CONFLICT (player_id) DO NOTHING;
    GET DIAGNOSTICS v_seeded = ROW_COUNT;

    -- 2. read back the lookup in flight
    FOR v_req IN
      SELECT DISTINCT p.request_id FROM public.topshot_atlas_players p WHERE p.request_id IS NOT NULL ORDER BY 1
    LOOP
      SELECT r.status_code, r.content, r.error_msg INTO v_resp FROM net._http_response r WHERE r.id = v_req;
      IF NOT FOUND THEN
        IF EXISTS (SELECT 1 FROM public.topshot_atlas_players p
                    WHERE p.request_id = v_req AND p.asked_at > now() - interval '10 minutes') THEN
          v_pending := v_pending + 1;
          CONTINUE;
        END IF;
        UPDATE public.topshot_atlas_players SET request_id = NULL WHERE request_id = v_req;
        v_challenged := v_challenged + 1;
        v_error := coalesce(v_error, 'no response after 10 min');
        CONTINUE;
      END IF;

      v_body := CASE WHEN v_resp.status_code = 200 AND v_resp.content IS NOT NULL
                          AND pg_input_is_valid(v_resp.content, 'jsonb') THEN v_resp.content::jsonb END;
      IF v_body IS NULL OR jsonb_typeof(v_body -> 'players') IS DISTINCT FROM 'array' THEN
        -- Not an answer. Clear the mark; step 3 asks for the same ids again (once a tick).
        UPDATE public.topshot_atlas_players SET request_id = NULL WHERE request_id = v_req;
        IF v_resp.status_code IS NULL OR v_resp.status_code IN (403, 408, 429) OR v_resp.status_code >= 500 THEN
          v_challenged := v_challenged + 1;
        ELSE
          v_failed := v_failed + 1;
        END IF;
        v_error := coalesce(v_error, format('HTTP %s %s', coalesce(v_resp.status_code::text, 'none'),
                                            left(coalesce(v_resp.error_msg, v_resp.content, ''), 80)));
        CONTINUE;
      END IF;
      v_http_ok := v_http_ok + 1;

      -- Names for the ids THIS request asked for. A player in the answer that was not asked is ignored.
      UPDATE public.topshot_atlas_players p
         SET player_name = btrim(x.pl ->> 'playerName'),
             team_name   = nullif(btrim(x.pl ->> 'teamName'), ''),
             team_id     = nullif(btrim(x.pl ->> 'teamId'), ''),
             position    = nullif(btrim(x.pl ->> 'position'), ''),
             fetched_at  = now(), request_id = NULL, misses = 0, next_ask_at = NULL
        FROM jsonb_array_elements(v_body -> 'players') x(pl)
       WHERE p.request_id = v_req
         AND p.player_id = x.pl ->> 'playerId'
         AND nullif(btrim(x.pl ->> 'playerName'), '') IS NOT NULL;
      GET DIAGNOSTICS v_n = ROW_COUNT;
      v_named := v_named + v_n;

      -- Asked, answered, and not in the answer: Atlas does not know this id. A name already held stays.
      UPDATE public.topshot_atlas_players
         SET request_id = NULL, fetched_at = now(), misses = misses + 1, next_ask_at = now() + interval '7 days'
       WHERE request_id = v_req;
      GET DIAGNOSTICS v_n = ROW_COUNT;
      v_missed := v_missed + v_n;
    END LOOP;

    -- 3. ask: one request in flight, unnamed ids first, then names older than 30 days
    IF NOT EXISTS (SELECT 1 FROM public.topshot_atlas_players p WHERE p.request_id IS NOT NULL) THEN
      SELECT array_agg(s.player_id) INTO v_ids
        FROM (SELECT p.player_id
                FROM public.topshot_atlas_players p
               WHERE (p.player_name IS NULL AND (p.next_ask_at IS NULL OR p.next_ask_at <= now()))
                  OR (p.player_name IS NOT NULL AND p.fetched_at < now() - interval '30 days')
               ORDER BY (p.player_name IS NULL) DESC, p.fetched_at NULLS FIRST, p.player_id
               LIMIT c_batch) s;
      IF v_ids IS NOT NULL THEN
        v_id := net.http_post(
          url := public.atlas_public_base('nba', c_lane) || 'PlayerService/SearchPlayers',
          body := jsonb_build_object('product', 'nba', 'playerIds', to_jsonb(v_ids), 'limit', 200),
          headers := public.atlas_market_headers('nba'),
          timeout_milliseconds := 20000);
        INSERT INTO public.atlas_ondemand_requests (request_id, fn) VALUES (v_id, 'players:nba')
        ON CONFLICT (request_id) DO NOTHING;
        UPDATE public.topshot_atlas_players SET request_id = v_id, asked_at = now() WHERE player_id = ANY (v_ids);
        v_dispatched := 1;
      END IF;
    END IF;

    v_extra := jsonb_build_object(
      'source', 'atlas_player_service',
      'seeded', v_seeded, 'named', v_named, 'not_known_to_atlas', v_missed,
      'http_ok', v_http_ok, 'challenged', v_challenged, 'http_failed', v_failed, 'still_pending', v_pending,
      'dispatched', v_dispatched, 'asked_ids', coalesce(cardinality(v_ids), 0),
      'ids', (SELECT count(*) FROM public.topshot_atlas_players),
      'unnamed', (SELECT count(*) FROM public.topshot_atlas_players p WHERE p.player_name IS NULL));
    IF v_error IS NOT NULL THEN
      v_extra := v_extra || jsonb_build_object('error', v_error);
    END IF;
    -- ok = no failed read. A challenge is asked again and is not a failure.
    v_ok := v_failed = 0;
    PERFORM public.log_pipeline_run('topshot-atlas-player-names', v_ok, v_extra);
    RETURN v_extra || jsonb_build_object('ok', v_ok);
  EXCEPTION WHEN query_canceled OR OTHERS THEN
    PERFORM public.log_pipeline_run('topshot-atlas-player-names', false,
      jsonb_build_object('error', left(SQLERRM, 300), 'sqlstate', SQLSTATE));
    RETURN jsonb_build_object('ok', false, 'error', SQLERRM);
  END;
END
$function$;

REVOKE EXECUTE ON FUNCTION public.topshot_atlas_player_names_tick() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.topshot_atlas_player_names_tick() TO postgres, service_role;

SELECT cron.schedule('rpc-topshot-atlas-player-names', '28,58 * * * *', $c$SELECT public.topshot_atlas_player_names_tick()$c$);

INSERT INTO public.pipeline_cadence_watchlist (pipeline, max_silent_minutes, severity, notes, is_active, max_minutes_without_success)
VALUES ('topshot-atlas-player-names', 180, 'info',
        'pg_cron rpc-topshot-atlas-player-names (28,58 * * * *) since 2026-12-18. NBA player id -> name from Atlas PlayerService (topshot_atlas_player_names_tick), for the Fast Break field recap; logs every tick, most ticks ask nothing. Silence = the job stopped.',
        true, 720)
ON CONFLICT (pipeline) DO NOTHING;
