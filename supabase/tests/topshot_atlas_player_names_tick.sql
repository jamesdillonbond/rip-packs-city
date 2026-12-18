-- DB invariant: public.topshot_atlas_player_names_tick -- the id-keyed NBA player directory behind the
-- Fast Break "How the field did" panel (pg_cron rpc-topshot-atlas-player-names, :28 and :58).
-- Claims:
--   1. it seeds every numeric playerId in fast_break_atlas_contests.player_usage, once;
--   2. it asks Atlas by ID (PlayerService/SearchPlayers playerIds), at most 100 ids, ONE request in flight,
--      on the base and headers the routing helpers answer, and records the request in
--      atlas_ondemand_requests (fn 'players:nba') so the 4xx alert arm can attribute it;
--   3. a 200 names exactly the ids that request asked for: a player in the answer that was not asked is
--      ignored, and an asked id the answer lacks (or names blank) stays unnamed, counted as a miss and
--      not asked again for 7 days -- never guessed;
--   4. a challenge (403) or a request with no response after 10 minutes clears the mark and is asked
--      again, and the run stays ok; a 200 with a bad body or another 4xx fails the run;
--   5. a name older than 30 days is re-read, after the unnamed ids, and a miss on it keeps the name;
--   6. an error inside the tick is logged as a failed run, not raised.
--
-- The function DDL below is VERBATIM from the committed migration
-- (supabase/migrations/20261218191820_audit_20261218_topshot_player_names_by_id_for_the_fast_break_field_recap.sql).
-- __tests__/db-invariants-drift-guard.test.ts fails CI on drift.

BEGIN;

CREATE SCHEMA IF NOT EXISTS net;
CREATE SEQUENCE net._req_seq START 100;
CREATE TABLE net._sent (id bigint, url text, body jsonb, headers jsonb);
CREATE FUNCTION net.http_post(url text, body jsonb, params jsonb DEFAULT '{}'::jsonb, headers jsonb DEFAULT '{}'::jsonb, timeout_milliseconds int DEFAULT 5000)
  RETURNS bigint LANGUAGE sql AS $$ INSERT INTO net._sent VALUES (nextval('net._req_seq'), url, body, headers) RETURNING id $$;
CREATE TABLE net._http_response (id bigint, status_code int, content text, error_msg text);
CREATE FUNCTION public.atlas_public_base(text, text) RETURNS text LANGUAGE sql AS $$ SELECT 'https://base.test/' || $1 || '/' || $2 || '/' $$;
CREATE FUNCTION public.atlas_market_headers(text) RETURNS jsonb LANGUAGE sql AS $$ SELECT jsonb_build_object('user-agent', 'ua-for-' || $1) $$;
CREATE TABLE public.atlas_ondemand_requests (request_id bigint PRIMARY KEY, fn text, dispatched_at timestamptz DEFAULT now());
CREATE TABLE public.fast_break_atlas_contests (contest_id text PRIMARY KEY, player_usage jsonb);
CREATE TABLE public._runs (pipeline text, ok boolean, extra jsonb);
CREATE FUNCTION public.log_pipeline_run(text, boolean, jsonb) RETURNS void LANGUAGE sql AS $$ INSERT INTO public._runs VALUES ($1, $2, $3) $$;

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

-- ── fixtures ──────────────────────────────────────────────────────────────────────────────────────
-- 103 numeric ids across two contests (one id in both), plus junk the seed must skip.
INSERT INTO public.fast_break_atlas_contests VALUES
  ('c1', (SELECT jsonb_agg(jsonb_build_object('playerId', (1000 + g)::text, 'lineupPct', 50)) FROM generate_series(1, 102) g)),
  ('c2', '[{"playerId":"1001","lineupPct":9},{"playerId":"2544","lineupPct":80},{"playerId":"abc"},{"lineupPct":3},{"playerId":""}]'::jsonb),
  ('c3', NULL),
  ('c4', '{"not":"an array"}'::jsonb);

