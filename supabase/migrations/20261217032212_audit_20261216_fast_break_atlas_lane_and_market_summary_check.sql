-- audit_20261216_fast_break_atlas_lane_and_market_summary_check
--
-- Trevor 2026-12-16 ("Are we using this?" about https://nbatopshot.com/build/context.md, then "Do all you
-- can. Connect to the repo."). Top Shot's builder page lists public read methods RPC did not call. Two of
-- them are wired here; both were verified by hand against RPC's own data that evening (Project doc
-- claude/handoff-2026-12-16-atlas-public-methods.md).
--
-- 1. FAST BREAK NIGHTS FROM ATLAS. GameEngineService/GetContest is public and carries each night's
--    objectives (statKey / target / comparator / aggregation) and the Pro requirement (sets + badges).
--    Until now fast_break_nights was written only by the browser page sync (source 'topshot_page_sync');
--    docs and the table comment said GetContest "needs a user JWT". Measured 12-16 ~7:20 PM PT: 25 of 25
--    readable nights of the Dec 14-27 Classic and Pro runs carry the same targets in Atlas and in
--    fast_break_nights, and 22 of 22 dated Pro/Classic nights the same requirement text and count.
--    fast_break_atlas_tick() walks ListActiveRuns -> SearchContests -> GetContest (-> GetContestStats once
--    a contest is final) through pg_net and keeps one row per contest in fast_break_atlas_contests.
--    It then reconciles fast_break_nights under three rules:
--      a. no row for (run, night)            -> INSERT it with source 'atlas' (and create the run row the
--                                               way fast_break_ingest_topshot does, if the run is new);
--      b. a row another writer owns          -> NEVER overwritten. Same targets = verdict 'match';
--                                               different = verdict 'differs', counted and sampled in
--                                               pipeline_runs.extra. requirement is filled only where
--                                               requirement_count IS NULL (unknown), never replaced;
--      c. a row this lane wrote              -> kept in step with Atlas.
--    A night whose objectives use a stat key, comparator or aggregation not seen on 12-16 is NOT written:
--    targets = '{}' and verdict 'unparsed' (counted). Known keys: points, rebounds, assists, steals,
--    blocks, three_points_made, three_points_att; comparator GTE; aggregation CUMULATIVE.
--    GetContestStats stores submissions, wins, losses and per-player lineup counts (NBA player ids only;
--    no collector names or addresses are stored).
--
-- 2. DAILY LEDGER CHECK. MarketplaceService/GetMarketplaceSummary returns Top Shot's own trailing-24 h
--    purchases and volume. Measured 12-16 (window ending 7:01:51 PM PT): Top Shot 4,492 purchases /
--    $26,747.02 / 6 at or over $400; RPC 3,913 Moment sales + 421 marketplace pack sales + 150 shop pack
--    sales = 4,484 / $26,650.84 / 6. topshot_market_summary_check_tick() asks once a day, waits at least
--    30 minutes so the sale indexers have caught up with the window, counts the same window in sales and
--    pack_purchases, and stores both sides. RECORD-ONLY: `ok` means the comparison was made; the 2 % / 3 %
--    band in extra.within_band is one sample's guess and is not an alarm until a week of rows exists.
--
-- Both lanes call the documented mount (nbatopshot.com/api/atlas/public) with a User-Agent naming RPC,
-- as the builder page asks. At most 7 requests leave per Fast Break tick and 1 per summary tick. A
-- non-200 leaves the contest unfetched, so the next tick retries it.
--
-- Schedules and cadence rows: the companion migration audit_20261216_fast_break_atlas_lane_cron.
--
-- REVERT: SELECT cron.unschedule('rpc-fast-break-atlas'); SELECT cron.unschedule('rpc-topshot-market-summary-check');
--   DROP FUNCTION public.fast_break_atlas_tick(), public.topshot_market_summary_check_tick(),
--     public.fast_break_atlas_targets(jsonb), public.fast_break_atlas_objective_text(jsonb),
--     public.fast_break_atlas_requirement_text(jsonb), public.fast_break_atlas_requirement_count(jsonb);
--   DROP TABLE public.fast_break_atlas_contests, public.fast_break_atlas_requests,
--     public.topshot_market_summary_checks, public.topshot_market_summary_requests;
--   UPDATE public.pipeline_cadence_watchlist SET is_active = false
--    WHERE pipeline IN ('fast-break-atlas', 'topshot-market-summary-check');
--   Nights this lane wrote: DELETE FROM public.fast_break_nights WHERE source = 'atlas';
--
-- anon-exec: revoked (fast_break_atlas_targets) — new helper; EXECUTE revoked from PUBLIC/anon/authenticated, service_role only.
-- anon-exec: revoked (fast_break_atlas_objective_text) — new helper; EXECUTE revoked from PUBLIC/anon/authenticated, service_role only.
-- anon-exec: revoked (fast_break_atlas_requirement_text) — new helper; EXECUTE revoked from PUBLIC/anon/authenticated, service_role only.
-- anon-exec: revoked (fast_break_atlas_requirement_count) — new helper; EXECUTE revoked from PUBLIC/anon/authenticated, service_role only.
-- anon-exec: revoked (fast_break_atlas_tick) — new pg_cron writer; EXECUTE revoked from PUBLIC/anon/authenticated, service_role only.
-- anon-exec: revoked (topshot_market_summary_check_tick) — new pg_cron writer; EXECUTE revoked from PUBLIC/anon/authenticated, service_role only.

SET LOCAL lock_timeout = '3s';

