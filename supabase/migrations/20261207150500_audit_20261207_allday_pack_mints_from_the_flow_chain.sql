-- audit_20261207_allday_pack_mints_from_the_flow_chain
--
-- 2026-12-07 (PT, morning; Claude Code cloud, attended; Trevor: "Do it all").
--
-- WHY. pack_index_mints dates an All Day pack's primary buy by its mint
-- (allday_pack_primary_minted_at -> get_wallet_pack_history / _summary). Its only
-- writer, run_pack_index_mint_lane (pg_cron 630), read Dapper's Studio GraphQL,
-- which has answered HTTP 530 / Cloudflare 1033 since ~4:23 PM PT 2026-11-17
-- (#218); Dapper's sites moved to Atlas. Atlas's PackService carries no mint or
-- created time (raw GetPacksByOwner / ResolvePackDistribution responses read
-- 12-07). The lane was paused 12-04 and has written nothing since 11-17.
--
-- The chain carries the same fact. All Day's PackNFT (A.e4cf4bdc1751c65d,
-- deployed source read 12-07) emits Mint(id, commitHash, distId). Positive
-- control 12-07: a rest-mainnet events window for A.e4cf4bdc1751c65d.PackNFT.Mint
-- over heights 152887059-152887308 returned exactly the two mints Studio had
-- recorded (146235049146901 at 2026-05-27 22:06:44.8Z, 19791211950458 at
-- 22:07:39.203Z), with the same block times and txs.
--
-- run_pack_mint_probe_lane already probes All Day, but asks for
-- A.e4cf4bdc1751c65d.PackNFT.MINTED -- Top Shot's event name. 4,840 All Day probes
-- finished "done" with 0 mints, and pack_nft_mints holds 0 All Day rows.
--
-- WHAT.
--   1. run_pack_mint_probe_lane: All Day windows ask for PackNFT.Mint (Top Shot
--      unchanged), and every All Day mint a window reads is also upserted into
--      pack_index_mints (in_index = true, source = 'flow_chain'); a row Studio
--      already dated is never overwritten. New counter extra.index_mints_written.
--   2. pack_index_mints.source: NULL = a Studio-era row, 'flow_chain' = read here.
--   3. An All Day row in pack_mint_tail_state, cursor 2026-11-17 22:00Z (Studio's
--      last answered request was 22:27Z): the existing forward tail
--      (enqueue_pack_mint_tail_probes, loops every row of that table; unchanged)
--      walks every All Day mint from then on. Catch-up ~9.6k probes at the lane's
--      25 per tick on rest-mainnet ~= 32 h; the last 3 days held only tail probes
--      (priority 3), so nothing waits behind it.
--   4. run_pack_index_mint_lane retired: its cron job unscheduled, the function
--      dropped. Its tables stay (check_edge_fn_http_failures reads
--      pack_index_mint_requests; the 21,731 Studio rows stay the source of truth
--      they were).
-- Mints before the mainnet27 root (130,290,659 / 2025-10-22) cannot be read by any
-- live node; those (42 packs across 3 saved wallets on 12-07) wait for a one-off
-- Dune flow.cadence_events backfill (credits renew 12-14).
--
-- PIN: supabase/tests/run_pack_mint_probe_lane.sql (body verbatim; the claim that
-- pinned All Day's URL to PackNFT.Minted is INVERTED to PackNFT.Mint; new claim 12:
-- an All Day mint read from the chain dates the pack in pack_index_mints, never
-- over a row the index already dated; a Top Shot mint never reaches it).
-- anon-exec: unchanged (run_pack_mint_probe_lane) - CREATE OR REPLACE of an existing fn, same signature; ACL preserved.
-- anon-exec: n/a (run_pack_index_mint_lane) - dropped.
--
-- REVERT:
--   re-apply run_pack_mint_probe_lane from
--     20261108164041_audit_20261108_pack_mint_probe_lane_floor_at_mainnet27.sql;
--   DELETE FROM public.pack_mint_tail_state WHERE collection_id = 'dee28451-5d62-409e-a1ad-a83f763ac070';
--   DELETE FROM public.pack_mint_probes WHERE collection_id = 'dee28451-5d62-409e-a1ad-a83f763ac070' AND status = 'pending';
--   (chain rows may stay: DELETE FROM public.pack_index_mints WHERE source = 'flow_chain' removes them;
--    ALTER TABLE public.pack_index_mints DROP COLUMN source after that);
--   re-create run_pack_index_mint_lane from
--     20260929063500_audit_20260928_pack_index_mints_column_in_index_not_found.sql
--   and SELECT cron.schedule('rpc-pack-index-mints-lane', '7-57/10 * * * *', 'SELECT public.run_pack_index_mint_lane();');
--   (Studio is dead: a revert of step 4 only re-creates a lane that fails every run.)

