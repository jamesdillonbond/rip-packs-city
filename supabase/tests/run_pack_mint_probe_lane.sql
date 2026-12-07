-- DB invariant: public.run_pack_mint_probe_lane / public.flow_height_estimate —
-- which packs Dapper MINTED straight into a wallet, read from Flow's
-- PackNFT.Minted events at the instant Dapper's index says the wallet acquired
-- each pack. Added 2026-09-26 (215 of Trevor's packs arrived in one PDS mint
-- transaction on 2026-04-24, long after their drops' sale windows). Claims:
--
--   1. Arrival instants come from pack_nft_identity.acquired_at for Top Shot and
--      All Day only, on/after the spork floor; saved wallets' instants first.
--   2. A probe reads the 250-block window around the instant's estimated height
--      (interpolated between marketplace sales) for that collection's
--      PackNFT.Minted events; an instant below the spork floor is FAILED with
--      its reason, never dispatched.
--   3. A window containing the instant records every mint it read (block time,
--      height, tx) and says how many were minted AT the instant.
--   4. A window that misses the instant is RE-AIMED from the block times it did
--      read -- never recorded as "no mints" -- and gives up after 4 attempts.
--   5. An HTTP failure retries and the run says ok=false.
--
-- The function DDL below is VERBATIM from the committed migration
-- (supabase/migrations/20260926200000_audit_20260926_pack_nft_mints_name_packs_dapper_minted_straight_into_a_wallet.sql;
-- run_pack_mint_probe_lane from 20261207150500_audit_20261207_allday_pack_mints_from_the_flow_chain.sql).
--
-- 2026-09-29 additions: the floor is mainnet24's root (2023-11-08 / 65,264,619);
--   6. each window goes to the node serving its spork and never crosses that
--      spork's last height;
--   7. at most 25 dispatches per node per tick;
--   8. a 429 returns the probe to pending without counting an attempt.
-- 2026-10-02 (#166): 9. a node fault (timeout, 5xx, no response) gets 12 attempts;
--   every other failure keeps 4.
-- 2026-11-07: 10. flow_height_estimate reads pack_purchases (chain-indexed, always current)
--   beside Studio's frozen index; the nearest anchor on each side wins (an 8 h aim miss
--   on every probe after the 10-29 freeze).
-- 2026-12-07: 12. All Day windows ask for PackNFT.Mint -- All Day's contract never emits
--   Minted (Top Shot's name; the earlier claim pinned that defect and is INVERTED below) --
--   and an All Day mint read from the chain dates the pack in pack_index_mints (source
--   'flow_chain'), never over a row Studio's index already dated; a Top Shot mint never
--   reaches pack_index_mints.
-- __tests__/db-invariants-drift-guard.test.ts fails CI on drift.
--
-- Runs inside a rolled-back transaction so it leaves no residue.

BEGIN;

CREATE TABLE public.collections (id uuid PRIMARY KEY, slug text UNIQUE);
INSERT INTO public.collections VALUES
  ('95f28a17-224a-4025-96ad-adf8a4c63bfd', 'nba_top_shot'),
  ('dee28451-5d62-409e-a1ad-a83f763ac070', 'nfl_all_day'),
  ('06248cc4-b85f-47cd-af67-1855d14acd75', 'laliga_golazos');
CREATE TABLE public.saved_wallets (wallet_addr text);
CREATE TABLE public.pack_nft_identity (collection_id uuid, pack_nft_id text, owner_address text, acquired_at timestamptz);
CREATE TABLE public.topshot_pack_sales_history (block_height bigint, block_time timestamptz);
-- 2026-11-07: the chain-indexed anchor source (nearest row on each side wins)
CREATE TABLE public.pack_purchases (collection_id uuid, block_height bigint, sealed_at timestamptz);
CREATE TABLE public.pipeline_runs_stub (pipeline text, ok boolean, extra jsonb);
CREATE FUNCTION public.log_pipeline_run(p_pipeline text, p_started_at timestamptz, p_rows_found int, p_rows_written int,
  p_rows_skipped int, p_ok boolean, p_error text, p_collection_slug text, p_cursor_before text, p_cursor_after text, p_extra jsonb)
RETURNS bigint LANGUAGE sql AS $$ INSERT INTO public.pipeline_runs_stub VALUES (p_pipeline, p_ok, p_extra) RETURNING 1::bigint $$;

-- pg_net stand-in: http_get records the URL and returns an id; responses are
-- planted into net._http_response by the test.
CREATE SCHEMA net;
CREATE TABLE net._http_response (id bigint PRIMARY KEY, status_code int, content text, error_msg text);
CREATE SEQUENCE net.req_seq START 1000;
CREATE TABLE net.calls (id bigint, url text, timeout_ms int);
CREATE FUNCTION net.http_get(url text, timeout_milliseconds int DEFAULT 5000)
RETURNS bigint LANGUAGE plpgsql AS $$
DECLARE v bigint := nextval('net.req_seq');
BEGIN INSERT INTO net.calls VALUES (v, url, timeout_milliseconds); RETURN v; END $$;

-- the lane's own tables, as the migration creates them
CREATE TABLE public.pack_nft_mints (
  collection_id uuid NOT NULL, pack_nft_id text NOT NULL, dist_id text, minted_at timestamptz NOT NULL,
  block_height bigint NOT NULL, tx_id text NOT NULL, first_seen_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (collection_id, pack_nft_id));
CREATE TABLE public.pack_mint_probes (
  collection_id uuid NOT NULL, probe_at timestamptz NOT NULL, priority int NOT NULL DEFAULT 0,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'in_flight', 'done', 'failed')),
  start_height bigint, request_id bigint, attempts int NOT NULL DEFAULT 0, dispatched_at timestamptz,
  finished_at timestamptz, n_minted int, n_at_instant int, last_error text, created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (collection_id, probe_at));