DO $t$
DECLARE r jsonb; v_req bigint; v_req2 bigint; v_sent record;
BEGIN
  -- 1 + 2. seed, then one request of at most 100 ids
  r := public.topshot_atlas_player_names_tick();
  PERFORM _assert_eq((r ->> 'seeded'), '103', 'seeds each numeric id once (102 + 2544), skipping junk');
  PERFORM _assert_eq((r ->> 'dispatched'), '1', 'asks once');
  PERFORM _assert_eq((r ->> 'asked_ids'), '100', 'at most 100 ids a request');
  PERFORM _assert_eq((r ->> 'ok'), 'true', 'a tick that only asks is ok');
  SELECT * INTO v_sent FROM net._sent;
  v_req := v_sent.id;
  PERFORM _assert_eq(v_sent.url, 'https://base.test/nba/topshot_atlas_player_names_tick/PlayerService/SearchPlayers',
                     'the base is the routing helper''s answer for THIS lane');
  PERFORM _assert_eq(v_sent.headers ->> 'user-agent', 'ua-for-nba', 'headers come from atlas_market_headers(nba)');
  PERFORM _assert_eq(v_sent.body ->> 'product', 'nba', 'product nba');
  PERFORM _assert_eq(jsonb_array_length(v_sent.body -> 'playerIds')::text, '100', 'asked BY ID, 100 of them');
  PERFORM _assert_eq((SELECT fn FROM public.atlas_ondemand_requests WHERE request_id = v_req), 'players:nba',
                     'the request is recorded where the 4xx arm can attribute it');
  PERFORM _assert_eq((SELECT count(*)::text FROM public.topshot_atlas_players WHERE request_id = v_req), '100', 'asked rows carry the mark');

  -- one in flight: no response yet -> nothing new is asked, nothing is cleared
  r := public.topshot_atlas_player_names_tick();
  PERFORM _assert_eq((r ->> 'seeded'), '0', 'seeding is idempotent');
  PERFORM _assert_eq((r ->> 'dispatched'), '0', 'ONE request in flight');
  PERFORM _assert_eq((r ->> 'still_pending'), '1', 'the in-flight request is pending, not failed');
  PERFORM _assert_eq((SELECT count(*)::text FROM net._sent), '1', 'no second request');

  -- 3. the answer: names 98 of the 100 asked; lacks one; names one blank; adds one nobody asked for
  INSERT INTO net._http_response
  SELECT v_req, 200, jsonb_build_object('totalCount', '99', 'players',
           (SELECT jsonb_agg(jsonb_build_object('playerId', p.player_id,
                     'playerName', CASE WHEN p.rn = 2 THEN '   ' ELSE ' Player ' || p.player_id || ' ' END,
                     'teamName', 'Team T', 'teamId', '161', 'position', 'G', 'marketCapCents', '999'))
              FROM (SELECT player_id, row_number() OVER (ORDER BY player_id) rn
                      FROM public.topshot_atlas_players WHERE request_id = v_req) p
             WHERE p.rn <> 1)
           || '[{"playerId":"777777","playerName":"Nobody Asked"}]'::jsonb)::text, NULL;
  r := public.topshot_atlas_player_names_tick();
  PERFORM _assert_eq((r ->> 'named'), '98', 'names exactly the asked ids the answer names');
  PERFORM _assert_eq((r ->> 'not_known_to_atlas'), '2', 'the absent id and the blank name are misses');
  PERFORM _assert_eq((r ->> 'http_ok'), '1', 'one answer read');
  PERFORM _assert_eq((r ->> 'ok'), 'true', 'ok');
  PERFORM _assert((SELECT count(*) = 0 FROM public.topshot_atlas_players WHERE player_id = '777777'),
                  'a player in the answer that was not asked is ignored');
  PERFORM _assert_eq((SELECT player_name FROM public.topshot_atlas_players WHERE player_id = '1050'), 'Player 1050', 'the name is stored trimmed');
  PERFORM _assert_eq((SELECT team_name || '/' || team_id || '/' || position FROM public.topshot_atlas_players WHERE player_id = '1050'), 'Team T/161/G', 'team and position stored');
  PERFORM _assert((SELECT count(*) = 2 FROM public.topshot_atlas_players
                    WHERE player_name IS NULL AND misses = 1 AND request_id IS NULL
                      AND next_ask_at > now() + interval '6 days' AND next_ask_at <= now() + interval '7 days'),
                  'a miss stays unnamed and waits 7 days: never guessed');
  -- the same tick asked for the 3 ids never asked; the two misses are NOT in it
  PERFORM _assert_eq((r ->> 'asked_ids'), '3', 'the next request asks only ids not asked yet (misses wait)');
  SELECT id INTO v_req2 FROM net._sent WHERE id <> v_req;

  -- 4a. a challenge clears the mark, re-asks, and the run stays ok
  INSERT INTO net._http_response VALUES (v_req2, 403, '<html>challenge</html>', NULL);
  r := public.topshot_atlas_player_names_tick();
  PERFORM _assert_eq((r ->> 'challenged'), '1', 'a 403 is a challenge');
  PERFORM _assert_eq((r ->> 'http_failed'), '0', 'not a failure');
  PERFORM _assert_eq((r ->> 'ok'), 'true', 'a challenged tick is ok');
  PERFORM _assert_eq((r ->> 'asked_ids'), '3', 'the same 3 ids are asked again');
  PERFORM _assert((SELECT count(*) = 0 FROM public.topshot_atlas_players WHERE request_id = v_req2), 'the challenged mark is cleared');

  -- 4b. a 200 with a body that is not an answer fails the run and names nothing
  INSERT INTO net._http_response SELECT max(id), 200, '{"playerz":[]}', NULL FROM net._sent;
  r := public.topshot_atlas_player_names_tick();
  PERFORM _assert_eq((r ->> 'http_failed'), '1', 'a 200 without a players array is a failed read');
  PERFORM _assert_eq((r ->> 'ok'), 'false', 'and fails the run');
  PERFORM _assert_eq((r ->> 'named'), '0', 'nothing is named from it');
  PERFORM _assert((r ->> 'error') LIKE 'HTTP 200%', 'the error says what came back');

  -- 4c. another 4xx fails the run too
  INSERT INTO net._http_response SELECT max(id), 400, '{"code":"invalid_argument"}', NULL FROM net._sent;
  r := public.topshot_atlas_player_names_tick();
  PERFORM _assert_eq((r ->> 'ok'), 'false', 'a 400 fails the run');

  -- 4d. no response after 10 minutes: cleared and asked again, ok
  UPDATE public.topshot_atlas_players SET asked_at = now() - interval '11 minutes' WHERE request_id IS NOT NULL;
  r := public.topshot_atlas_player_names_tick();
  PERFORM _assert_eq((r ->> 'challenged'), '1', 'a request that never answered is given up after 10 minutes');
  PERFORM _assert_eq((r ->> 'ok'), 'true', 'ok');
  PERFORM _assert_eq((r ->> 'dispatched'), '1', 'and asked again');

  -- 5. names older than 30 days are re-read AFTER unnamed ids; a miss on a named row keeps its name
  INSERT INTO net._http_response
  SELECT (SELECT max(id) FROM net._sent), 200, jsonb_build_object('players',
           (SELECT jsonb_agg(jsonb_build_object('playerId', player_id, 'playerName', 'P' || player_id))
              FROM public.topshot_atlas_players WHERE request_id IS NOT NULL))::text, NULL;
  UPDATE public.topshot_atlas_players SET fetched_at = now() - interval '31 days' WHERE player_id IN ('1050', '1051');
  r := public.topshot_atlas_player_names_tick();
  PERFORM _assert_eq((r ->> 'named'), '3', 'the 3 are named at last');
  PERFORM _assert_eq((r ->> 'asked_ids'), '2', 'then the two stale names are re-read');
  PERFORM _assert_eq((SELECT body -> 'playerIds' FROM net._sent ORDER BY id DESC LIMIT 1)::text, '["1050", "1051"]', 'exactly the stale ones');
  INSERT INTO net._http_response SELECT max(id), 200, '{"players":[{"playerId":"1050","playerName":"Renamed"}]}', NULL FROM net._sent;
  r := public.topshot_atlas_player_names_tick();
  PERFORM _assert_eq((SELECT player_name FROM public.topshot_atlas_players WHERE player_id = '1050'), 'Renamed', 'a re-read updates the name');
  PERFORM _assert_eq((SELECT player_name FROM public.topshot_atlas_players WHERE player_id = '1051'), 'Player 1051', 'a miss on a named row KEEPS the name');
  PERFORM _assert_eq((r ->> 'dispatched'), '0', 'nothing left to ask');
  PERFORM _assert_eq((r ->> 'unnamed'), '2', 'only the two misses are unnamed');

  -- every run was logged under the lane's own name
  PERFORM _assert((SELECT count(*) = 9 AND bool_and(pipeline = 'topshot-atlas-player-names') FROM public._runs), 'one log row a tick');
  PERFORM _assert_eq((SELECT count(*)::text FROM public._runs WHERE NOT ok), '2', 'exactly the two failed reads logged not-ok');
END $t$;

-- 6. an error inside the tick is a failed run, not an exception
ALTER TABLE public.atlas_ondemand_requests RENAME TO _gone;
UPDATE public.topshot_atlas_players SET player_name = NULL, next_ask_at = NULL, request_id = NULL WHERE player_id = '1050';
DO $t$
DECLARE r jsonb;
BEGIN
  r := public.topshot_atlas_player_names_tick();
  PERFORM _assert_eq((r ->> 'ok'), 'false', 'a broken tick answers not-ok');
  PERFORM _assert((SELECT NOT ok AND extra ->> 'sqlstate' = '42P01' FROM public._runs ORDER BY ctid DESC LIMIT 1), 'and logs the failure with its sqlstate');
  PERFORM _assert((SELECT request_id IS NULL FROM public.topshot_atlas_players WHERE player_id = '1050'), 'the failed tick left no mark behind');
END $t$;

ROLLBACK;