DO $guard$
DECLARE
  want jsonb := '{"run_pack_mint_probe_lane":"9d95970b630a2f8a081bfb03413ca48e","run_pack_index_mint_lane":"5def7feb8fe6825705b34ef55143ed70"}';
  k text; got text;
BEGIN
  FOR k IN SELECT jsonb_object_keys(want) LOOP
    SELECT md5(prosrc) INTO got FROM pg_proc WHERE proname = k AND pronamespace = 'public'::regnamespace;
    IF got IS DISTINCT FROM want->>k THEN
      RAISE EXCEPTION '% drifted (md5 %, expected %); re-derive before replacing', k, got, want->>k;
    END IF;
  END LOOP;
END
$guard$;

CREATE OR REPLACE FUNCTION public.run_pack_mint_probe_lane()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
SET statement_timeout TO '110s'
AS $function$
DECLARE
  v_started   timestamptz := clock_timestamp();
  -- 2026-11-08: the mainnet27 root. Flow retired the mainnet24-26 access nodes
  -- (#181: no DNS record; 2026-11-08 from ~3 AM PT every window routed there
  -- failed "Couldn't resolve host name", ~37 of 40 per tick), so an instant
  -- before this height has no node that can read it. mainnet27 still serves
  -- events from access-001.mainnet27.nodes.onflow.org:8070; later heights
  -- read rest-mainnet. (Was the mainnet24 root, 65264619 / 2023-11-08.)
  v_floor     constant bigint := 130290659;
  -- the date pre-filter only: a little before the root (the estimator puts it
  -- between 12:00 and 24:00 UTC that day); the HEIGHT floor decides.
  v_floor_at  constant timestamptz := '2025-10-22 12:00:00+00';
  v_per_node  constant int := 25;
  -- 2026-10-02: a node fault (timeout, 5xx, no response) is the node's, not the
  -- probe's: it may retry up to 12 times (~1 h at one try per tick); any other
  -- failure keeps the cap of 4.
  v_cap_transient constant int := 12;
  v_cap int;
  v_node text; v_end bigint; v_throttled int := 0;
  v_ts uuid; v_ad uuid;
  r record;
  v_body jsonb;
  v_t0 timestamptz; v_t1 timestamptz; v_h0 bigint; v_h1 bigint;
  v_n int; v_at int; v_inst int;
  v_start bigint; v_req bigint;
  v_collected int := 0; v_done int := 0; v_reaimed int := 0; v_failed int := 0; v_expired int := 0;
  v_mints_new int := 0; v_idx_new int := 0; v_idx int := 0; v_enqueued int := 0; v_dispatched int := 0; v_below_floor int := 0;
  v_last_error text := NULL;