-- read-write since 2026-12-07 (All Day mints from the chain)
CREATE TABLE public.pack_index_mints (
  collection_id uuid NOT NULL, pack_nft_id text NOT NULL, in_index boolean NOT NULL, minted_at timestamptz,
  mint_tx text, fetched_at timestamptz NOT NULL DEFAULT now(), source text,
  PRIMARY KEY (collection_id, pack_nft_id),
  CHECK (in_index OR (minted_at IS NULL AND mint_tx IS NULL)));

-- >>> BEGIN verbatim flow_height_estimate (body byte-identical to the migration) >>>
CREATE OR REPLACE FUNCTION public.flow_height_estimate(p_at timestamptz)
RETURNS bigint
LANGUAGE sql
STABLE
SET search_path TO 'public'
AS $function$
  -- Interpolate between the nearest anchors on either side of p_at (each carries
  -- its block height and time); extrapolate at ~1.19 blocks/s from one side when
  -- only one exists. NULL when there is no anchor at all.
  -- 2026-11-07: TWO anchor sources — Studio's marketplace index (frozen since
  -- 10-29, #218) and the chain-indexed pack_purchases (always current); the
  -- nearest row on each side wins, whichever table it came from.
  WITH a AS (
    SELECT h, t FROM (
      (SELECT block_height AS h, block_time AS t FROM public.topshot_pack_sales_history
        WHERE block_time <= p_at AND block_height IS NOT NULL
        ORDER BY block_time DESC LIMIT 1)
      UNION ALL
      (SELECT block_height AS h, sealed_at AS t FROM public.pack_purchases
        WHERE collection_id = '95f28a17-224a-4025-96ad-adf8a4c63bfd'
          AND sealed_at <= p_at AND block_height IS NOT NULL
        ORDER BY sealed_at DESC LIMIT 1)
    ) x ORDER BY t DESC LIMIT 1
  ), b AS (
    SELECT h, t FROM (
      (SELECT block_height AS h, block_time AS t FROM public.topshot_pack_sales_history
        WHERE block_time >= p_at AND block_height IS NOT NULL
        ORDER BY block_time LIMIT 1)
      UNION ALL
      (SELECT block_height AS h, sealed_at AS t FROM public.pack_purchases
        WHERE collection_id = '95f28a17-224a-4025-96ad-adf8a4c63bfd'
          AND sealed_at >= p_at AND block_height IS NOT NULL
        ORDER BY sealed_at LIMIT 1)
    ) x ORDER BY t LIMIT 1
  )
  SELECT CASE
           WHEN a.h IS NOT NULL AND b.h IS NOT NULL AND b.t > a.t
             THEN a.h + round((b.h - a.h) * extract(epoch FROM p_at - a.t) / extract(epoch FROM b.t - a.t))::bigint
           WHEN a.h IS NOT NULL THEN a.h + round(extract(epoch FROM p_at - a.t) * 1.19)::bigint
           WHEN b.h IS NOT NULL THEN b.h - round(extract(epoch FROM b.t - p_at) * 1.19)::bigint
         END
  FROM (SELECT 1) one LEFT JOIN a ON true LEFT JOIN b ON true
