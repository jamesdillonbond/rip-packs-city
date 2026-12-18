-- audit_20261218_snapshot_atlas_routed_pinned_functions
-- anon-exec: unchanged (atlas_edition_verify_dispatch) — snapshot of the live definition; CREATE OR REPLACE keeps the ACL (has_function_privilege anon=false, verified 2026-12-18).
-- anon-exec: unchanged (autograph_sweep_tick) — snapshot of the live definition; CREATE OR REPLACE keeps the ACL (has_function_privilege anon=false, verified 2026-12-18).
-- anon-exec: unchanged (resolve_topshot_misattrib_via_atlas) — snapshot of the live definition; CREATE OR REPLACE keeps the ACL (has_function_privilege anon=false, verified 2026-12-18).
-- anon-exec: unchanged (topshot_pack_supply_tick) — snapshot of the live definition; CREATE OR REPLACE keeps the ACL (has_function_privilege anon=false, verified 2026-12-18).
-- anon-exec: unchanged (atlas_pack_market_request_page) — snapshot of the live definition; CREATE OR REPLACE keeps the ACL (has_function_privilege anon=false, verified 2026-12-18).
-- anon-exec: unchanged (atlas_supply_request_page) — snapshot of the live definition; CREATE OR REPLACE keeps the ACL (has_function_privilege anon=false, verified 2026-12-18).
--
-- 2026-12-18 RE-PIN SNAPSHOT — NOT APPLIED, AND NOTHING TO APPLY. Byte-identical capture of what production
-- runs after audit_20261218_atlas_host_and_headers_from_one_routing_table spliced the Atlas base (and, where a
-- function carried a header literal, its headers) to the routing helpers
-- (docs/reference/database.md, "Re-pinning a stale DB-invariant pin").
--
-- HOW EACH BODY WAS BUILT. The live body, with that migration's own replacements applied (prosrc md5 before -> after):
--   atlas_edition_verify_dispatch            f8372aa04c0d11d04b4589637fe20f83 -> 017857741ca0a543185ac5b3e5e000d5
--   autograph_sweep_tick                     f01220c13feebcc24683856238351f5d -> 49176c316d607f2e8c1455a2fc74516e
--   resolve_topshot_misattrib_via_atlas      444f7e337dd10dcc4c9009b185aa8bcb -> 67bca29aa75704f7f98014b4355f0b14
--   topshot_pack_supply_tick                 4873f9b0df9ec441ca77df3e3b5c50b8 -> 6ac8b92ff5e9e2094df74be613836a94
--   atlas_pack_market_request_page           0c52db8fe9c1c66d6f8eb9d06becde63 -> 513653aded441289548ef4aed75cceeb
--   atlas_supply_request_page                9691bb38c60c82891ac35e0c32b312e3 -> e89e785a0876b2507a96940bc77c4911
-- Each result equals md5(prosrc) on production (asserted by the splice itself, and read back after the apply).
-- Headers are pg_get_functiondef's.
--
-- REVERT: delete this file and point the six PINS entries back at their previous migrations.

CREATE OR REPLACE FUNCTION public.atlas_edition_verify_dispatch(p_max integer DEFAULT 2)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE r record; v_req bigint; v_n int := 0;
BEGIN
  FOR r IN
    WITH inflight AS MATERIALIZED (
      -- the probes dispatched in the last 10 min and not yet drained: 10–16 rows, read once
      SELECT q.error
        FROM public.topshot_atlas_market_requests q
       WHERE q.drained_at IS NULL AND q.dispatched_at > now() - interval '10 minutes'
    ), cand AS (
      -- editions with an edition_offers row (the readers' surface) …
      SELECT m.atlas_edition_id, eo.updated_at AS stale_at
        FROM public.edition_offers eo
        JOIN public.topshot_atlas_edition_map m ON m.external_id = eo.external_id
       WHERE eo.collection_id = '95f28a17-224a-4025-96ad-adf8a4c63bfd'
      UNION ALL
      -- … and editions carrying an open offer or listing in our events
      SELECT ev.atlas_edition_id, min(ev.last_seen_at)
        FROM public.topshot_atlas_market_events ev
       WHERE ev.product = 'nba' AND NOT ev.completed AND ev.atlas_edition_id IS NOT NULL
       GROUP BY ev.atlas_edition_id
    )
    SELECT c.atlas_edition_id, min(c.stale_at) AS stale_at
      FROM cand c
      LEFT JOIN public.topshot_atlas_edition_verified v ON v.atlas_edition_id = c.atlas_edition_id
      LEFT JOIN inflight i ON i.error = '__edition__' || c.atlas_edition_id
     WHERE c.atlas_edition_id IS NOT NULL
       AND (v.verified_at IS NULL OR v.verified_at < now() - interval '24 hours')
       -- 2026-10-10 (#85): an edition whose last snapshot was INCOMPLETE (Atlas totalCount
       -- capped at 201 = more than one 200-row page) can never conclude -- its history only
       -- grows -- and its newest events already reach us through the firehose. It waits 30 days
       -- instead of 24 h, so the calls go to editions that CAN close their stale listings.
       -- ⚠ The wait must EXCEED the rotation's cycle (~11 days at ~1,236 calls/day over 14,052
       -- editions) or it changes nothing: 7 days was tried first and is a no-op in steady state.
       AND NOT (v.complete IS FALSE AND v.verified_at > now() - interval '30 days')
       AND i.error IS NULL
     GROUP BY c.atlas_edition_id, v.verified_at
     ORDER BY COALESCE(v.verified_at, '-infinity'::timestamptz) ASC, min(c.stale_at) ASC NULLS FIRST
     LIMIT GREATEST(p_max, 0)
  LOOP
    v_req := net.http_post(
      url := public.atlas_public_base('nba', 'atlas_edition_verify_dispatch') || 'MarketplaceService/SearchMarketplaceTransactions',
      body := jsonb_build_object('product', 'nba', 'editionId', r.atlas_edition_id, 'limit', 200),
      headers := public.atlas_market_headers('nba'),
      timeout_milliseconds := 20000);
    INSERT INTO public.topshot_atlas_market_requests (request_id, product, offset_at, error)
    VALUES (v_req, 'nba', -4, '__edition__' || r.atlas_edition_id);
    v_n := v_n + 1;
  END LOOP;
  RETURN jsonb_build_object('dispatched', v_n);