BEGIN
  IF NOT pg_try_advisory_xact_lock(hashtext('run_pack_mint_probe_lane')) THEN
    RETURN jsonb_build_object('ok', true, 'skipped', 'another run holds the lock');
  END IF;

  SELECT id INTO v_ts FROM public.collections WHERE slug = 'nba_top_shot';
  SELECT id INTO v_ad FROM public.collections WHERE slug = 'nfl_all_day';

  -- (1) Collect every landed probe.
  FOR r IN
    SELECT p.*, h.status_code AS h_status, h.content AS h_content, h.error_msg AS h_error, (h.id IS NOT NULL) AS landed
    FROM public.pack_mint_probes p
    LEFT JOIN net._http_response h ON h.id = p.request_id
    WHERE p.status = 'in_flight'
    ORDER BY p.dispatched_at
  LOOP
    IF NOT r.landed THEN
      IF r.dispatched_at < now() - interval '30 minutes' THEN
        UPDATE public.pack_mint_probes
           SET status = CASE WHEN attempts + 1 >= v_cap_transient THEN 'failed' ELSE 'pending' END,
               attempts = attempts + 1, last_error = 'no_response',
               finished_at = CASE WHEN attempts + 1 >= v_cap_transient THEN now() END
         WHERE collection_id = r.collection_id AND probe_at = r.probe_at;
        v_expired := v_expired + 1;
      END IF;
      CONTINUE;
    END IF;
    v_collected := v_collected + 1;

    v_body := CASE WHEN r.h_status = 200 AND pg_input_is_valid(r.h_content, 'jsonb')
                   THEN r.h_content::jsonb END;
    -- 2026-09-29: a 429 is the node's throttle -- retried, not an attempt
    IF r.h_status = 429 THEN
      UPDATE public.pack_mint_probes SET status = 'pending', last_error = 'http 429'
       WHERE collection_id = r.collection_id AND probe_at = r.probe_at;
      v_throttled := v_throttled + 1;
      CONTINUE;
    END IF;
    IF v_body IS NULL OR jsonb_typeof(v_body) IS DISTINCT FROM 'array' OR jsonb_array_length(v_body) = 0 THEN
      v_last_error := left(coalesce(r.h_error, 'http ' || coalesce(r.h_status::text, 'null') || ': ' || r.h_content), 200);
      v_cap := CASE WHEN r.h_error IS NOT NULL OR r.h_status >= 500 THEN v_cap_transient ELSE 4 END;
      UPDATE public.pack_mint_probes
         SET status = CASE WHEN attempts + 1 >= v_cap THEN 'failed' ELSE 'pending' END,
             attempts = attempts + 1, last_error = v_last_error,
             finished_at = CASE WHEN attempts + 1 >= v_cap THEN now() END
       WHERE collection_id = r.collection_id AND probe_at = r.probe_at;
      v_failed := v_failed + 1;
      CONTINUE;
    END IF;

    SELECT min((b->>'block_timestamp')::timestamptz), max((b->>'block_timestamp')::timestamptz),
           min((b->>'block_height')::bigint), max((b->>'block_height')::bigint)
      INTO v_t0, v_t1, v_h0, v_h1
      FROM jsonb_array_elements(v_body) b;

    -- The window read blocks that do not contain the instant: re-aim from the
    -- block times it DID read (1.25 blocks/s, a margin past the gap) and retry.
    IF r.probe_at < v_t0 - interval '1 second' OR r.probe_at > v_t1 + interval '1 second' THEN
      v_start := CASE WHEN r.probe_at < v_t0
                      THEN v_h0 - ceil(extract(epoch FROM v_t0 - r.probe_at) * 1.25)::bigint - 125
                      ELSE v_h1 + ceil(extract(epoch FROM r.probe_at - v_t1) * 1.25)::bigint - 125 END;
      UPDATE public.pack_mint_probes
         SET status = CASE WHEN attempts + 1 >= 4 THEN 'failed' ELSE 'pending' END,
             attempts = attempts + 1, start_height = v_start,
             last_error = 'window ' || v_t0 || ' .. ' || v_t1 || ' missed the instant',
             finished_at = CASE WHEN attempts + 1 >= 4 THEN now() END
       WHERE collection_id = r.collection_id AND probe_at = r.probe_at;
      v_reaimed := v_reaimed + 1;
      CONTINUE;
    END IF;

    WITH ev AS (
      SELECT (b->>'block_height')::bigint AS bh, (b->>'block_timestamp')::timestamptz AS bt,
             e->>'transaction_id' AS tx,
             convert_from(decode(e->>'payload', 'base64'), 'UTF8')::jsonb AS p
      FROM jsonb_array_elements(v_body) b
      CROSS JOIN LATERAL jsonb_array_elements(coalesce(b->'events', '[]'::jsonb)) e
    ), f AS (
      SELECT bh, bt, tx,
             (SELECT x->'value'->>'value' FROM jsonb_array_elements(p->'value'->'fields') x WHERE x->>'name' = 'id') AS pack_id,
             (SELECT x->'value'->>'value' FROM jsonb_array_elements(p->'value'->'fields') x WHERE x->>'name' = 'distId') AS dist_id
      FROM ev
    ), ins AS (
      INSERT INTO public.pack_nft_mints (collection_id, pack_nft_id, dist_id, minted_at, block_height, tx_id)
      SELECT r.collection_id, pack_id, dist_id, bt, bh, tx FROM f WHERE pack_id IS NOT NULL
      ON CONFLICT (collection_id, pack_nft_id) DO NOTHING
      RETURNING 1
    ), idx AS (
      -- 2026-12-07: an All Day mint read from the chain also dates the pack in
      -- pack_index_mints (allday_pack_primary_minted_at's source), which Dapper's
      -- Studio index filled until it died on 2026-11-17 (#218). Read from f, not
      -- ins, so a mint already in pack_nft_mints still reaches the index. A row
      -- the index already dated (in_index, minted_at set) is never overwritten.
      INSERT INTO public.pack_index_mints (collection_id, pack_nft_id, in_index, minted_at, mint_tx, fetched_at, source)
      SELECT DISTINCT ON (pack_id) r.collection_id, pack_id, true, bt, tx, now(), 'flow_chain'
      FROM f
      WHERE pack_id IS NOT NULL AND r.collection_id = v_ad
      ORDER BY pack_id, bt
      ON CONFLICT (collection_id, pack_nft_id) DO UPDATE
        SET in_index = true, minted_at = EXCLUDED.minted_at, mint_tx = EXCLUDED.mint_tx,
            fetched_at = EXCLUDED.fetched_at, source = EXCLUDED.source
        WHERE NOT public.pack_index_mints.in_index OR public.pack_index_mints.minted_at IS NULL
      RETURNING 1
    )
    SELECT (SELECT count(*) FROM ins),
           (SELECT count(*) FROM idx),
           (SELECT count(*) FROM f WHERE pack_id IS NOT NULL),
           (SELECT count(*) FROM f WHERE pack_id IS NOT NULL AND abs(extract(epoch FROM bt - r.probe_at)) <= 2)
      INTO v_n, v_idx, v_at, v_inst;
    v_mints_new := v_mints_new + v_n;
    v_idx_new := v_idx_new + v_idx;

    UPDATE public.pack_mint_probes
       SET status = 'done', finished_at = now(), n_minted = v_at, n_at_instant = v_inst, last_error = NULL
     WHERE collection_id = r.collection_id AND probe_at = r.probe_at;
    v_done := v_done + 1;
  END LOOP;

  -- (2) Enqueue new arrival instants (hourly: a full read of the index).
  -- Saved wallets' instants first.
  IF extract(minute FROM now()) < 5 OR NOT EXISTS (SELECT 1 FROM public.pack_mint_probes) THEN
    WITH ins AS (
      INSERT INTO public.pack_mint_probes (collection_id, probe_at, priority)
      SELECT i.collection_id, i.acquired_at,
             max(CASE WHEN EXISTS (SELECT 1 FROM public.saved_wallets s WHERE lower(s.wallet_addr) = i.owner_address) THEN 1 ELSE 0 END)
      FROM public.pack_nft_identity i
      WHERE i.acquired_at >= v_floor_at
        AND i.collection_id IN (v_ts, v_ad)
      GROUP BY i.collection_id, i.acquired_at
      ON CONFLICT (collection_id, probe_at) DO UPDATE
        SET priority = EXCLUDED.priority
        WHERE public.pack_mint_probes.priority < EXCLUDED.priority
      RETURNING (xmax = 0) AS inserted
    )
    SELECT count(*) FILTER (WHERE inserted) INTO v_enqueued FROM ins;
  END IF;

  -- (3) Dispatch up to 40 pending probes, at most v_per_node for any one
  -- spork node (2026-09-29: each window goes to the node serving its spork).
  FOR r IN
    WITH p AS (
      SELECT q.*, coalesce(q.start_height, public.flow_height_estimate(q.probe_at) - 125) AS est_start
        FROM public.pack_mint_probes q
       WHERE q.status = 'pending'
       ORDER BY q.priority DESC, q.probe_at DESC
       LIMIT 400
    ), n AS (
      SELECT p.*, row_number() OVER (
               PARTITION BY CASE WHEN p.est_start <= 137390145 THEN 27 ELSE 28 END
               ORDER BY p.priority DESC, p.probe_at DESC) AS rn
        FROM p
    )
    SELECT * FROM n WHERE rn <= v_per_node
    ORDER BY priority DESC, probe_at DESC
    LIMIT 40
  LOOP
    v_start := r.est_start;
    IF v_start IS NULL OR v_start < v_floor THEN
      UPDATE public.pack_mint_probes
         SET status = 'failed', finished_at = now(),
             last_error = CASE WHEN v_start IS NULL THEN 'no height anchor' ELSE 'below the Flow spork floor' END
       WHERE collection_id = r.collection_id AND probe_at = r.probe_at;
      v_below_floor := v_below_floor + 1;
      CONTINUE;
    END IF;
    -- the node serving the window's spork; a window never crosses a spork end
    v_node := CASE WHEN v_start <= 137390145 THEN 'http://access-001.mainnet27.nodes.onflow.org:8070'
                   ELSE 'https://rest-mainnet.onflow.org' END;
    v_end := CASE WHEN v_start <= 137390145 THEN least(v_start + 249, 137390145)
                  ELSE v_start + 249 END;
    SELECT net.http_get(
      url := v_node || '/v1/events?type='
        -- 2026-12-07: the two PackNFT contracts name their mint event differently:
        -- Top Shot emits Minted, All Day emits Mint(id, commitHash, distId). Asking
        -- All Day for Minted read 4,840 windows and found 0 mints.
        || CASE r.collection_id WHEN v_ts THEN 'A.0b2a3299cc857e29.PackNFT.Minted'
                                ELSE 'A.e4cf4bdc1751c65d.PackNFT.Mint' END
        || '&start_height=' || v_start || '&end_height=' || v_end,
      timeout_milliseconds := 20000
    ) INTO v_req;
    UPDATE public.pack_mint_probes
       SET status = 'in_flight', request_id = v_req, start_height = v_start, dispatched_at = now()
     WHERE collection_id = r.collection_id AND probe_at = r.probe_at;
    v_dispatched := v_dispatched + 1;
  END LOOP;

  PERFORM public.log_pipeline_run(
    'pack-mint-probes', v_started,
    v_collected, v_mints_new, 0,
    (v_failed = 0), v_last_error,
    NULL, NULL, NULL,
    jsonb_build_object('probes_done', v_done, 'probes_reaimed', v_reaimed, 'probes_failed', v_failed,
                       'probes_expired', v_expired, 'mints_new', v_mints_new, 'index_mints_written', v_idx_new,
                       'enqueued', v_enqueued,
                       'dispatched', v_dispatched, 'below_floor', v_below_floor, 'throttled', v_throttled)
  );

  RETURN jsonb_build_object('ok', v_failed = 0, 'collected', v_collected, 'done', v_done,
                            'reaimed', v_reaimed, 'failed', v_failed, 'expired', v_expired,
                            'mints_new', v_mints_new, 'index_mints_written', v_idx_new, 'enqueued', v_enqueued,
                            'dispatched', v_dispatched, 'below_floor', v_below_floor, 'throttled', v_throttled,
                            'last_error', v_last_error);
END;
$function$;

INSERT INTO public.pack_mint_tail_state (collection_id, next_probe_at)
VALUES ('dee28451-5d62-409e-a1ad-a83f763ac070', '2026-11-17 22:00:00+00')
ON CONFLICT (collection_id) DO NOTHING;

DO $retire$
BEGIN
  IF EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'rpc-pack-index-mints-lane') THEN
    PERFORM cron.unschedule('rpc-pack-index-mints-lane');
  END IF;
END
$retire$;

DROP FUNCTION IF EXISTS public.run_pack_index_mint_lane();

-- Lock-taking DDL last, bounded: pack_index_mints is read by get_wallet_pack_history.
-- The function above names the new column; plpgsql resolves it at first call, not at CREATE.
SET LOCAL lock_timeout = '3s';
ALTER TABLE public.pack_index_mints ADD COLUMN IF NOT EXISTS source text;
COMMENT ON COLUMN public.pack_index_mints.source IS
  'NULL = written by run_pack_index_mint_lane from Dapper Studio searchPackNft (dead since 2026-11-17, #218; lane retired 2026-12-07). ''flow_chain'' = the pack''s PackNFT.Mint event read by run_pack_mint_probe_lane.';
COMMENT ON TABLE public.pack_index_mints IS
  'A pack NFT''s mint instant + transaction (All Day: the primary sale itself, 100/100 vs on-chain primary_mint 2026-09-28). Until 2026-11-17 from Dapper searchPackNft.created_at (source NULL); since 2026-12-07 from Flow PackNFT.Mint events (source ''flow_chain'', written by run_pack_mint_probe_lane). in_index = false: Studio returned nothing for the id. minted_at can be NULL on an in_index row when Studio carried no created_at.';