$function$;
-- <<< END verbatim <<<

-- >>> BEGIN verbatim run_pack_mint_probe_lane (body byte-identical to the migration) >>>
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
-- <<< END verbatim <<<

-- Anchors: 1,190 blocks over 1,000 s from 2026-04-24 11:00 UTC.
INSERT INTO public.topshot_pack_sales_history VALUES
  (140000000, '2026-04-24 11:00:00+00'), (140001190, '2026-04-24 11:16:40+00'),
  -- 2026-11-08 re-base: mainnet26's last minutes (below the mainnet27-root floor),
  -- a mainnet27 instant, and mainnet27's last minutes (ends 137,390,145)
  (130290000, '2025-10-22 12:00:00+00'), (130291190, '2025-10-22 12:16:40+00'),
  (131000000, '2025-11-01 00:00:00+00'), (131001190, '2025-11-01 00:16:40+00'),
  (137389987, '2026-01-15 00:00:00+00'), (137391177, '2026-01-15 00:16:40+00');
INSERT INTO public.saved_wallets VALUES ('0xBD94CADE097E50AC');
INSERT INTO public.pack_nft_identity VALUES
  ('95f28a17-224a-4025-96ad-adf8a4c63bfd', 'P1', '0xbd94cade097e50ac', '2026-04-24 11:08:20.118+00'),  -- saved wallet, T+500 s
  ('95f28a17-224a-4025-96ad-adf8a4c63bfd', 'P9', '0xbd94cade097e50ac', '2026-04-24 11:08:20.118+00'),  -- same instant: one probe
  ('95f28a17-224a-4025-96ad-adf8a4c63bfd', 'P3', '0x1111111111111111', '2026-04-24 11:15:00+00'),      -- T+900 s
  ('dee28451-5d62-409e-a1ad-a83f763ac070', 'A4', '0x1111111111111111', '2026-04-24 11:08:20.118+00'),  -- All Day, same instant
  ('06248cc4-b85f-47cd-af67-1855d14acd75', 'G1', '0x1111111111111111', '2026-04-24 11:08:20.118+00'),  -- Golazos: not probed
  ('95f28a17-224a-4025-96ad-adf8a4c63bfd', 'P5', '0x1111111111111111', '2023-06-01 00:00:00+00'),      -- before the floor date
  ('95f28a17-224a-4025-96ad-adf8a4c63bfd', 'P6', '0x1111111111111111', '2025-10-22 12:05:00+00'),      -- after the floor date, est 130290357: below the floor height
  ('95f28a17-224a-4025-96ad-adf8a4c63bfd', 'P7', '0x1111111111111111', '2025-01-01 00:08:20+00'),      -- mainnet26 (retired): before the floor date, never probed
  ('95f28a17-224a-4025-96ad-adf8a4c63bfd', 'P10', '0x1111111111111111', '2025-11-01 00:08:20+00'),     -- mainnet27, est 131000595
  ('95f28a17-224a-4025-96ad-adf8a4c63bfd', 'P8', '0x1111111111111111', '2026-01-15 00:01:40+00');      -- est 137390106: window hits mainnet27's end