CREATE TABLE IF NOT EXISTS public.fast_break_atlas_requests (
  request_id   bigint PRIMARY KEY,
  kind         text NOT NULL CHECK (kind IN ('runs', 'contests', 'contest', 'stats')),
  ref          text,
  requested_at timestamptz NOT NULL DEFAULT now(),
  collected_at timestamptz,
  status_code  integer,
  error        text
);
CREATE INDEX IF NOT EXISTS fast_break_atlas_requests_pending_idx
  ON public.fast_break_atlas_requests (requested_at) WHERE collected_at IS NULL;
ALTER TABLE public.fast_break_atlas_requests ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.fast_break_atlas_requests FROM PUBLIC, anon, authenticated;
COMMENT ON TABLE public.fast_break_atlas_requests IS
  'pg_net request log of the fast-break-atlas lane (fast_break_atlas_tick). kind: runs = ListActiveRuns, contests = SearchContests (ref = Atlas run id), contest = GetContest, stats = GetContestStats (ref = contest id). 2026-12-16.';

CREATE TABLE IF NOT EXISTS public.fast_break_atlas_contests (
  contest_id        text PRIMARY KEY,
  atlas_run_id      text NOT NULL,
  mode              text CHECK (mode IN ('classic', 'pro')),
  league            text,
  game_date         date NOT NULL,
  name              text,
  status            text,
  opens_at          timestamptz,
  locks_at          timestamptz,
  total_entries     integer,
  bench_enabled     boolean,
  has_win_condition boolean,
  objectives        jsonb,
  targets           jsonb,
  requirement       jsonb,
  requirement_text  text,
  requirement_count smallint,
  detail_fetched_at timestamptz,
  submissions       integer,
  wins              integer,
  losses            integer,
  player_usage      jsonb,
  stats_fetched_at  timestamptz,
  stats_final       boolean NOT NULL DEFAULT false,
  nights_verdict    text CHECK (nights_verdict IN ('inserted', 'atlas_row', 'match', 'differs', 'unparsed')),
  nights_checked_at timestamptz,
  list_seen_at      timestamptz NOT NULL DEFAULT now(),
  created_at        timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS fast_break_atlas_contests_run_date_idx
  ON public.fast_break_atlas_contests (atlas_run_id, game_date);
ALTER TABLE public.fast_break_atlas_contests ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.fast_break_atlas_contests FROM PUBLIC, anon, authenticated;
COMMENT ON TABLE public.fast_break_atlas_contests IS
  'One row per Top Shot Fast Break contest (a run''s night), read from Atlas GameEngineService by fast_break_atlas_tick. objectives / requirement are Atlas''s own JSON; targets uses nba_player_game_stats column keys and is ''{}'' when an objective is not a known cumulative >= stat. nights_verdict says how the night compares with fast_break_nights: inserted / atlas_row (this lane owns the row), match, differs (another writer''s row holds different targets; never overwritten), unparsed. player_usage = GetContestStats playerUsage (NBA player ids and lineup counts; no collector data). 2026-12-16.';

CREATE TABLE IF NOT EXISTS public.topshot_market_summary_requests (
  request_id   bigint PRIMARY KEY,
  requested_at timestamptz NOT NULL DEFAULT now(),
  collected_at timestamptz,
  status_code  integer,
  error        text
);
ALTER TABLE public.topshot_market_summary_requests ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.topshot_market_summary_requests FROM PUBLIC, anon, authenticated;
COMMENT ON TABLE public.topshot_market_summary_requests IS
  'pg_net request log of the topshot-market-summary-check lane (one GetMarketplaceSummary a day). 2026-12-16.';

CREATE TABLE IF NOT EXISTS public.topshot_market_summary_checks (
  window_end             timestamptz PRIMARY KEY,
  window_start           timestamptz NOT NULL,
  request_id             bigint,
  atlas_purchases        integer NOT NULL,
  atlas_volume_usd       numeric NOT NULL,
  atlas_buyers           integer,
  atlas_sellers          integer,
  atlas_big_purchases    integer,
  big_threshold_usd      numeric,
  rpc_moment_sales       integer NOT NULL,
  rpc_moment_usd         numeric NOT NULL,
  rpc_pack_market_sales  integer NOT NULL,
  rpc_pack_market_usd    numeric NOT NULL,
  rpc_pack_shop_sales    integer NOT NULL,
  rpc_pack_shop_usd      numeric NOT NULL,
  rpc_big_purchases      integer,
  rpc_unmapped_sales     integer,
  rpc_purchases          integer GENERATED ALWAYS AS (rpc_moment_sales + rpc_pack_market_sales + rpc_pack_shop_sales) STORED,
  rpc_volume_usd         numeric GENERATED ALWAYS AS (rpc_moment_usd + rpc_pack_market_usd + rpc_pack_shop_usd) STORED,
  purchases_gap_pct      numeric,
  volume_gap_pct         numeric,
  computed_at            timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.topshot_market_summary_checks ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.topshot_market_summary_checks FROM PUBLIC, anon, authenticated;
COMMENT ON TABLE public.topshot_market_summary_checks IS
  'Daily comparison of Top Shot''s own trailing-24 h marketplace summary (Atlas MarketplaceService/GetMarketplaceSummary) with RPC''s ledgers over the same window: sales (Moments) + pack_purchases secondary_sale rows with custom_id DAPPER_MARKETPLACE (collector pack market) and nba (Top Shot''s shop). gap_pct = (rpc - atlas) / atlas * 100. Record-only: no alarm reads it yet. 2026-12-16.';

COMMENT ON TABLE public.fast_break_nights IS
  'Top Shot Fast Break nightly stat targets per run (regular-season "thresholds" objective). Writers: the browser page sync (source topshot_page_sync) and, since 2026-12-16, fast_break_atlas_tick (source atlas; inserts only nights no other writer holds). Atlas GameEngineService/GetContest is public and carries the objectives; the 11-27 note that it needs a user JWT is retired.';

CREATE OR REPLACE FUNCTION public.fast_break_atlas_targets(p_objectives jsonb)
RETURNS jsonb
LANGUAGE plpgsql
IMMUTABLE
SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  o     jsonb;
  v_key text;
  v_out jsonb := '{}'::jsonb;
BEGIN
  IF p_objectives IS NULL OR jsonb_typeof(p_objectives) <> 'array' OR jsonb_array_length(p_objectives) = 0 THEN
    RETURN '{}'::jsonb;
  END IF;
  FOR o IN SELECT x FROM jsonb_array_elements(p_objectives) x LOOP
    v_key := CASE o->>'statKey'
      WHEN 'points' THEN 'pts' WHEN 'rebounds' THEN 'reb' WHEN 'assists' THEN 'ast'
      WHEN 'steals' THEN 'stl' WHEN 'blocks' THEN 'blk'
      WHEN 'three_points_made' THEN 'fg3m' WHEN 'three_points_att' THEN 'fg3a'
      ELSE NULL END;
    IF v_key IS NULL
       OR (o->>'comparator') IS DISTINCT FROM 'OBJECTIVE_COMPARATOR_GTE'
       OR (o->>'aggregation') IS DISTINCT FROM 'OBJECTIVE_AGGREGATION_CUMULATIVE'
       OR coalesce(o->>'target', '') !~ '^[0-9]{1,5}$'
       OR v_out ? v_key THEN
      RETURN '{}'::jsonb;
    END IF;
    v_out := v_out || jsonb_build_object(v_key, (o->>'target')::int);
  END LOOP;
  RETURN v_out;
END
$function$;

CREATE OR REPLACE FUNCTION public.fast_break_atlas_objective_text(p_objectives jsonb)
RETURNS text
LANGUAGE sql
IMMUTABLE
SET search_path TO 'pg_catalog'
AS $function$
  SELECT 'Combine for ' || string_agg((o->>'target') || ' ' || CASE o->>'statKey'
           WHEN 'points' THEN 'Points' WHEN 'rebounds' THEN 'Rebounds' WHEN 'assists' THEN 'Assists'
           WHEN 'steals' THEN 'Steals' WHEN 'blocks' THEN 'Blocks'
           WHEN 'three_points_made' THEN '3-Pointers Made' WHEN 'three_points_att' THEN '3-Pointers Attempted'
           ELSE o->>'statKey' END, ' + ' ORDER BY ord)
    FROM jsonb_array_elements(CASE WHEN jsonb_typeof(p_objectives) = 'array' THEN p_objectives ELSE '[]'::jsonb END)
         WITH ORDINALITY AS t(o, ord)
$function$;

CREATE OR REPLACE FUNCTION public.fast_break_atlas_requirement_count(p_requirement jsonb)
RETURNS smallint
LANGUAGE sql
IMMUTABLE
SET search_path TO 'pg_catalog'
AS $function$
  SELECT (
    (SELECT count(DISTINCT s->>'name') FROM jsonb_array_elements(
       CASE WHEN jsonb_typeof(p_requirement->'sets') = 'array' THEN p_requirement->'sets' ELSE '[]'::jsonb END) s)
  + (SELECT count(*) FROM jsonb_array_elements(
       CASE WHEN jsonb_typeof(p_requirement->'badges') = 'array' THEN p_requirement->'badges' ELSE '[]'::jsonb END) b)
  )::smallint
$function$;

CREATE OR REPLACE FUNCTION public.fast_break_atlas_requirement_text(p_requirement jsonb)
RETURNS text
LANGUAGE plpgsql
IMMUTABLE
SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  v_sets   text[];
  v_badges text[];
  v_list   text[];
  v_n      int;
  v_join   text;
BEGIN
  SELECT array_agg(nm ORDER BY ord) INTO v_sets
    FROM (SELECT s->>'name' AS nm, min(o) AS ord
            FROM jsonb_array_elements(
                   CASE WHEN jsonb_typeof(p_requirement->'sets') = 'array' THEN p_requirement->'sets' ELSE '[]'::jsonb END)
                 WITH ORDINALITY AS t(s, o)
           WHERE s->>'name' IS NOT NULL
           GROUP BY 1) z;
  SELECT array_agg(b->>'name' ORDER BY o) INTO v_badges
    FROM jsonb_array_elements(
           CASE WHEN jsonb_typeof(p_requirement->'badges') = 'array' THEN p_requirement->'badges' ELSE '[]'::jsonb END)
         WITH ORDINALITY AS t(b, o)
   WHERE b->>'name' IS NOT NULL;
  -- Only the two shapes seen on Top Shot's page (sets only, badges only) are worded; a mix returns NULL.
  IF coalesce(cardinality(v_sets), 0) > 0 AND coalesce(cardinality(v_badges), 0) = 0 THEN
    v_list := v_sets;
  ELSIF coalesce(cardinality(v_badges), 0) > 0 AND coalesce(cardinality(v_sets), 0) = 0 THEN
    v_list := v_badges;
  ELSE
    RETURN NULL;
  END IF;
  v_n := cardinality(v_list);
  v_join := CASE v_n WHEN 1 THEN v_list[1]
                     WHEN 2 THEN v_list[1] || ' or ' || v_list[2]
                     ELSE array_to_string(v_list[1:v_n - 1], ', ') || ', or ' || v_list[v_n] END;
  IF coalesce(cardinality(v_badges), 0) = 0 THEN
    RETURN 'Only ' || v_join || ' Moments can be fielded.';
  END IF;
  RETURN 'Only Moments with the ' || v_join || ' badge can be fielded.';
END
$function$;

-- The per-request handler in the collect LOOP below is bare OTHERS on purpose: it marks one unreadable answer and
-- moves on, and a 57014 kill must pass THROUGH it to the outer record-and-exit handler (WHEN query_canceled OR OTHERS).
-- when-others-timeout-blind: intentional — loop handler in fast_break_atlas_tick; the outer handler records the kill.
CREATE OR REPLACE FUNCTION public.fast_break_atlas_tick()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
#variable_conflict use_column
DECLARE
  c_base   constant text := 'https://nbatopshot.com/api/atlas/public/atlas.v1.';
  c_hdr    constant jsonb := jsonb_build_object('content-type', 'application/json', 'connect-protocol-version', '1',
                                                'user-agent', 'RipPacksCity/1.0 (+https://www.rippackscity.com)');
  c_run_re constant text := '^run-nba-(classic|pro)-(\d{4}-\d{2}-\d{2})$';
  v_today  date := (now() AT TIME ZONE 'America/Los_Angeles')::date;
  v_req    record;
  v_resp   record;
  v_c      record;
  v_night  record;
  v_body   jsonb;
  v_x      jsonb;
  v_m      text[];
  v_id     bigint;
  v_n      int;
  v_run    uuid;
  v_mode   text;
  v_start  date;
  v_end    date;
  v_name   text;
  v_verdict text;
  v_first_err text;
  v_collected int := 0; v_http_ok int := 0; v_http_fail int := 0; v_pending int := 0; v_bad int := 0;
  v_contests_seen int := 0; v_details int := 0; v_stats int := 0; v_dispatched int := 0;
  v_inserted int := 0; v_atlas_rows int := 0; v_match int := 0; v_differs int := 0; v_unparsed int := 0;
  v_runs_created int := 0; v_req_filled int := 0;
  v_differ_sample jsonb := '[]'::jsonb;
  v_extra  jsonb;
  v_ok     boolean;
BEGIN
  BEGIN
    -- 1. COLLECT what earlier ticks asked for.
    FOR v_req IN
      SELECT q.request_id, q.kind, q.ref, q.requested_at
        FROM public.fast_break_atlas_requests q
       WHERE q.collected_at IS NULL
       ORDER BY q.requested_at, q.request_id
       LIMIT 40
    LOOP
      SELECT r.status_code, r.content, r.error_msg, r.timed_out INTO v_resp
        FROM net._http_response r WHERE r.id = v_req.request_id;
      IF NOT FOUND THEN
        IF v_req.requested_at > now() - interval '10 minutes' THEN
          v_pending := v_pending + 1;
          CONTINUE;
        END IF;
        UPDATE public.fast_break_atlas_requests
           SET collected_at = now(), error = 'no response after 10 min'
         WHERE request_id = v_req.request_id;
        v_collected := v_collected + 1; v_http_fail := v_http_fail + 1;
        v_first_err := coalesce(v_first_err, v_req.kind || ': no response after 10 min');
        CONTINUE;
      END IF;
      v_collected := v_collected + 1;
      IF v_resp.status_code IS DISTINCT FROM 200 OR v_resp.content IS NULL OR left(ltrim(v_resp.content), 1) <> '{' THEN
        UPDATE public.fast_break_atlas_requests
           SET collected_at = now(), status_code = v_resp.status_code,
               error = left(coalesce(v_resp.error_msg, v_resp.content, 'empty body'), 200)
         WHERE request_id = v_req.request_id;
        v_http_fail := v_http_fail + 1;
        v_first_err := coalesce(v_first_err, format('%s: HTTP %s %s', v_req.kind,
                         coalesce(v_resp.status_code::text, 'none'),
                         left(coalesce(v_resp.error_msg, v_resp.content, ''), 80)));
        CONTINUE;
      END IF;

      BEGIN
        v_body := v_resp.content::jsonb;
        IF v_req.kind = 'runs' THEN
          FOR v_x IN
            SELECT x FROM jsonb_array_elements(coalesce(v_body->'runs', '[]'::jsonb)) x
             WHERE x->>'league' = 'nba' AND x->>'id' ~ c_run_re
          LOOP
            v_id := net.http_post(url := c_base || 'GameEngineService/SearchContests',
                                  body := jsonb_build_object('product', 'nba', 'runId', v_x->>'id', 'limit', 50),
                                  headers := c_hdr, timeout_milliseconds := 15000);
            INSERT INTO public.fast_break_atlas_requests (request_id, kind, ref) VALUES (v_id, 'contests', v_x->>'id');
            v_dispatched := v_dispatched + 1;
          END LOOP;
        ELSIF v_req.kind = 'contests' THEN
          INSERT INTO public.fast_break_atlas_contests AS t
            (contest_id, atlas_run_id, mode, league, game_date, name, status, opens_at, locks_at,
             total_entries, bench_enabled, has_win_condition, list_seen_at)
          SELECT x->>'id', x->>'runId', (regexp_match(x->>'runId', c_run_re))[1], x->>'league',
                 coalesce(substring(x->>'name' from '\d{4}-\d{2}-\d{2}')::date,
                          ((x->>'locksAt')::timestamptz AT TIME ZONE 'America/Los_Angeles')::date),
                 x->>'name', x->>'status', (x->>'opensAt')::timestamptz, (x->>'locksAt')::timestamptz,
                 nullif(x->>'totalEntries', '')::int, (x->>'benchEnabled')::boolean,
                 (x->>'hasWinCondition')::boolean, now()
            FROM jsonb_array_elements(coalesce(v_body->'contests', '[]'::jsonb)) x
           WHERE x->>'id' IS NOT NULL AND x->>'runId' ~ c_run_re AND x->>'locksAt' IS NOT NULL
          ON CONFLICT (contest_id) DO UPDATE
             SET name = excluded.name, status = excluded.status, game_date = excluded.game_date,
                 opens_at = excluded.opens_at, locks_at = excluded.locks_at,
                 total_entries = excluded.total_entries, bench_enabled = excluded.bench_enabled,
                 has_win_condition = excluded.has_win_condition, list_seen_at = excluded.list_seen_at;
          GET DIAGNOSTICS v_n = ROW_COUNT;
          v_contests_seen := v_contests_seen + v_n;
        ELSIF v_req.kind = 'contest' THEN
          v_x := v_body->'contest';
          IF v_x IS NULL OR (v_x->>'id') IS DISTINCT FROM v_req.ref THEN
            RAISE EXCEPTION 'GetContest answered for % (asked %)', coalesce(v_x->>'id', 'nothing'), v_req.ref;
          END IF;
          UPDATE public.fast_break_atlas_contests t
             SET objectives = v_x->'objectives',
                 targets = public.fast_break_atlas_targets(v_x->'objectives'),
                 requirement = v_x->'requirement',
                 requirement_text = public.fast_break_atlas_requirement_text(v_x->'requirement'),
                 requirement_count = public.fast_break_atlas_requirement_count(v_x->'requirement'),
                 status = coalesce(v_x->>'status', t.status),
                 total_entries = coalesce(nullif(v_x->>'totalEntries', '')::int, t.total_entries),
                 detail_fetched_at = now()
           WHERE t.contest_id = v_req.ref;
          v_details := v_details + 1;
        ELSIF v_req.kind = 'stats' THEN
          IF NOT (v_body ? 'submissions') THEN
            RAISE EXCEPTION 'GetContestStats payload has no submissions';
          END IF;
          UPDATE public.fast_break_atlas_contests t
             SET submissions = nullif(v_body->>'submissions', '')::int,
                 wins = nullif(v_body->>'wins', '')::int,
                 losses = nullif(v_body->>'losses', '')::int,
                 player_usage = v_body->'playerUsage',
                 stats_fetched_at = now(),
                 stats_final = (t.status = 'CONTEST_STATUS_FINAL')
           WHERE t.contest_id = v_req.ref;
          v_stats := v_stats + 1;
        END IF;
        UPDATE public.fast_break_atlas_requests
           SET collected_at = now(), status_code = 200 WHERE request_id = v_req.request_id;
        v_http_ok := v_http_ok + 1;
      -- Per-request handler inside the collect loop: bare OTHERS on purpose (see the marker above CREATE).
      EXCEPTION WHEN OTHERS THEN
        v_bad := v_bad + 1;
        v_first_err := coalesce(v_first_err, v_req.kind || ': ' || left(SQLERRM, 120));
        UPDATE public.fast_break_atlas_requests
           SET collected_at = now(), status_code = 200, error = left('unreadable: ' || SQLERRM, 200)
         WHERE request_id = v_req.request_id;
      END;
    END LOOP;

    -- 2. RECONCILE fast_break_nights. Another writer's row is never overwritten.
    FOR v_c IN
      SELECT t.contest_id, t.atlas_run_id, t.mode, t.game_date, t.objectives, t.targets,
             t.requirement_text, t.requirement_count
        FROM public.fast_break_atlas_contests t
       WHERE t.mode IN ('classic', 'pro') AND t.detail_fetched_at IS NOT NULL
         AND (t.nights_checked_at IS NULL OR t.nights_checked_at < t.detail_fetched_at)
       ORDER BY t.game_date, t.contest_id
       LIMIT 80
    LOOP
      IF v_c.targets IS NULL OR v_c.targets = '{}'::jsonb THEN
        v_verdict := 'unparsed'; v_unparsed := v_unparsed + 1;
      ELSE
        SELECT r.id, r.end_date INTO v_run, v_end
          FROM public.fast_break_runs r WHERE r.contest_id = 'contest-' || v_c.atlas_run_id;
        IF NOT FOUND THEN
          v_m := regexp_match(v_c.atlas_run_id, c_run_re);
          v_mode := v_m[1]; v_start := v_m[2]::date;
          SELECT max(t.game_date) INTO v_end
            FROM public.fast_break_atlas_contests t WHERE t.atlas_run_id = v_c.atlas_run_id;
          v_name := initcap(v_mode) || ' Run — ' || to_char(v_start, 'Mon FMDD') || '–' ||
                    CASE WHEN date_trunc('month', v_start) = date_trunc('month', v_end)
                         THEN to_char(v_end, 'FMDD') ELSE to_char(v_end, 'Mon FMDD') END;
          INSERT INTO public.fast_break_runs
            (name, start_date, end_date, lineup_size, format, objective, has_captain, is_active, mode, contest_id)
          VALUES (v_name, v_start, v_end, 5, v_mode, 'thresholds', false, false, v_mode, 'contest-' || v_c.atlas_run_id)
          ON CONFLICT (contest_id) WHERE contest_id IS NOT NULL DO NOTHING;
          SELECT r.id, r.end_date INTO v_run, v_end
            FROM public.fast_break_runs r WHERE r.contest_id = 'contest-' || v_c.atlas_run_id;
          IF v_today BETWEEN v_start AND v_end THEN
            UPDATE public.fast_break_runs SET is_active = (id = v_run)
             WHERE mode = v_mode AND is_active IS DISTINCT FROM (id = v_run);
          END IF;
          v_runs_created := v_runs_created + 1;
        ELSIF v_c.game_date > v_end THEN
          UPDATE public.fast_break_runs SET end_date = v_c.game_date WHERE id = v_run AND end_date < v_c.game_date;
        END IF;

        SELECT n.source, n.targets, n.requirement_count INTO v_night
          FROM public.fast_break_nights n WHERE n.run_id = v_run AND n.game_date = v_c.game_date;
        IF NOT FOUND THEN
          INSERT INTO public.fast_break_nights (run_id, game_date, objective, targets, source, requirement, requirement_count)
          VALUES (v_run, v_c.game_date, public.fast_break_atlas_objective_text(v_c.objectives), v_c.targets, 'atlas',
                  v_c.requirement_text, v_c.requirement_count)
          ON CONFLICT (run_id, game_date) DO NOTHING;
          v_verdict := 'inserted'; v_inserted := v_inserted + 1;
        ELSIF v_night.source = 'atlas' THEN
          UPDATE public.fast_break_nights n
             SET objective = public.fast_break_atlas_objective_text(v_c.objectives), targets = v_c.targets,
                 requirement = v_c.requirement_text, requirement_count = v_c.requirement_count
           WHERE n.run_id = v_run AND n.game_date = v_c.game_date AND n.source = 'atlas'
             AND (n.targets, n.requirement, n.requirement_count)
                 IS DISTINCT FROM (v_c.targets, v_c.requirement_text, v_c.requirement_count);
          v_verdict := 'atlas_row'; v_atlas_rows := v_atlas_rows + 1;
        ELSIF v_night.targets = v_c.targets THEN
          v_verdict := 'match'; v_match := v_match + 1;
          IF v_night.requirement_count IS NULL AND v_c.requirement_count IS NOT NULL THEN
            UPDATE public.fast_break_nights n
               SET requirement = v_c.requirement_text, requirement_count = v_c.requirement_count
             WHERE n.run_id = v_run AND n.game_date = v_c.game_date AND n.requirement_count IS NULL;
            GET DIAGNOSTICS v_n = ROW_COUNT;
            v_req_filled := v_req_filled + v_n;
          END IF;
        ELSE
          v_verdict := 'differs'; v_differs := v_differs + 1;
          IF jsonb_array_length(v_differ_sample) < 5 THEN
            v_differ_sample := v_differ_sample || jsonb_build_object('contest_id', v_c.contest_id,
              'mode', v_c.mode, 'game_date', v_c.game_date, 'atlas', v_c.targets, 'rpc', v_night.targets,
              'rpc_source', v_night.source);
          END IF;
        END IF;
      END IF;
      UPDATE public.fast_break_atlas_contests
         SET nights_verdict = v_verdict, nights_checked_at = now() WHERE contest_id = v_c.contest_id;
    END LOOP;

    -- 3. DISPATCH. At most 1 + 4 + 2 requests here (SearchContests calls go out in step 1 when a runs answer lands).
    -- Ask for the run list every ~6 h, or on the next tick after a runs / contests request failed.
    IF NOT EXISTS (SELECT 1 FROM public.fast_break_atlas_requests q
                    WHERE q.kind = 'runs' AND q.collected_at IS NULL)
       AND (NOT EXISTS (SELECT 1 FROM public.fast_break_atlas_requests q
                         WHERE q.kind = 'runs' AND q.error IS NULL
                           AND q.requested_at > now() - interval '5 hours 45 minutes')
            OR EXISTS (SELECT 1 FROM public.fast_break_atlas_requests q
                        WHERE q.kind = 'contests' AND q.error IS NOT NULL
                          AND q.requested_at > now() - interval '5 hours 45 minutes'
                          AND NOT EXISTS (SELECT 1 FROM public.fast_break_atlas_requests q2
                                           WHERE q2.kind = 'contests' AND q2.ref = q.ref
                                             AND q2.requested_at > q.requested_at))) THEN
      v_id := net.http_post(url := c_base || 'GameEngineService/ListActiveRuns', body := '{"product":"nba"}'::jsonb,
                            headers := c_hdr, timeout_milliseconds := 15000);
      INSERT INTO public.fast_break_atlas_requests (request_id, kind, ref) VALUES (v_id, 'runs', NULL);
      v_dispatched := v_dispatched + 1;
    END IF;
    FOR v_c IN
      SELECT t.contest_id
        FROM public.fast_break_atlas_contests t
       WHERE t.mode IN ('classic', 'pro')
         AND (t.detail_fetched_at IS NULL
              OR (t.status IS DISTINCT FROM 'CONTEST_STATUS_FINAL' AND t.detail_fetched_at < now() - interval '23 hours'))
         AND NOT EXISTS (SELECT 1 FROM public.fast_break_atlas_requests q
                          WHERE q.kind = 'contest' AND q.ref = t.contest_id AND q.collected_at IS NULL)
       ORDER BY (t.detail_fetched_at IS NOT NULL), abs(extract(epoch FROM (t.locks_at - now()))), t.contest_id
       LIMIT 4
    LOOP
      v_id := net.http_post(url := c_base || 'GameEngineService/GetContest',
                            body := jsonb_build_object('contestId', v_c.contest_id),
                            headers := c_hdr, timeout_milliseconds := 15000);
      INSERT INTO public.fast_break_atlas_requests (request_id, kind, ref) VALUES (v_id, 'contest', v_c.contest_id);
      v_dispatched := v_dispatched + 1;
    END LOOP;
    FOR v_c IN
      SELECT t.contest_id
        FROM public.fast_break_atlas_contests t
       WHERE t.mode IN ('classic', 'pro') AND t.status = 'CONTEST_STATUS_FINAL' AND NOT t.stats_final
         AND NOT EXISTS (SELECT 1 FROM public.fast_break_atlas_requests q
                          WHERE q.kind = 'stats' AND q.ref = t.contest_id AND q.collected_at IS NULL)
       ORDER BY t.locks_at DESC, t.contest_id
       LIMIT 2
    LOOP
      v_id := net.http_post(url := c_base || 'GameEngineService/GetContestStats',
                            body := jsonb_build_object('contestId', v_c.contest_id),
                            headers := c_hdr, timeout_milliseconds := 15000);
      INSERT INTO public.fast_break_atlas_requests (request_id, kind, ref) VALUES (v_id, 'stats', v_c.contest_id);
      v_dispatched := v_dispatched + 1;
    END LOOP;

    v_ok := (v_collected = 0 OR v_http_ok > 0) AND v_bad = 0;
    v_extra := jsonb_build_object(
      'source', 'atlas_game_engine',
      'collected', v_collected, 'http_ok', v_http_ok, 'http_failed', v_http_fail, 'unreadable', v_bad,
      'still_pending', v_pending, 'dispatched', v_dispatched,
      'contests_listed', v_contests_seen, 'contest_details', v_details, 'contest_stats', v_stats,
      'nights_inserted', v_inserted, 'nights_atlas_rows', v_atlas_rows, 'nights_match', v_match,
      'nights_differ', v_differs, 'nights_unparsed', v_unparsed,
      'runs_created', v_runs_created, 'requirements_filled', v_req_filled);
    IF v_first_err IS NOT NULL THEN
      v_extra := v_extra || jsonb_build_object('error', v_first_err);
    END IF;
    IF v_differs > 0 THEN
      v_extra := v_extra || jsonb_build_object('differ_sample', v_differ_sample);
    END IF;
    PERFORM public.log_pipeline_run('fast-break-atlas', v_ok, v_extra);
    RETURN v_extra || jsonb_build_object('ok', v_ok);
  EXCEPTION WHEN query_canceled OR OTHERS THEN
    PERFORM public.log_pipeline_run('fast-break-atlas', false,
      jsonb_build_object('source', 'atlas_game_engine', 'error', left(SQLERRM, 300), 'sqlstate', SQLSTATE));
    RETURN jsonb_build_object('ok', false, 'error', SQLERRM);
  END;
END
$function$;

COMMENT ON FUNCTION public.fast_break_atlas_tick() IS
  'Fast Break contests from Atlas GameEngineService (public, no login) via pg_net: collects earlier answers, reconciles fast_break_nights (inserts only nights no other writer holds; never overwrites; counts match / differs / unparsed), then asks for the next few. Pipeline fast-break-atlas. 2026-12-16.';

CREATE OR REPLACE FUNCTION public.topshot_market_summary_check_tick()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
#variable_conflict use_column
DECLARE
  c_coll constant uuid := '95f28a17-224a-4025-96ad-adf8a4c63bfd';
  v_req    record;
  v_resp   record;
  v_body   jsonb;
  v_id     bigint;
  v_ws     timestamptz;
  v_we     timestamptz;
  v_thr    numeric;
  v_a_n    int;
  v_a_usd  numeric;
  v_m_n int; v_m_usd numeric; v_m_big int;
  v_pm_n int; v_pm_usd numeric; v_ps_n int; v_ps_usd numeric; v_p_big int;
  v_unmapped int;
  v_gap_n  numeric;
  v_gap_usd numeric;
  v_extra  jsonb;
BEGIN
  BEGIN
    -- Collect an answer at least 30 minutes old, so the sale indexers have reached the window's end.
    SELECT q.request_id, q.requested_at INTO v_req
      FROM public.topshot_market_summary_requests q
     WHERE q.collected_at IS NULL AND q.requested_at < now() - interval '30 minutes'
     ORDER BY q.requested_at DESC LIMIT 1;
    IF FOUND THEN
      SELECT r.status_code, r.content, r.error_msg INTO v_resp FROM net._http_response r WHERE r.id = v_req.request_id;
      IF NOT FOUND OR v_resp.status_code IS DISTINCT FROM 200 OR v_resp.content IS NULL
         OR left(ltrim(v_resp.content), 1) <> '{' THEN
        UPDATE public.topshot_market_summary_requests
           SET collected_at = now(), status_code = v_resp.status_code,
               error = left(coalesce(v_resp.error_msg, v_resp.content, 'no response row'), 200)
         WHERE collected_at IS NULL AND requested_at <= v_req.requested_at;
        PERFORM public.log_pipeline_run('topshot-market-summary-check', false, jsonb_build_object(
          'request_id', v_req.request_id,
          'error', format('HTTP %s %s', coalesce(v_resp.status_code::text, 'none'),
                          left(coalesce(v_resp.error_msg, v_resp.content, 'no response row'), 200))));
        RETURN jsonb_build_object('ok', false, 'error', 'summary not readable');
      END IF;
      v_body := v_resp.content::jsonb;
      v_ws := (v_body->>'windowStart')::timestamptz;
      v_we := (v_body->>'windowEnd')::timestamptz;
      v_a_n := (v_body->>'purchases')::int;
      v_a_usd := (v_body->>'salesVolumeCents')::numeric / 100;
      v_thr := (v_body->>'bigPurchaseThresholdCents')::numeric / 100;
      IF v_ws IS NULL OR v_we IS NULL OR v_a_n IS NULL OR v_a_usd IS NULL OR v_we <= v_ws THEN
        RAISE EXCEPTION 'summary payload lacks a window or totals (keys: %)',
          (SELECT string_agg(k, ',') FROM jsonb_object_keys(v_body) k);
      END IF;

      SELECT count(*), coalesce(sum(s.price_usd), 0), count(*) FILTER (WHERE s.price_usd >= v_thr)
        INTO v_m_n, v_m_usd, v_m_big
        FROM public.sales s
       WHERE s.collection_id = c_coll AND s.sold_at >= v_ws AND s.sold_at < v_we;
      SELECT count(*) FILTER (WHERE p.custom_id = 'DAPPER_MARKETPLACE'),
             coalesce(sum(p.sale_price) FILTER (WHERE p.custom_id = 'DAPPER_MARKETPLACE'), 0),
             count(*) FILTER (WHERE p.custom_id = 'nba'),
             coalesce(sum(p.sale_price) FILTER (WHERE p.custom_id = 'nba'), 0),
             count(*) FILTER (WHERE p.custom_id IN ('DAPPER_MARKETPLACE', 'nba') AND p.sale_price >= v_thr)
        INTO v_pm_n, v_pm_usd, v_ps_n, v_ps_usd, v_p_big
        FROM public.pack_purchases p
       WHERE p.collection_id = c_coll AND p.event_kind = 'secondary_sale'
         AND p.sealed_at >= v_ws AND p.sealed_at < v_we;
      SELECT count(*) INTO v_unmapped
        FROM public.unmapped_sales u
       WHERE u.collection_id = c_coll AND u.resolved_at IS NULL AND u.sold_at >= v_ws AND u.sold_at < v_we;

      v_gap_n := CASE WHEN v_a_n > 0 THEN round(100.0 * ((v_m_n + v_pm_n + v_ps_n) - v_a_n) / v_a_n, 2) END;
      v_gap_usd := CASE WHEN v_a_usd > 0 THEN round(100.0 * ((v_m_usd + v_pm_usd + v_ps_usd) - v_a_usd) / v_a_usd, 2) END;

      INSERT INTO public.topshot_market_summary_checks
        (window_end, window_start, request_id, atlas_purchases, atlas_volume_usd, atlas_buyers, atlas_sellers,
         atlas_big_purchases, big_threshold_usd, rpc_moment_sales, rpc_moment_usd, rpc_pack_market_sales,
         rpc_pack_market_usd, rpc_pack_shop_sales, rpc_pack_shop_usd, rpc_big_purchases, rpc_unmapped_sales,
         purchases_gap_pct, volume_gap_pct)
      VALUES (v_we, v_ws, v_req.request_id, v_a_n, v_a_usd, nullif(v_body->>'buyers', '')::int,
              nullif(v_body->>'sellers', '')::int, nullif(v_body->>'bigPurchases', '')::int, v_thr,
              v_m_n, v_m_usd, v_pm_n, v_pm_usd, v_ps_n, v_ps_usd,
              CASE WHEN v_thr IS NOT NULL THEN v_m_big + v_p_big END, v_unmapped, v_gap_n, v_gap_usd)
      ON CONFLICT (window_end) DO NOTHING;
      UPDATE public.topshot_market_summary_requests
         SET collected_at = now(), status_code = 200
       WHERE collected_at IS NULL AND requested_at <= v_req.requested_at;

      v_extra := jsonb_build_object(
        'request_id', v_req.request_id, 'window_end', v_we,
        'atlas_purchases', v_a_n, 'atlas_volume_usd', v_a_usd,
        'rpc_purchases', v_m_n + v_pm_n + v_ps_n, 'rpc_volume_usd', v_m_usd + v_pm_usd + v_ps_usd,
        'purchases_gap_pct', v_gap_n, 'volume_gap_pct', v_gap_usd, 'rpc_unmapped_sales', v_unmapped,
        'within_band', (abs(coalesce(v_gap_n, 100)) <= 2 AND abs(coalesce(v_gap_usd, 100)) <= 3),
        'record_only', true);
      PERFORM public.log_pipeline_run('topshot-market-summary-check', true, v_extra);
      RETURN v_extra || jsonb_build_object('ok', true);
    END IF;

    -- Ask once a day.
    IF NOT EXISTS (SELECT 1 FROM public.topshot_market_summary_requests q
                    WHERE q.requested_at > now() - interval '20 hours') THEN
      v_id := net.http_post(
        url := 'https://nbatopshot.com/api/atlas/public/atlas.v1.MarketplaceService/GetMarketplaceSummary',
        body := '{"product":"nba"}'::jsonb,
        headers := jsonb_build_object('content-type', 'application/json', 'connect-protocol-version', '1',
                                      'user-agent', 'RipPacksCity/1.0 (+https://www.rippackscity.com)'),
        timeout_milliseconds := 15000);
      INSERT INTO public.topshot_market_summary_requests (request_id) VALUES (v_id);
      RETURN jsonb_build_object('ok', NULL, 'dispatched', v_id);
    END IF;
    RETURN jsonb_build_object('ok', NULL, 'idle', true);
  EXCEPTION WHEN query_canceled OR OTHERS THEN
    PERFORM public.log_pipeline_run('topshot-market-summary-check', false,
      jsonb_build_object('error', left(SQLERRM, 300), 'sqlstate', SQLSTATE));
    RETURN jsonb_build_object('ok', false, 'error', SQLERRM);
  END;
END
$function$;

COMMENT ON FUNCTION public.topshot_market_summary_check_tick() IS
  'Daily record-only comparison of Top Shot''s trailing-24 h marketplace summary (Atlas GetMarketplaceSummary) with RPC''s sales + pack_purchases over the same window; asks, then collects at least 30 minutes later. Pipeline topshot-market-summary-check. 2026-12-16.';

REVOKE ALL ON FUNCTION public.fast_break_atlas_targets(jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fast_break_atlas_objective_text(jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fast_break_atlas_requirement_text(jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fast_break_atlas_requirement_count(jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fast_break_atlas_tick() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.topshot_market_summary_check_tick() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fast_break_atlas_targets(jsonb) TO service_role;
GRANT EXECUTE ON FUNCTION public.fast_break_atlas_objective_text(jsonb) TO service_role;
GRANT EXECUTE ON FUNCTION public.fast_break_atlas_requirement_text(jsonb) TO service_role;
GRANT EXECUTE ON FUNCTION public.fast_break_atlas_requirement_count(jsonb) TO service_role;
GRANT EXECUTE ON FUNCTION public.fast_break_atlas_tick() TO service_role;
GRANT EXECUTE ON FUNCTION public.topshot_market_summary_check_tick() TO service_role;