END $function$;

CREATE OR REPLACE FUNCTION public.autograph_sweep_tick(p_pages_per_product integer DEFAULT 2)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_started  timestamptz := clock_timestamp();
  r          record;
  s          record;
  v_body     jsonb;
  v_seen     integer;
  v_changed  integer;
  v_checked  integer;
  v_drained  integer := 0;
  v_pages_ok integer := 0;
  v_pages_bad integer := 0;
  v_changed_total integer := 0;
  v_checked_total integer := 0;
  v_dispatched integer := 0;
  v_errors   text[] := '{}';
  v_offset   integer;
BEGIN
  -- 1. Drain: every dispatched request whose response has arrived (or that has waited 10 min).
  FOR r IN
    SELECT q.request_id, q.product, q.page_offset, q.cycle_started_at, h.status_code, h.content, h.error_msg,
           (h.id IS NULL) AS missing
      FROM public.autograph_sweep_requests q
      LEFT JOIN net._http_response h ON h.id = q.request_id
     WHERE q.drained_at IS NULL
       AND (h.id IS NOT NULL OR q.dispatched_at < clock_timestamp() - interval '10 minutes')
     ORDER BY q.request_id
     LIMIT 20
  LOOP
    v_drained := v_drained + 1;
    IF r.missing OR r.status_code IS DISTINCT FROM 200 OR left(coalesce(r.content, ''), 1) <> '{' THEN
      v_pages_bad := v_pages_bad + 1;
      UPDATE public.autograph_sweep_requests
         SET drained_at = clock_timestamp(), status_code = r.status_code,
             error = CASE WHEN r.missing THEN 'no_response' ELSE coalesce(left(r.error_msg, 200), 'http_' || coalesce(r.status_code::text, 'null')) END
       WHERE request_id = r.request_id;
      CONTINUE;
    END IF;

    BEGIN
      v_body := r.content::jsonb;

      -- One statement: parse the page, resolve each Atlas id to an RPC edition, write the flag on
      -- change, re-stamp every check row. (Data-modifying CTEs all run, whether or not they are read.)
      WITH page AS (
        SELECT x->>'id' AS atlas_id, nullif(x->>'autographedAt', '')::timestamptz AS autographed_at
          FROM jsonb_array_elements(coalesce(v_body->'editions', '[]'::jsonb)) x
         WHERE x->>'id' IS NOT NULL
      ), tgt AS (
        SELECT m.rpc_edition_id AS edition_id, p.autographed_at
          FROM page p JOIN public.topshot_atlas_edition_map m ON m.atlas_edition_id = p.atlas_id
         WHERE r.product = 'nba'
        UNION ALL
        SELECT e.id, p.autographed_at
          FROM page p JOIN public.editions e
            ON e.collection_id = 'dee28451-5d62-409e-a1ad-a83f763ac070' AND e.external_id = p.atlas_id
         WHERE r.product = 'nfl'
      ), upd AS (
        UPDATE public.editions e SET autographed_at = t.autographed_at
          FROM tgt t
         WHERE e.id = t.edition_id AND e.autographed_at IS DISTINCT FROM t.autographed_at
        RETURNING 1
      ), chk AS (
        INSERT INTO public.edition_autograph_checks (edition_id, autographed_at, checked_at)
        SELECT edition_id, autographed_at, clock_timestamp() FROM tgt
        ON CONFLICT (edition_id) DO UPDATE SET autographed_at = EXCLUDED.autographed_at, checked_at = EXCLUDED.checked_at
        RETURNING 1
      )
      SELECT (SELECT count(*) FROM page), (SELECT count(*) FROM upd), (SELECT count(*) FROM chk)
        INTO v_seen, v_changed, v_checked;

      IF (v_body->'pagination'->>'totalCount') ~ '^[0-9]+$' THEN
        UPDATE public.autograph_sweep_state SET total_count = (v_body->'pagination'->>'totalCount')::int
         WHERE product = r.product;
      END IF;

      UPDATE public.autograph_sweep_requests
         SET drained_at = clock_timestamp(), status_code = 200, rows_seen = v_seen, rows_written = v_changed + v_checked, error = NULL
       WHERE request_id = r.request_id;
      v_pages_ok := v_pages_ok + 1;
      v_changed_total := v_changed_total + v_changed;
      v_checked_total := v_checked_total + v_checked;
    -- when-others-timeout-blind: intentional — this handler records one page and the loop CONTINUES, so a
    -- caught 57014 would run on with the timer disarmed; a kill must end the run (the tick's next run retries).
    EXCEPTION WHEN OTHERS THEN
      v_pages_bad := v_pages_bad + 1;
      v_errors := v_errors || left(SQLERRM, 200);
      UPDATE public.autograph_sweep_requests
         SET drained_at = clock_timestamp(), status_code = r.status_code, error = 'parse_or_write: ' || left(SQLERRM, 200)
       WHERE request_id = r.request_id;
    END;
  END LOOP;

  -- 2. Close or open cycles, then dispatch the next pending pages per product.
  FOR s IN SELECT * FROM public.autograph_sweep_state ORDER BY product LOOP
    IF s.cycle_finished_at IS NOT NULL AND s.cycle_finished_at >= s.cycle_started_at THEN
      IF s.cycle_finished_at > clock_timestamp() - interval '20 hours' THEN
        CONTINUE;  -- finished recently: idle until the next daily cycle
      END IF;
      UPDATE public.autograph_sweep_state SET cycle_started_at = clock_timestamp(), cycle_finished_at = NULL
       WHERE product = s.product
      RETURNING * INTO s;
    END IF;

    v_offset := NULL;
    FOR r IN
      SELECT o AS page_offset
        FROM generate_series(0, greatest(coalesce(s.total_count, 1) - 1, 0), 100) o
       WHERE NOT EXISTS (SELECT 1 FROM public.autograph_sweep_requests q
                          WHERE q.product = s.product AND q.cycle_started_at = s.cycle_started_at
                            AND q.page_offset = o
                            AND (q.status_code = 200 AND q.error IS NULL OR q.drained_at IS NULL))
       ORDER BY o
       LIMIT greatest(p_pages_per_product, 0)
    LOOP
      INSERT INTO public.autograph_sweep_requests (request_id, product, page_offset, cycle_started_at)
      VALUES (net.http_post(
                url := public.atlas_public_base(s.product, 'autograph_sweep_tick') || 'EditionService/SearchEditions',
                body := jsonb_build_object('product', s.product, 'limit', '100', 'offset', r.page_offset::text),
                headers := public.atlas_market_headers(s.product),
                timeout_milliseconds := 30000),
              s.product, r.page_offset, s.cycle_started_at);
      v_dispatched := v_dispatched + 1;
      v_offset := r.page_offset;
    END LOOP;

    -- Nothing left to dispatch and nothing in flight: the cycle is complete.
    IF v_offset IS NULL AND s.total_count IS NOT NULL AND NOT EXISTS (
         SELECT 1 FROM public.autograph_sweep_requests q
          WHERE q.product = s.product AND q.cycle_started_at = s.cycle_started_at AND q.drained_at IS NULL) THEN
      UPDATE public.autograph_sweep_state SET cycle_finished_at = clock_timestamp() WHERE product = s.product;
    END IF;
  END LOOP;

  -- No retention purge: ~250 request rows a day (~90k a year) is cheaper to keep than to prune.

  RETURN jsonb_build_object(
    'drained', v_drained, 'pages_ok', v_pages_ok, 'pages_failed', v_pages_bad,
    'editions_changed', v_changed_total, 'checks_written', v_checked_total,
    'dispatched', v_dispatched, 'errors', to_jsonb(v_errors),
    'duration_ms', (extract(epoch FROM clock_timestamp() - v_started) * 1000)::int);
END;
$function$;

CREATE OR REPLACE FUNCTION public.resolve_topshot_misattrib_via_atlas(p_max integer DEFAULT 2)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
 SET statement_timeout TO '60s'
AS $function$
DECLARE
  v_started timestamptz := clock_timestamp();
  v_open    int := 0;
  v_mapped  int := 0;
  v_held    int := 0;
  v_queued  int := 0;
  v_n       int := 0;
  v_req     bigint;
  r         record;
  v_err     text;
BEGIN
  BEGIN
    -- 1. COLLECT. An open target (a misattribution candidate with no on-chain map row) whose
    --    Atlas events agree on ONE (set, play), ONE serial and ONE parallel label is mapped from
    --    them. Atlas is Dapper's own index, independent of the sales being corrected.
    --    ⛔ The map has no subedition: remap_topshot_from_onchain_map picks the parallel edition
    --    from topshot_moment_subeditions. So a Standard moment is written unless that table says
    --    it is a parallel, and a parallel moment is written ONLY when that table already knows its
    --    subedition -- otherwise it would fold onto its base edition (#171's class). Held ones stay open.
    WITH open_t AS MATERIALIZED (
      SELECT c.nft_id FROM public.mv_topshot_misattrib_candidates c
       WHERE NOT EXISTS (SELECT 1 FROM public.topshot_misattrib_onchain_map m WHERE m.nft_id = c.nft_id)
    ), ev AS (
      SELECT e.nft_id, min(e.set_id_onchain) AS s, min(e.play_id_onchain) AS p, min(e.serial_number) AS ser,
             bool_and(e.parallel = 'Standard') AS std
        FROM public.topshot_atlas_market_events e
        JOIN open_t o ON o.nft_id = e.nft_id
       WHERE e.product = 'nba'
       GROUP BY e.nft_id
      HAVING count(DISTINCT (e.set_id_onchain, e.play_id_onchain)) = 1
         AND count(DISTINCT e.serial_number) = 1
         AND count(DISTINCT e.parallel) = 1
         AND bool_and(e.set_id_onchain IS NOT NULL AND e.play_id_onchain IS NOT NULL
                      AND e.serial_number IS NOT NULL AND e.parallel IS NOT NULL)
    ), ok AS (
      SELECT ev.* FROM ev
        LEFT JOIN public.topshot_moment_subeditions sb ON sb.nft_id = ev.nft_id
       WHERE (ev.std AND COALESCE(sb.subedition_id, 0) = 0)
          OR (NOT ev.std AND COALESCE(sb.subedition_id, 0) > 0)
    ), ins AS (
      INSERT INTO public.topshot_misattrib_onchain_map (nft_id, set_id_onchain, play_id_onchain, serial_number, resolved_at, source)
      SELECT ok.nft_id, ok.s, ok.p, ok.ser, now(), 'atlas_nft_events' FROM ok
      ON CONFLICT (nft_id) DO NOTHING
      RETURNING 1
    ), queued AS (
      -- a held PARALLEL the subedition table has never seen is queued there (subedition NULL =
      -- pending; base = the set:play Atlas names) for the chain lane (backfill-topshot-subeditions,
      -- TopShot.getMomentsSubedition) to resolve; the next tick then maps it. (2026-10-10, #171)
      INSERT INTO public.topshot_moment_subeditions (nft_id, base_external_id, subedition_id)
      SELECT ev.nft_id, ev.s::text || ':' || ev.p::text, NULL FROM ev
       WHERE NOT ev.std
         AND NOT EXISTS (SELECT 1 FROM public.topshot_moment_subeditions sb WHERE sb.nft_id = ev.nft_id)
      ON CONFLICT (nft_id) DO NOTHING
      RETURNING 1
    )
    SELECT (SELECT count(*) FROM open_t), (SELECT count(*) FROM ins), (SELECT count(*) FROM ev) - (SELECT count(*) FROM ok),
           (SELECT count(*) FROM queued)
      INTO v_open, v_mapped, v_held, v_queued;

    -- 2. DISPATCH. Up to p_max open targets that have NO Atlas events and no attempt in 30 days
    --    get one {nftId} read; atlas_market_drain ingests the answer into the events table and the
    --    next tick collects it. A moment never traded on Dapper's marketplace returns nothing and
    --    waits 30 days. The attempt is recorded here, not read back from the request table
    --    (pruned after 24 h), so a never-listed moment cannot be re-probed daily and starve the rest.
    FOR r IN
      SELECT c.nft_id
        FROM public.mv_topshot_misattrib_candidates c
       WHERE c.nft_id ~ '^[0-9]{1,15}$'
         AND NOT EXISTS (SELECT 1 FROM public.topshot_misattrib_onchain_map m WHERE m.nft_id = c.nft_id)
         AND NOT EXISTS (SELECT 1 FROM public.topshot_atlas_market_events e WHERE e.nft_id = c.nft_id AND e.product = 'nba')
         AND NOT EXISTS (SELECT 1 FROM public.topshot_misattrib_atlas_attempts a
                          WHERE a.nft_id = c.nft_id AND a.attempted_at > now() - interval '30 days')
       ORDER BY c.nft_id
       LIMIT GREATEST(p_max, 0)
    LOOP
      v_req := net.http_post(
        url := public.atlas_public_base('nba', 'resolve_topshot_misattrib_via_atlas') || 'MarketplaceService/SearchMarketplaceTransactions',
        body := jsonb_build_object('product', 'nba', 'nftId', r.nft_id, 'limit', 50),
        headers := public.atlas_market_headers('nba'),
        timeout_milliseconds := 20000);
      INSERT INTO public.topshot_atlas_market_requests (request_id, product, offset_at, error)
      VALUES (v_req, 'nba', -3, '__misattrib__' || r.nft_id);
      INSERT INTO public.topshot_misattrib_atlas_attempts (nft_id, attempted_at, attempts)
      VALUES (r.nft_id, now(), 1)
      ON CONFLICT (nft_id) DO UPDATE SET attempted_at = EXCLUDED.attempted_at,
                                         attempts = topshot_misattrib_atlas_attempts.attempts + 1;
      v_n := v_n + 1;
    END LOOP;
  EXCEPTION WHEN query_canceled OR OTHERS THEN
    v_err := left(SQLERRM, 300);
    v_mapped := 0; v_n := 0; v_queued := 0;
  END;

  PERFORM public.log_pipeline_run(
    'topshot-misattrib-atlas-resolver', v_started, v_open, v_mapped, v_held,
    v_err IS NULL, v_err, 'nba_top_shot', NULL, NULL,
    jsonb_build_object('open', v_open, 'mapped', v_mapped, 'held_parallel_or_contradicted', v_held,
                       'queued_for_subedition', v_queued, 'dispatched', v_n, 'via', 'pg_cron',
                       'duration_ms', (extract(epoch FROM clock_timestamp() - v_started) * 1000)::int));
  RETURN jsonb_build_object('ok', v_err IS NULL, 'open', v_open, 'mapped', v_mapped, 'held', v_held,
                            'queued', v_queued, 'dispatched', v_n, 'error', v_err);
END
$function$;

CREATE OR REPLACE FUNCTION public.topshot_pack_supply_tick(p_budget integer DEFAULT 2)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_started   timestamptz := clock_timestamp();
  v_url       constant text := public.atlas_public_base('nba', 'topshot_pack_supply_tick') || 'DistributionService/';
  v_headers   constant jsonb := public.atlas_market_headers('nba')::jsonb;
  r           record;
  d           record;
  v_body      jsonb;
  v_n         integer;
  v_drained   integer := 0;
  v_failed    integer := 0;
  v_challenged integer := 0;
  v_gone      integer := 0;
  v_rows      integer := 0;
  v_sent      integer := 0;
  v_inflight  integer;
  v_req       bigint;
  v_state     public.topshot_atlas_pack_state%ROWTYPE;
  v_market403 integer;
  v_market    integer;
  v_held      boolean := false;
  v_errors    jsonb := '[]'::jsonb;
  v_same      boolean;
BEGIN
  DELETE FROM public.topshot_atlas_pack_requests WHERE drained_at < now() - interval '7 days';

  -- ── drain ────────────────────────────────────────────────────────────────
  FOR r IN
    SELECT q.request_id, q.kind, q.dist_id, q.offset_at, q.pass,
           h.status_code, h.error_msg, h.content, (h.id IS NOT NULL) AS has_resp
      FROM public.topshot_atlas_pack_requests q
      LEFT JOIN net._http_response h ON h.id = q.request_id
     WHERE q.drained_at IS NULL
       AND (h.id IS NOT NULL OR q.dispatched_at < now() - interval '15 minutes')
     ORDER BY q.request_id
     LIMIT 40
  LOOP
    v_drained := v_drained + 1;
    v_body := CASE WHEN r.has_resp AND r.status_code = 200 AND r.content IS NOT NULL
                        AND pg_input_is_valid(r.content, 'jsonb') THEN r.content::jsonb END;
    IF v_body IS NULL
       OR (r.kind = 'list'     AND jsonb_typeof(v_body -> 'distributions') IS DISTINCT FROM 'array')
       OR (r.kind = 'summary'  AND jsonb_typeof(v_body -> 'remainingByTier') IS DISTINCT FROM 'object')
       OR (r.kind = 'editions' AND jsonb_typeof(v_body -> 'editions') IS DISTINCT FROM 'array') THEN
      -- 2026-10-31: a Cloudflare challenge (403), a throttle (408/429), a 5xx or no response is
      -- RE-ASKED by the branches below (list rewinds, summary due again in 30 min, edition pass
      -- re-read), so it is CHALLENGED, not a failed run: 341 of 2,556 summaries 403'd in 24 h
      -- and the lane read 21-29 % failed while every page was re-asked. A 200 with a bad body
      -- or any other 4xx still fails the run. A lane that is challenged on EVERY request is
      -- check_edge_fn_http_failures' pack-supply row (high after 2 h with no 200).
      -- 2026-11-21: a summary 404 "not_found" for a drop Atlas no longer lists (disabled, or
      -- absent from every daily list walk for 48 h) is GONE, not failed: dist 8881 "The Arike
      -- Moonshot" (disabled, endTime 2000, last listed 10-04) 404'd 546 times, re-asked every
      -- 30 min, and failed ~36 runs a day. It is parked 30 days. A LISTED, enabled drop that
      -- 404s still fails the run -- that would be a real change on Atlas's side.
      IF r.kind = 'summary' AND r.has_resp AND r.status_code = 404
         AND coalesce(r.content, '') LIKE '%not_found%'
         AND EXISTS (SELECT 1 FROM public.topshot_atlas_dists g
                      WHERE g.dist_id = r.dist_id
                        AND (g.is_enabled IS NOT TRUE OR g.listed_at IS NULL OR g.listed_at < now() - interval '48 hours')) THEN
        v_gone := v_gone + 1;
      ELSIF NOT r.has_resp OR r.status_code IS NULL OR r.status_code IN (403, 408, 429) OR r.status_code >= 500 THEN
        v_challenged := v_challenged + 1;
      ELSE
        v_failed := v_failed + 1;
      END IF;
      UPDATE public.topshot_atlas_pack_requests
         SET drained_at = clock_timestamp(), status_code = r.status_code,
             error = CASE WHEN NOT r.has_resp THEN 'no-response'
                          ELSE coalesce(r.status_code::text, 'no-status') || ': ' || left(coalesce(r.error_msg, r.content, ''), 200) END
       WHERE request_id = r.request_id;
      v_errors := v_errors || jsonb_build_object('kind', r.kind, 'dist', r.dist_id, 'offset', r.offset_at, 'status', r.status_code);
      IF r.kind = 'list' THEN
        -- Re-ask the same page next tick: rewind the cursor to it if it ran past.
        UPDATE public.topshot_atlas_pack_state SET list_next_offset = least(list_next_offset, r.offset_at) WHERE id = 1;
      ELSIF r.kind = 'summary' THEN
        UPDATE public.topshot_atlas_dists
           SET next_due_at = now() + CASE WHEN r.status_code = 404 AND coalesce(r.content, '') LIKE '%not_found%'
                                               AND (is_enabled IS NOT TRUE OR listed_at IS NULL OR listed_at < now() - interval '48 hours')
                                          THEN interval '30 days' ELSE interval '30 minutes' END,
               attempts = attempts + 1,
               last_error = left(coalesce(r.status_code::text, 'no-response'), 40)
         WHERE dist_id = r.dist_id;
      ELSE
        -- A missing edition page makes this pass unreconcilable: drop it and re-read
        -- the summary (a new pass) in 30 minutes.
        UPDATE public.topshot_atlas_dists
           SET editions_done_at = NULL, editions_next_offset = NULL,
               next_due_at = now() + interval '30 minutes', attempts = attempts + 1,
               last_error = 'editions ' || left(coalesce(r.status_code::text, 'no-response'), 30)
         WHERE dist_id = r.dist_id AND editions_pass = r.pass;
      END IF;
      CONTINUE;
    END IF;

    IF r.kind = 'list' THEN
      INSERT INTO public.topshot_atlas_dists AS t
        (dist_id, title, end_time, is_enabled, for_sale_supply, available_supply, total_supply, listed_at)
      SELECT x->>'id', x->>'title', nullif(x->>'endTime', '')::timestamptz, (x->>'isEnabled')::boolean,
             nullif(x->>'forSaleSupply', '')::bigint, nullif(x->>'availableSupply', '')::bigint,
             nullif(x->>'totalSupply', '')::bigint, clock_timestamp()
        FROM jsonb_array_elements(v_body -> 'distributions') x
       WHERE x->>'id' ~ '^[0-9]+$'
      ON CONFLICT (dist_id) DO UPDATE
        SET title = EXCLUDED.title, end_time = EXCLUDED.end_time, is_enabled = EXCLUDED.is_enabled,
            for_sale_supply = EXCLUDED.for_sale_supply, available_supply = EXCLUDED.available_supply,
            total_supply = EXCLUDED.total_supply, listed_at = EXCLUDED.listed_at;
      GET DIAGNOSTICS v_n = ROW_COUNT;
      v_rows := v_rows + v_n;
      UPDATE public.topshot_atlas_pack_state
         SET list_total = coalesce(nullif(v_body -> 'pagination' ->> 'totalCount', '')::integer, list_total),
             list_done_at = CASE WHEN coalesce((v_body -> 'pagination' ->> 'hasMore')::boolean,
                                               jsonb_array_length(v_body -> 'distributions') >= 100) = false
                                 THEN clock_timestamp() ELSE list_done_at END
       WHERE id = 1;

    ELSIF r.kind = 'summary' THEN
      SELECT sum(nullif(v.value, '')::bigint) INTO v_n
        FROM jsonb_each_text(v_body -> 'remainingByTier') v;
      -- Unchanged since a pass that reconciled exactly: carry that pass forward instead
      -- of re-reading every edition page (2026-10-10). Opens only lower a tier's count,
      -- so equal per-tier counts mean nothing in this drop was opened. Re-read in 40 h:
      -- re-reading 3,270 open drops every 20 h plus their pages needed ~2x what a
      -- 2-request tick can send, so the 48 h settle gate could never pass.
      SELECT t.remaining_by_tier = (v_body -> 'remainingByTier') AND t.editions_pass IS NOT NULL
             AND t.editions_done_at IS NOT NULL AND t.remaining_total = v_n AND t.edition_remaining_sum = v_n
        INTO v_same
        FROM public.topshot_atlas_dists t WHERE t.dist_id = r.dist_id;
      v_same := coalesce(v_same, false) AND coalesce(v_n, 0) > 0;
      UPDATE public.topshot_atlas_dists t
         SET summary_pass = r.request_id, summary_fetched_at = clock_timestamp(),
             unopened_count = nullif(v_body ->> 'unopenedCount', '')::bigint,
             owned_count = nullif(v_body ->> 'ownedCount', '')::bigint,
             unavailable_count = nullif(v_body ->> 'unavailableCount', '')::bigint,
             total_pack_count = nullif(v_body ->> 'totalPackCount', '')::bigint,
             remaining_by_tier = v_body -> 'remainingByTier',
             original_by_tier = v_body -> 'originalCountsByTier',
             remaining_total = v_n, attempts = 0, last_error = NULL,
             editions_pass = CASE WHEN v_same THEN t.editions_pass ELSE r.request_id END,
             editions_next_offset = CASE WHEN v_same THEN t.editions_next_offset WHEN v_n > 0 THEN 0 END,
             editions_total = CASE WHEN v_same THEN t.editions_total WHEN v_n > 0 THEN NULL ELSE 0 END,
             editions_done_at = CASE WHEN v_same THEN t.editions_done_at WHEN v_n > 0 THEN NULL ELSE clock_timestamp() END,
             edition_rows = CASE WHEN v_same THEN t.edition_rows WHEN v_n > 0 THEN NULL ELSE 0 END,
             edition_remaining_sum = CASE WHEN v_same THEN t.edition_remaining_sum WHEN v_n > 0 THEN NULL ELSE 0 END,
             -- Nothing left in a closed drop: re-check monthly. Unchanged: in 40 h.
             -- Anything else: daily. A NEW drop read before any pack is minted (totalPackCount 0,
             -- first seen within 14 days) is re-read in 2 h (2026-11-16: the WNBA Finals drop read
             -- 0 at 10:34 AM PT and was parked 30 days, so no pool or EV until 12-16).
             next_due_at = now() + CASE WHEN coalesce(nullif(v_body ->> 'totalPackCount', '')::bigint, 0) = 0
                                             AND EXISTS (SELECT 1 FROM public.pack_distributions pd
                                                          WHERE pd.collection_id = '95f28a17-224a-4025-96ad-adf8a4c63bfd'
                                                            AND pd.dist_id = t.dist_id
                                                            AND pd.first_seen_at > now() - interval '14 days')
                                        THEN interval '2 hours'
                                        WHEN v_n = 0 AND coalesce(t.available_supply, 0) = 0
                                             AND coalesce(t.for_sale_supply, 0) = 0
                                             AND (t.end_time IS NULL OR t.end_time < now())
                                        THEN interval '30 days'
                                        WHEN v_same THEN interval '40 hours'
                                        ELSE interval '20 hours' END
       WHERE t.dist_id = r.dist_id;
      v_rows := v_rows + 1;

    ELSE
      SELECT * INTO d FROM public.topshot_atlas_dists WHERE dist_id = r.dist_id;
      IF d.editions_pass IS DISTINCT FROM r.pass THEN
        -- A page from a superseded pass: recorded, not written.
        UPDATE public.topshot_atlas_pack_requests
           SET drained_at = clock_timestamp(), status_code = 200, error = '__superseded__'
         WHERE request_id = r.request_id;
        CONTINUE;
      END IF;
      INSERT INTO public.topshot_atlas_dist_editions AS t
        (dist_id, atlas_edition_id, pass, set_id, play_id, parallel, tier,
         original_count, remaining_count, hidden_at_fetch, fetched_at)
      SELECT r.dist_id, coalesce(x->>'editionId', x->'edition'->>'id'), r.pass,
             nullif(x->'edition'->>'setId', '')::integer, nullif(x->'edition'->>'editionTemplateId', '')::integer,
             coalesce(nullif(x->'edition'->>'parallel', ''), 'Standard'),
             upper(regexp_replace(coalesce(x->'edition'->>'tier', ''), '^MOMENT_TIER_', '')),
             (x->>'originalCount')::bigint, (x->>'remainingCount')::bigint,
             nullif(x->'edition'->>'numHiddenInPacks', '')::bigint, clock_timestamp()
        FROM jsonb_array_elements(v_body -> 'editions') x
       WHERE coalesce(x->>'editionId', x->'edition'->>'id') IS NOT NULL
         AND x->>'originalCount' IS NOT NULL AND x->>'remainingCount' IS NOT NULL
      ON CONFLICT (dist_id, atlas_edition_id) DO UPDATE
        SET pass = EXCLUDED.pass, set_id = EXCLUDED.set_id, play_id = EXCLUDED.play_id,
            parallel = EXCLUDED.parallel, tier = EXCLUDED.tier,
            original_count = EXCLUDED.original_count, remaining_count = EXCLUDED.remaining_count,
            hidden_at_fetch = EXCLUDED.hidden_at_fetch, fetched_at = EXCLUDED.fetched_at;
      GET DIAGNOSTICS v_n = ROW_COUNT;
      v_rows := v_rows + v_n;
      UPDATE public.topshot_atlas_dists
         SET editions_total = coalesce(editions_total, nullif(v_body ->> 'totalCount', '')::integer)
       WHERE dist_id = r.dist_id;
      -- The pass is finished once a short page — or the page reaching totalCount —
      -- lands and nothing else is in flight.
      IF (jsonb_array_length(v_body -> 'editions') < 100
          OR r.offset_at + 100 >= coalesce(d.editions_total, nullif(v_body ->> 'totalCount', '')::integer, 2147483547))
         AND NOT EXISTS (SELECT 1 FROM public.topshot_atlas_pack_requests q
                          WHERE q.kind = 'editions' AND q.dist_id = r.dist_id AND q.pass = r.pass
                            AND q.drained_at IS NULL AND q.request_id <> r.request_id) THEN
        UPDATE public.topshot_atlas_dists t
           SET editions_done_at = clock_timestamp(), editions_next_offset = NULL,
               edition_rows = s.n, edition_remaining_sum = s.rem
          FROM (SELECT count(*)::integer AS n, coalesce(sum(remaining_count), 0)::bigint AS rem
                  FROM public.topshot_atlas_dist_editions e
                 WHERE e.dist_id = r.dist_id AND e.pass = r.pass) s
         WHERE t.dist_id = r.dist_id;
        -- Unreconciled (opens landed between the summary and the pages): re-read in an hour.
        UPDATE public.topshot_atlas_dists
           SET next_due_at = least(next_due_at, now() + interval '1 hour')
         WHERE dist_id = r.dist_id AND edition_remaining_sum IS DISTINCT FROM remaining_total;
      END IF;
    END IF;
    UPDATE public.topshot_atlas_pack_requests
       SET drained_at = clock_timestamp(), status_code = 200
     WHERE request_id = r.request_id;
  END LOOP;

  -- ── dispatch ─────────────────────────────────────────────────────────────
  SELECT count(*) INTO v_inflight FROM public.topshot_atlas_pack_requests WHERE drained_at IS NULL;
  -- Back off while the market lane is being challenged: this lane is optional, the
  -- market lane is not. Every DRAINED market request counts (2026-10-10): a tagged row
  -- ('__edition__…', '__verify__…') is a market request that succeeded, since a failure
  -- overwrites the tag with 'atlas 403'. Leaving tagged rows out of the denominator
  -- held this lane on ~half of all minutes while the market's real 403 rate was 13 %.
  SELECT count(*), count(*) FILTER (WHERE error LIKE 'atlas 403%')
    INTO v_market, v_market403
    FROM public.topshot_atlas_market_requests
   WHERE dispatched_at > now() - interval '10 minutes' AND drained_at IS NOT NULL;
  v_held := v_market >= 4 AND v_market403 * 2 > v_market;

  IF NOT v_held THEN
    SELECT * INTO v_state FROM public.topshot_atlas_pack_state WHERE id = 1;
    -- A new list pass daily. It keeps list_done_at: that stamp is the LAST COMPLETED
    -- list, which the readers gate on, and a refresh in progress does not make it
    -- wrong (2026-10-14: nulling it read "pending" for the ~75 min of every walk).
    -- A walk is in progress while list_done_at < list_started_at.
    IF v_state.list_started_at IS NULL OR v_state.list_started_at < now() - interval '24 hours' THEN
      UPDATE public.topshot_atlas_pack_state
         SET list_started_at = now(), list_next_offset = 0
       WHERE id = 1
      RETURNING * INTO v_state;
    END IF;

    WHILE v_sent < p_budget AND v_inflight < 6 LOOP
      -- 1. the distribution list, one page at a time
      IF (v_state.list_done_at IS NULL OR v_state.list_done_at < v_state.list_started_at)
         AND v_state.list_next_offset < coalesce(v_state.list_total, 100000) + 100
         AND NOT EXISTS (SELECT 1 FROM public.topshot_atlas_pack_requests q WHERE q.kind = 'list' AND q.drained_at IS NULL) THEN
        v_req := net.http_post(url := v_url || 'SearchDistributions',
                   body := jsonb_build_object('product', 'nba', 'limit', '100', 'offset', v_state.list_next_offset::text),
                   headers := v_headers, timeout_milliseconds := 30000);
        INSERT INTO public.topshot_atlas_pack_requests (request_id, kind, offset_at) VALUES (v_req, 'list', v_state.list_next_offset);
        UPDATE public.topshot_atlas_pack_state SET list_next_offset = list_next_offset + 100 WHERE id = 1
        RETURNING * INTO v_state;
      ELSE
        -- 2. the next edition page of a pass already under way (keeps a distribution's
        --    summary and its pages minutes apart)
        SELECT t.dist_id, t.editions_pass, t.editions_next_offset INTO d
          FROM public.topshot_atlas_dists t
         WHERE t.editions_next_offset IS NOT NULL AND t.editions_done_at IS NULL
           AND (t.editions_total IS NULL AND t.editions_next_offset = 0
                OR t.editions_total IS NOT NULL AND t.editions_next_offset < t.editions_total)
           AND NOT (t.editions_total IS NULL AND EXISTS (
                 SELECT 1 FROM public.topshot_atlas_pack_requests q
                  WHERE q.kind = 'editions' AND q.dist_id = t.dist_id AND q.pass = t.editions_pass AND q.drained_at IS NULL))
         ORDER BY t.summary_fetched_at
         LIMIT 1;
        IF d.dist_id IS NOT NULL THEN
          v_req := net.http_post(url := v_url || 'GetDistributionEditions',
                     body := jsonb_build_object('product', 'nba', 'distributionId', d.dist_id, 'limit', '100',
                                                'offset', d.editions_next_offset::text, 'hideOpened', true),
                     headers := v_headers, timeout_milliseconds := 30000);
          INSERT INTO public.topshot_atlas_pack_requests (request_id, kind, dist_id, offset_at, pass)
          VALUES (v_req, 'editions', d.dist_id, d.editions_next_offset, d.editions_pass);
          UPDATE public.topshot_atlas_dists SET editions_next_offset = editions_next_offset + 100 WHERE dist_id = d.dist_id;
        ELSE
          -- 3. the most overdue summary (never-read first, newest drops first)
          SELECT t.dist_id INTO d
            FROM public.topshot_atlas_dists t
           WHERE (t.next_due_at IS NULL OR t.next_due_at <= now())
             AND NOT EXISTS (SELECT 1 FROM public.topshot_atlas_pack_requests q
                              WHERE q.dist_id = t.dist_id AND q.drained_at IS NULL)
           ORDER BY t.next_due_at NULLS FIRST, length(t.dist_id) DESC, t.dist_id DESC
           LIMIT 1;
          EXIT WHEN d.dist_id IS NULL;
          v_req := net.http_post(url := v_url || 'GetDistributionContentSummary',
                     body := jsonb_build_object('product', 'nba', 'distributionId', d.dist_id),
                     headers := v_headers, timeout_milliseconds := 30000);
          INSERT INTO public.topshot_atlas_pack_requests (request_id, kind, dist_id) VALUES (v_req, 'summary', d.dist_id);
          UPDATE public.topshot_atlas_dists SET next_due_at = now() + interval '20 minutes' WHERE dist_id = d.dist_id;
        END IF;
      END IF;
      v_sent := v_sent + 1;
      v_inflight := v_inflight + 1;
    END LOOP;
  END IF;

  IF v_drained > 0 THEN
    PERFORM public.log_pipeline_run(
      'topshot-pack-supply-atlas', v_started, v_drained, v_rows, v_failed,
      v_failed = 0,
      CASE WHEN v_failed > 0 THEN v_failed || ' request(s) failed' END,
      'nba_top_shot', NULL, NULL,
      jsonb_build_object('drained', v_drained, 'failed', v_failed, 'challenged', v_challenged, 'gone', v_gone, 'rows_written', v_rows,
                         'sent', v_sent, 'held_for_market_403', v_held, 'errors_sample', v_errors));
  END IF;
  RETURN jsonb_build_object('drained', v_drained, 'failed', v_failed, 'challenged', v_challenged, 'gone', v_gone, 'rows_written', v_rows,
                            'sent', v_sent, 'held_for_market_403', v_held);
END;
$function$;

CREATE OR REPLACE FUNCTION public.atlas_pack_market_request_page(p_product text, p_offset integer, p_attempt integer, p_pass timestamp with time zone)
 RETURNS bigint
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_req bigint;
  v_site text := CASE p_product WHEN 'nfl' THEN 'https://nflallday.com' ELSE 'https://nbatopshot.com' END;
BEGIN
  v_req := net.http_post(
    url     := public.atlas_public_base(p_product, 'atlas_pack_market_request_page') || 'DistributionService/SearchDistributions',
    body    := jsonb_build_object('product', p_product, 'limit', '100', 'offset', p_offset::text),
    headers := public.atlas_market_headers(p_product),
    timeout_milliseconds := 30000);
  INSERT INTO public.atlas_pack_market_requests (request_id, product, offset_at, attempt, pass_started_at)
  VALUES (v_req, p_product, p_offset, p_attempt, p_pass);
  RETURN v_req;
END;
$function$;

CREATE OR REPLACE FUNCTION public.atlas_supply_request_page(p_product text, p_offset integer, p_attempt integer)
 RETURNS bigint
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_req bigint;
BEGIN
  v_req := net.http_post(
    url     := public.atlas_public_base(p_product, 'atlas_supply_request_page') || 'EditionService/SearchEditions',
    body    := jsonb_build_object('product', p_product, 'limit', '100', 'offset', p_offset::text),
    headers := CASE WHEN p_product = 'nba' THEN public.atlas_market_headers('nba') ELSE '{"content-type":"application/json","connect-protocol-version":"1","origin":"https://nbatopshot.com","referer":"https://nbatopshot.com/","user-agent":"Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0 Safari/537.36"}'::jsonb END::jsonb,
    timeout_milliseconds := 30000);
  INSERT INTO public.atlas_supply_requests (request_id, product, offset_at, attempt)
  VALUES (v_req, p_product, p_offset, p_attempt);
  RETURN v_req;
END;
$function$;