-- claims 1 + 2
DO $$
DECLARE v jsonb;
BEGIN
  v := public.run_pack_mint_probe_lane();
  PERFORM _assert_eq(v->>'enqueued', '6', 'TS x5 instants + AD x1; Golazos and pre-floor-date rows (P5, P7) are not probes');
  PERFORM _assert_eq(v->>'dispatched', '5', 'five probes dispatched');
  PERFORM _assert_eq(v->>'below_floor', '1', 'an instant in mainnet26''s last minutes estimates below the mainnet27-root floor');
  PERFORM _assert((SELECT count(*) = 1 FROM net.calls WHERE url =
                    'http://access-001.mainnet27.nodes.onflow.org:8070/v1/events?type=A.0b2a3299cc857e29.PackNFT.Minted&start_height=131000470&end_height=131000719'),
                  'a mainnet27 instant reads the mainnet27 node (claim 6)');
  PERFORM _assert((SELECT count(*) = 1 FROM net.calls WHERE url =
                    'http://access-001.mainnet27.nodes.onflow.org:8070/v1/events?type=A.0b2a3299cc857e29.PackNFT.Minted&start_height=137389981&end_height=137390145'),
                  'a window reaching past mainnet27''s last height is cut at it (claim 6)');
  PERFORM _assert((SELECT count(*) = 0 FROM net.calls WHERE url ~ 'mainnet2[456]'),
                  'no request ever goes to a retired mainnet24-26 node (2026-11-08)');
  PERFORM _assert((SELECT priority = 1 FROM public.pack_mint_probes
                    WHERE collection_id = '95f28a17-224a-4025-96ad-adf8a4c63bfd' AND probe_at = '2026-04-24 11:08:20.118+00'),
                  'a saved wallet''s instant is priority 1 (case-folded address)');
  PERFORM _assert((SELECT status = 'failed' AND last_error = 'below the Flow spork floor' AND request_id IS NULL
                     FROM public.pack_mint_probes WHERE probe_at = '2025-10-22 12:05:00+00'),
                  'below the floor: failed with its reason, never dispatched');
  PERFORM _assert((SELECT url FROM net.calls ORDER BY id LIMIT 1)
                   = 'https://rest-mainnet.onflow.org/v1/events?type=A.0b2a3299cc857e29.PackNFT.Minted&start_height=140000470&end_height=140000719',
                  'first dispatch: the saved wallet''s Top Shot instant, 250 blocks around the interpolated height');
  PERFORM _assert((SELECT bool_and(timeout_ms = 20000) FROM net.calls), 'every probe waits 20 s (a 5 s default died on DNS in production)');
  -- INVERTED 2026-12-07: this claim pinned the defect (All Day asked for Top Shot's event name).
  PERFORM _assert((SELECT count(*) = 1 FROM net.calls WHERE url LIKE '%type=A.e4cf4bdc1751c65d.PackNFT.Mint&%'),
                  'the All Day instant reads All Day''s PackNFT contract for its Mint event');
  PERFORM _assert((SELECT count(*) = 0 FROM net.calls WHERE url LIKE '%A.e4cf4bdc1751c65d.PackNFT.Minted%'),
                  'All Day is never asked for Minted, an event its contract does not emit (4,840 empty windows)');
END $$;

-- Responses. TS T+500: a window T+400..T+600 with P1 minted AT the instant and
-- P2 minted 60 s later. TS T+900: a window T+100..T+300 (missed, instant later).
-- AD: HTTP 503.
CREATE FUNCTION pg_temp.ev(p_id text, p_dist text) RETURNS jsonb LANGUAGE sql AS $f$
  SELECT jsonb_build_object('type', 'A.0b2a3299cc857e29.PackNFT.Minted', 'transaction_id', 'tx-' || p_id,
    'payload', replace(encode(convert_to(jsonb_build_object('type', 'Event', 'value', jsonb_build_object(
      'id', 'A.0b2a3299cc857e29.PackNFT.Minted', 'fields', jsonb_build_array(
        jsonb_build_object('name', 'id', 'value', jsonb_build_object('type', 'UInt64', 'value', p_id)),
        jsonb_build_object('name', 'distId', 'value', jsonb_build_object('type', 'UInt64', 'value', p_dist)))))::text, 'UTF8'), 'base64'), E'\n', ''))
$f$;
INSERT INTO net._http_response
SELECT p.request_id, 200, jsonb_build_array(
  jsonb_build_object('block_height', '140000476', 'block_timestamp', '2026-04-24T11:06:40.000Z', 'events', '[]'::jsonb),
  jsonb_build_object('block_height', '140000595', 'block_timestamp', '2026-04-24T11:08:20.118Z', 'events', jsonb_build_array(pg_temp.ev('P1', '7185'))),
  jsonb_build_object('block_height', '140000666', 'block_timestamp', '2026-04-24T11:09:20.000Z', 'events', jsonb_build_array(pg_temp.ev('P2', '1427'))),
  jsonb_build_object('block_height', '140000714', 'block_timestamp', '2026-04-24T11:10:00.000Z', 'events', '[]'::jsonb)
)::text, NULL
FROM public.pack_mint_probes p WHERE p.collection_id = '95f28a17-224a-4025-96ad-adf8a4c63bfd' AND p.probe_at = '2026-04-24 11:08:20.118+00';
INSERT INTO net._http_response
SELECT p.request_id, 200, jsonb_build_array(
  jsonb_build_object('block_height', '140000100', 'block_timestamp', '2026-04-24T11:01:40.000Z', 'events', '[]'::jsonb),
  jsonb_build_object('block_height', '140000349', 'block_timestamp', '2026-04-24T11:05:00.000Z', 'events', '[]'::jsonb)
)::text, NULL
FROM public.pack_mint_probes p WHERE p.probe_at = '2026-04-24 11:15:00+00';
INSERT INTO net._http_response
SELECT p.request_id, 503, 'upstream unavailable', NULL
FROM public.pack_mint_probes p WHERE p.collection_id = 'dee28451-5d62-409e-a1ad-a83f763ac070';
INSERT INTO net._http_response
SELECT p.request_id, 429, 'Too Many Requests', NULL
FROM public.pack_mint_probes p WHERE p.probe_at = '2025-11-01 00:08:20+00';

-- claims 3, 4, 5
DO $$
DECLARE v jsonb;
BEGIN
  v := public.run_pack_mint_probe_lane();
  PERFORM _assert(NOT (v->>'ok')::boolean, 'an HTTP failure -> ok=false');
  PERFORM _assert((SELECT ok = false FROM public.pipeline_runs_stub ORDER BY ctid DESC LIMIT 1), 'the pipeline row says ok=false');
  PERFORM _assert_eq(v->>'done', '1', 'the in-window probe is done');
  PERFORM _assert_eq(v->>'mints_new', '2', 'both mints in the window are recorded');
  PERFORM _assert((SELECT minted_at = '2026-04-24 11:08:20.118+00' AND block_height = 140000595 AND tx_id = 'tx-P1' AND dist_id = '7185'
                     FROM public.pack_nft_mints WHERE pack_nft_id = 'P1'),
                  'a mint carries its block time, height, tx and distribution');
  PERFORM _assert((SELECT status = 'done' AND n_minted = 2 AND n_at_instant = 1 FROM public.pack_mint_probes
                    WHERE collection_id = '95f28a17-224a-4025-96ad-adf8a4c63bfd' AND probe_at = '2026-04-24 11:08:20.118+00'),
                  'the probe says 2 mints read, 1 AT the instant');
  -- the miss: re-aimed later from the last block it read (140000349 + ceil(600 s x 1.25) - 125), not "no mints"
  PERFORM _assert((SELECT status = 'in_flight' AND attempts = 1 AND start_height = 140000349 + 750 - 125 AND n_minted IS NULL
                     FROM public.pack_mint_probes WHERE probe_at = '2026-04-24 11:15:00+00'),
                  'a window that missed its instant is re-aimed and re-dispatched, never recorded as empty');
  PERFORM _assert((SELECT status = 'in_flight' AND attempts = 1 AND last_error LIKE 'http 503%'
                     FROM public.pack_mint_probes WHERE collection_id = 'dee28451-5d62-409e-a1ad-a83f763ac070'),
                  'an HTTP failure retries with its error');
  PERFORM _assert((SELECT attempts = 0 AND last_error = 'http 429' AND status IN ('pending', 'in_flight')
                     FROM public.pack_mint_probes WHERE probe_at = '2025-11-01 00:08:20+00'),
                  'a 429 is retried without counting an attempt (claim 8)');
  PERFORM _assert_eq(v->>'throttled', '1', 'the 429 is reported as throttled');
END $$;

-- claim 4, the cap: a fourth miss gives up with the reason.
UPDATE public.pack_mint_probes SET attempts = 3 WHERE probe_at = '2026-04-24 11:15:00+00';
INSERT INTO net._http_response
SELECT p.request_id, 200, jsonb_build_array(
  jsonb_build_object('block_height', '140000974', 'block_timestamp', '2026-04-24T11:13:00.000Z', 'events', '[]'::jsonb)
)::text, NULL
FROM public.pack_mint_probes p WHERE p.probe_at = '2026-04-24 11:15:00+00';
DO $$
BEGIN
  PERFORM public.run_pack_mint_probe_lane();
  PERFORM _assert((SELECT status = 'failed' AND attempts = 4 AND last_error LIKE 'window % missed the instant' AND finished_at IS NOT NULL
                     FROM public.pack_mint_probes WHERE probe_at = '2026-04-24 11:15:00+00'),
                  'after 4 attempts a missing window is failed with its reason');
  PERFORM _assert((SELECT count(*) = 0 FROM public.pack_nft_mints WHERE pack_nft_id = 'P3'), 'a failed probe claims nothing');
END $$;

-- claim 9 (2026-10-02, #166): a node fault (timeout, 5xx, no response) retries
-- up to 12 attempts; any other failure keeps the cap of 4.
INSERT INTO public.pack_mint_probes (collection_id, probe_at, status, start_height, request_id, attempts, dispatched_at) VALUES
  ('95f28a17-224a-4025-96ad-adf8a4c63bfd', '2025-06-01 00:00:01+00', 'in_flight', 131000000, 990001, 3,  now()),
  ('95f28a17-224a-4025-96ad-adf8a4c63bfd', '2025-06-01 00:00:02+00', 'in_flight', 131000000, 990002, 11, now()),
  ('95f28a17-224a-4025-96ad-adf8a4c63bfd', '2025-06-01 00:00:03+00', 'in_flight', 131000000, 990003, 3,  now()),
  ('95f28a17-224a-4025-96ad-adf8a4c63bfd', '2025-06-01 00:00:04+00', 'in_flight', 131000000, 990004, 3,  now() - interval '31 minutes'),
  ('95f28a17-224a-4025-96ad-adf8a4c63bfd', '2025-06-01 00:00:05+00', 'in_flight', 131000000, 990005, 3,  now());
INSERT INTO net._http_response VALUES
  (990001, NULL, NULL, 'Timeout of 20000 ms reached. Total time: 20000.1 ms'),
  (990002, 503, 'upstream connect error or disconnect/reset before headers', NULL),
  (990003, 404, 'not found', NULL),
  (990005, 200, '[]', NULL);
DO $$
BEGIN
  PERFORM public.run_pack_mint_probe_lane();
  PERFORM _assert((SELECT status <> 'failed' AND attempts = 4 AND last_error LIKE 'Timeout%'
                     FROM public.pack_mint_probes WHERE probe_at = '2025-06-01 00:00:01+00'),
                  'a 4th timeout is retried, not failed (claim 9)');
  PERFORM _assert((SELECT status = 'failed' AND attempts = 12 AND finished_at IS NOT NULL
                     FROM public.pack_mint_probes WHERE probe_at = '2025-06-01 00:00:02+00'),
                  'a 12th node fault fails the probe with its reason (claim 9)');
  PERFORM _assert((SELECT status = 'failed' AND attempts = 4 AND last_error LIKE 'http 404%'
                     FROM public.pack_mint_probes WHERE probe_at = '2025-06-01 00:00:03+00'),
                  'a 4th non-node failure (4xx) still fails at the cap of 4 (claim 9)');
  PERFORM _assert((SELECT status <> 'failed' AND attempts = 4 AND last_error = 'no_response'
                     FROM public.pack_mint_probes WHERE probe_at = '2025-06-01 00:00:04+00'),
                  'a 4th no-response is retried, not failed (claim 9)');
  PERFORM _assert((SELECT status = 'failed' AND attempts = 4
                     FROM public.pack_mint_probes WHERE probe_at = '2025-06-01 00:00:05+00'),
                  'a 4th empty-body answer still fails at the cap of 4 (claim 9)');
END $$;

-- claim 7: 30 pending mainnet27 instants -> at most 25 dispatched in one tick
INSERT INTO public.pack_mint_probes (collection_id, probe_at)
SELECT '95f28a17-224a-4025-96ad-adf8a4c63bfd', '2025-11-01 00:10:00+00'::timestamptz + g * interval '1 second'
FROM generate_series(1, 30) g;
DELETE FROM net.calls;
DO $$
BEGIN
  PERFORM public.run_pack_mint_probe_lane();
  PERFORM _assert((SELECT count(*) = 25 FROM net.calls WHERE url LIKE 'http://access-001.mainnet27.%'),
                  'at most 25 dispatches to one node per tick');
END $$;

-- claim 11 (2026-11-08): a probe whose STORED start height is below the floor - a
-- window aimed at a retired mainnet24-26 node before the floor moved, back to
-- pending after its DNS failure - is closed with the reason and never re-sent.
INSERT INTO public.pack_mint_probes (collection_id, probe_at, status, start_height, attempts, last_error)
VALUES ('95f28a17-224a-4025-96ad-adf8a4c63bfd', '2025-02-02 00:00:00+00', 'pending', 100000000, 1, 'Couldn''t resolve host name');
UPDATE public.pack_mint_probes SET priority = 9 WHERE probe_at = '2025-02-02 00:00:00+00';
DELETE FROM net.calls;
DO $$
BEGIN
  PERFORM public.run_pack_mint_probe_lane();
  PERFORM _assert((SELECT status = 'failed' AND last_error = 'below the Flow spork floor' AND finished_at IS NOT NULL
                     FROM public.pack_mint_probes WHERE probe_at = '2025-02-02 00:00:00+00'),
                  'claim 11: a stored below-floor start height is closed with its reason');
  PERFORM _assert((SELECT count(*) = 0 FROM net.calls WHERE url LIKE '%start_height=100000000%'),
                  'claim 11: and never dispatched');
END $$;

-- claim 10 (2026-11-07): a chain anchor nearer than Studio's last row wins; Studio's
-- stale row alone would have extrapolated ~8 h off (1.19/s against a 1.25/s chain).
INSERT INTO public.pack_purchases VALUES
  ('95f28a17-224a-4025-96ad-adf8a4c63bfd', 150000000, '2026-11-05 18:00:00+00'),
  ('95f28a17-224a-4025-96ad-adf8a4c63bfd', 150009000, '2026-11-05 20:00:00+00'),
  ('dee28451-5d62-409e-a1ad-a83f763ac070', 1, '2026-11-05 19:00:00+00'); -- All Day row: never an anchor
DO $$
BEGIN
  PERFORM _assert_eq(public.flow_height_estimate('2026-11-05 19:00:00+00')::text, '150004500',
                     'claim 10: interpolates between the two chain anchors (Studio last row is months older)');
  PERFORM _assert_eq(public.flow_height_estimate('2026-11-05 21:00:00+00')::text, (150009000 + 3600 * 1.19)::bigint::text,
                     'claim 10: extrapolates from the NEAREST anchor, the chain row, past the last one');
END $$;

-- claim 12 (2026-12-07): an All Day window's mints date the packs in pack_index_mints.
-- A9 is new; A10 is a Studio-dated row (kept); A11 is a Studio not-found row (filled).
CREATE FUNCTION pg_temp.ev_ad(p_id text, p_dist text) RETURNS jsonb LANGUAGE sql AS $f$
  SELECT jsonb_build_object('type', 'A.e4cf4bdc1751c65d.PackNFT.Mint', 'transaction_id', 'tx-' || p_id,
    'payload', replace(encode(convert_to(jsonb_build_object('type', 'Event', 'value', jsonb_build_object(
      'id', 'A.e4cf4bdc1751c65d.PackNFT.Mint', 'fields', jsonb_build_array(
        jsonb_build_object('name', 'id', 'value', jsonb_build_object('type', 'UInt64', 'value', p_id)),
        jsonb_build_object('name', 'commitHash', 'value', jsonb_build_object('type', 'String', 'value', 'h-' || p_id)),
        jsonb_build_object('name', 'distId', 'value', jsonb_build_object('type', 'UInt64', 'value', p_dist)))))::text, 'UTF8'), 'base64'), E'\n', ''))
$f$;
INSERT INTO public.pack_index_mints (collection_id, pack_nft_id, in_index, minted_at, mint_tx) VALUES
  ('dee28451-5d62-409e-a1ad-a83f763ac070', 'A10', true, '2025-10-31 00:00:00+00', 'studio-tx'),
  ('dee28451-5d62-409e-a1ad-a83f763ac070', 'A11', false, NULL, NULL);
INSERT INTO public.pack_mint_probes (collection_id, probe_at, status, start_height, request_id, attempts, dispatched_at) VALUES
  ('dee28451-5d62-409e-a1ad-a83f763ac070', '2025-11-01 00:20:00+00', 'in_flight', 131001300, 990100, 0, now());
INSERT INTO net._http_response VALUES (990100, 200, jsonb_build_array(
  jsonb_build_object('block_height', '131001300', 'block_timestamp', '2025-11-01T00:19:00.000Z', 'events', jsonb_build_array(pg_temp.ev_ad('A9', '180'))),
  jsonb_build_object('block_height', '131001375', 'block_timestamp', '2025-11-01T00:20:00.000Z', 'events', jsonb_build_array(pg_temp.ev_ad('A10', '180'), pg_temp.ev_ad('A11', '181'))),
  jsonb_build_object('block_height', '131001450', 'block_timestamp', '2025-11-01T00:21:00.000Z', 'events', '[]'::jsonb)
)::text, NULL);
DO $$
DECLARE v jsonb;
BEGIN
  v := public.run_pack_mint_probe_lane();
  PERFORM _assert((SELECT count(*) = 3 FROM public.pack_nft_mints
                    WHERE collection_id = 'dee28451-5d62-409e-a1ad-a83f763ac070' AND pack_nft_id IN ('A9', 'A10', 'A11')),
                  'claim 12: an All Day Mint window records its mints in pack_nft_mints');
  PERFORM _assert((SELECT in_index AND minted_at = '2025-11-01 00:19:00+00' AND mint_tx = 'tx-A9' AND source = 'flow_chain'
                     FROM public.pack_index_mints WHERE collection_id = 'dee28451-5d62-409e-a1ad-a83f763ac070' AND pack_nft_id = 'A9'),
                  'claim 12: a new All Day mint dates the pack in pack_index_mints, marked flow_chain');
  PERFORM _assert((SELECT in_index AND minted_at = '2025-10-31 00:00:00+00' AND mint_tx = 'studio-tx' AND source IS NULL
                     FROM public.pack_index_mints WHERE pack_nft_id = 'A10'),
                  'claim 12: a row Studio''s index already dated is never overwritten');
  PERFORM _assert((SELECT in_index AND minted_at = '2025-11-01 00:20:00+00' AND mint_tx = 'tx-A11' AND source = 'flow_chain'
                     FROM public.pack_index_mints WHERE pack_nft_id = 'A11'),
                  'claim 12: a Studio not-found row is filled from the chain');
  PERFORM _assert_eq(v->>'index_mints_written', '2', 'claim 12: index_mints_written counts rows written (A9, A11), not rows read');
  PERFORM _assert((SELECT count(*) = 0 FROM public.pack_index_mints WHERE collection_id <> 'dee28451-5d62-409e-a1ad-a83f763ac070'),
                  'claim 12: a Top Shot mint never reaches pack_index_mints');
END $$;

ROLLBACK;
