-- LaLiga Golazos pack opens from the Flow chain (2026-12-20, Trevor: "Figure those out").
--
-- WHY: golazos_pack_opens was fed by ingest-golazos-pack-opens, which read Dapper's Studio index.
-- Studio went dark in October (HTTP 530); the job was paused 11-18 ("no Atlas opens method"), so the
-- table's last open is 2026-10-06 and the Pulls board has had no Golazos rips since.
--
-- WHAT THE CHAIN SAYS (measured 12-20 on the 10-06 open, pack 1169847136, Dapper's own record):
--   A.87ca73a41bb50ad5.PackNFT.Opened   {id: pack}            block 166836717, tx 240dcfd5…
--   A.87ca73a41bb50ad5.Golazos.Deposit  {id: 1169735173, to: 0x4c43f296e36f7dc9}  SAME tx
--   a script read of that wallet AT the open block: editionID 572, serialNumber 16613
-- All three equal Dapper's row (pull, opener, edition 572, serial 16613).
--
-- DIST: a pack NFT's drop is not in the open. Every one of the 202 Golazos drops is ONE contiguous
-- pack-id range over the 78,830 opens on file (201 switches when sorted by id, 0 drops split), so a
-- pack id inside exactly one drop's known [min, max] is that drop. Outside every range → NULL
-- (the rip shows unranked, never a guessed drop).
--
-- HOW: the run_pinnacle_chain_opens_lane() shape (pg_net, Flow REST, 250-block windows):
--   (0) sealed head; (1) collect landed reads; (2) enqueue windows to the head; (3) dispatch —
--   Deposit reads first (they finish an open), then pull script reads, then windows NEWEST FIRST
--   so the live tail is read before the Oct 6 → now backlog (~33k windows, ~14 h at 40 a minute).
-- Writes golazos_pack_opens (ON CONFLICT DO NOTHING — Dapper's rows stay) and
-- golazos_pack_open_pulls (edition + serial from the script read at the open block);
-- price_golazos_pack_opens() (jobid 601) values them as before.
--
-- Revert: SELECT cron.unschedule('rpc-golazos-chain-opens-lane');
--         DELETE FROM golazos_pack_open_pulls WHERE pack_nft_id IN (SELECT pack_nft_id FROM golazos_chain_opened WHERE created_row);
--         DELETE FROM golazos_pack_opens WHERE pack_nft_id IN (SELECT pack_nft_id FROM golazos_chain_opened WHERE created_row);
--         DROP FUNCTION public.run_golazos_chain_opens_lane(); DROP FUNCTION public._golazos_pack_dist(text);
--         DROP TABLE golazos_chain_pull_reads, golazos_chain_opened, golazos_chain_open_reads, golazos_chain_opens_state;

CREATE TABLE IF NOT EXISTS public.golazos_chain_opens_state (
  id smallint PRIMARY KEY CHECK (id = 1),
  next_lo bigint NOT NULL,
  head bigint,
  head_at timestamptz,
  head_request_id bigint,
  head_dispatched_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now()
);
-- 100 blocks before the last open Dapper's index recorded (10-06, block 166836717)
INSERT INTO public.golazos_chain_opens_state (id, next_lo) VALUES (1, 166836600) ON CONFLICT (id) DO NOTHING;

CREATE TABLE IF NOT EXISTS public.golazos_chain_open_reads (
  lo bigint NOT NULL,
  ev text NOT NULL CHECK (ev IN ('Opened', 'Deposit')),
  hi bigint NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'in_flight', 'done', 'failed')),
  request_id bigint,
  attempts int NOT NULL DEFAULT 0,
  dispatched_at timestamptz,
  finished_at timestamptz,
  n_events int,
  last_error text,
  PRIMARY KEY (lo, ev)
);
CREATE INDEX IF NOT EXISTS golazos_chain_open_reads_pending_idx ON public.golazos_chain_open_reads (lo DESC) WHERE status = 'pending';
CREATE INDEX IF NOT EXISTS golazos_chain_open_reads_inflight_idx ON public.golazos_chain_open_reads (lo) WHERE status = 'in_flight';

CREATE TABLE IF NOT EXISTS public.golazos_chain_opened (
  pack_nft_id text PRIMARY KEY,
  open_tx text NOT NULL,
  open_block bigint NOT NULL,
  opened_at timestamptz NOT NULL,
  window_lo bigint NOT NULL,
  n_pulls int,
  opener text,
  written_at timestamptz,
  created_row boolean,
  seen_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS golazos_chain_opened_window_idx ON public.golazos_chain_opened (window_lo);

CREATE TABLE IF NOT EXISTS public.golazos_chain_pull_reads (
  pack_nft_id text PRIMARY KEY,
  owner text NOT NULL,
  block bigint NOT NULL,
  ids text[] NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'in_flight', 'done', 'failed')),
  request_id bigint,
  attempts int NOT NULL DEFAULT 0,
  dispatched_at timestamptz,
  finished_at timestamptz,
  n_named int,
  last_error text
);

ALTER TABLE public.golazos_chain_opens_state ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.golazos_chain_open_reads ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.golazos_chain_opened ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.golazos_chain_pull_reads ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.golazos_chain_opens_state, public.golazos_chain_open_reads, public.golazos_chain_opened,
              public.golazos_chain_pull_reads FROM PUBLIC, anon, authenticated;

-- anon-exec: revoked (_golazos_pack_dist) — REVOKE FROM PUBLIC, anon, authenticated below; internal helper.
CREATE OR REPLACE FUNCTION public._golazos_pack_dist(p_pack text)
RETURNS text
LANGUAGE sql
STABLE
SET search_path TO 'public', 'pg_temp'
AS $function$
  -- The drop whose known pack-id range holds this pack; NULL when no range (or, impossibly, two) does.
  SELECT CASE WHEN count(*) = 1 THEN min(dist_id) END
    FROM (
      SELECT o.dist_id
        FROM golazos_pack_opens o
       WHERE o.dist_id IS NOT NULL AND o.pack_nft_id ~ '^[0-9]+$'
       GROUP BY o.dist_id
      HAVING min(o.pack_nft_id::bigint) <= p_pack::bigint AND max(o.pack_nft_id::bigint) >= p_pack::bigint
    ) r
   WHERE p_pack ~ '^[0-9]+$'
$function$;
REVOKE EXECUTE ON FUNCTION public._golazos_pack_dist(text) FROM PUBLIC, anon, authenticated;

-- anon-exec: revoked (run_golazos_chain_opens_lane) — REVOKE FROM PUBLIC, anon, authenticated below; pg_cron (postgres) only.
CREATE OR REPLACE FUNCTION public.run_golazos_chain_opens_lane()
RETURNS jsonb
LANGUAGE plpgsql
SET search_path TO 'public'
AS $function$
DECLARE
  v_started    timestamptz := clock_timestamp();
  v_node       constant text := 'https://rest-mainnet.onflow.org';
  v_a          constant text := 'A.87ca73a41bb50ad5.';
  v_per_tick   constant int := 40;
  v_max_att    constant int := 6;
  v_margin     constant int := 20;
  v_max_enq    constant int := 40000;
  v_src        constant text := 'import Golazos from 0x87ca73a41bb50ad5
import NonFungibleToken from 0x1d7e57aa55817448
access(all) fun main(owner: Address, ids: [UInt64]): {UInt64: [UInt64]} {
  let out: {UInt64: [UInt64]} = {}
  let acct = getAccount(owner)
  let ref = acct.capabilities.borrow<&{NonFungibleToken.CollectionPublic}>(/public/GolazosNFTCollection)
    ?? acct.capabilities.borrow<&{NonFungibleToken.CollectionPublic}>(/public/GolazoNFTCollection)
  if ref == nil { return out }
  for id in ids {
    if let nft = ref!.borrowNFT(id) {
      if let g = nft as? &Golazos.NFT { out[id] = [g.editionID, g.serialNumber] }
    }
  }
  return out
}';
  r record;
  st record;
  v_body jsonb; v_n int; v_req bigint; v_h bigint; v_dec jsonb;
  v_collected int := 0; v_done int := 0; v_failed int := 0; v_throttled int := 0; v_expired int := 0;
  v_opened int := 0; v_written int := 0; v_created int := 0; v_named int := 0; v_no_pulls int := 0;
  v_enqueued int := 0; v_dispatched int := 0;
  v_last_error text := NULL;
BEGIN
  IF NOT pg_try_advisory_xact_lock(hashtext('run_golazos_chain_opens_lane')) THEN
    RETURN jsonb_build_object('ok', true, 'skipped', 'another run holds the lock');
  END IF;

  SELECT * INTO st FROM public.golazos_chain_opens_state WHERE id = 1 FOR UPDATE;

  -- (0) Sealed head: collect the last request, dispatch a new one at most once a minute.
  IF st.head_request_id IS NOT NULL THEN
    SELECT CASE WHEN h.status_code = 200 AND pg_input_is_valid(h.content, 'jsonb')
                THEN (h.content::jsonb -> 0 -> 'header' ->> 'height')::bigint END
      INTO v_h FROM net._http_response h WHERE h.id = st.head_request_id;
    IF FOUND THEN
      UPDATE public.golazos_chain_opens_state
         SET head = coalesce(v_h, head), head_at = CASE WHEN v_h IS NOT NULL THEN now() ELSE head_at END,
             head_request_id = NULL, updated_at = now()
       WHERE id = 1;
    ELSIF st.head_dispatched_at < now() - interval '10 minutes' THEN
      UPDATE public.golazos_chain_opens_state SET head_request_id = NULL WHERE id = 1;
    END IF;
  END IF;
  SELECT * INTO st FROM public.golazos_chain_opens_state WHERE id = 1;
  IF st.head_request_id IS NULL THEN
    SELECT net.http_get(url := v_node || '/v1/blocks?height=sealed', timeout_milliseconds := 20000) INTO v_req;
    UPDATE public.golazos_chain_opens_state SET head_request_id = v_req, head_dispatched_at = now() WHERE id = 1;
  END IF;

  -- (1a) Collect event windows.
  FOR r IN
    SELECT w.*, h.status_code AS h_status, h.content AS h_content, h.error_msg AS h_error, (h.id IS NOT NULL) AS landed
      FROM public.golazos_chain_open_reads w
      LEFT JOIN net._http_response h ON h.id = w.request_id
     WHERE w.status = 'in_flight'
     ORDER BY w.lo, w.ev
  LOOP
    IF NOT r.landed THEN
      IF r.dispatched_at < now() - interval '30 minutes' THEN
        UPDATE public.golazos_chain_open_reads
           SET status = CASE WHEN attempts + 1 >= v_max_att THEN 'failed' ELSE 'pending' END,
               attempts = attempts + 1, request_id = NULL, last_error = 'no_response',
               finished_at = CASE WHEN attempts + 1 >= v_max_att THEN now() END
         WHERE lo = r.lo AND ev = r.ev;
        v_expired := v_expired + 1;
      END IF;
      CONTINUE;
    END IF;
    v_collected := v_collected + 1;
    v_body := CASE WHEN r.h_status = 200 AND pg_input_is_valid(r.h_content, 'jsonb') THEN r.h_content::jsonb END;
    IF v_body IS NULL OR jsonb_typeof(v_body) IS DISTINCT FROM 'array' THEN
      IF r.h_status = 429 THEN
        UPDATE public.golazos_chain_open_reads SET status = 'pending', request_id = NULL, last_error = 'http 429'
         WHERE lo = r.lo AND ev = r.ev;
        v_throttled := v_throttled + 1;
      ELSE
        v_last_error := left(r.ev || ' ' || r.lo || ': ' || coalesce(r.h_error, 'http ' || coalesce(r.h_status::text, 'null') || ': ' || r.h_content), 300);
        UPDATE public.golazos_chain_open_reads
           SET status = CASE WHEN attempts + 1 >= v_max_att THEN 'failed' ELSE 'pending' END,
               attempts = attempts + 1, request_id = NULL, last_error = v_last_error,
               finished_at = CASE WHEN attempts + 1 >= v_max_att THEN now() END
         WHERE lo = r.lo AND ev = r.ev;
        v_failed := v_failed + 1;
      END IF;
      CONTINUE;
    END IF;

    CREATE TEMP TABLE IF NOT EXISTS _gco_ev (bh bigint, bt timestamptz, tx text, f jsonb) ON COMMIT DROP;
    TRUNCATE _gco_ev;
    INSERT INTO _gco_ev
    SELECT (b->>'block_height')::bigint, (b->>'block_timestamp')::timestamptz, e->>'transaction_id',
           (SELECT jsonb_object_agg(x->>'name', coalesce(x->'value'->'value'->>'value', x->'value'->>'value'))
              FROM jsonb_array_elements(convert_from(decode(e->>'payload', 'base64'), 'UTF8')::jsonb -> 'value' -> 'fields') x)
      FROM jsonb_array_elements(v_body) b
      CROSS JOIN LATERAL jsonb_array_elements(coalesce(b->'events', '[]'::jsonb)) e;
    SELECT count(*) INTO v_n FROM _gco_ev;

    IF r.ev = 'Opened' THEN
      INSERT INTO public.golazos_chain_opened (pack_nft_id, open_tx, open_block, opened_at, window_lo)
      SELECT f->>'id', tx, bh, bt, r.lo FROM _gco_ev WHERE f->>'id' ~ '^[0-9]+$'
      ON CONFLICT (pack_nft_id) DO NOTHING;
      v_opened := v_opened + v_n;
      IF v_n > 0 THEN
        INSERT INTO public.golazos_chain_open_reads (lo, ev, hi) VALUES (r.lo, 'Deposit', r.hi)
        ON CONFLICT (lo, ev) DO UPDATE SET status = 'pending', request_id = NULL, attempts = 0
          WHERE public.golazos_chain_open_reads.status IN ('done', 'failed');
      END IF;

    ELSE  -- Deposit: the Moments each open in this window delivered, and to whom
      WITH dep AS (
        SELECT tx, f->>'id' AS nft, f->>'to' AS to_addr FROM _gco_ev WHERE f->>'id' ~ '^[0-9]+$'
      ), per AS (
        SELECT c.pack_nft_id, c.open_tx, c.open_block, c.opened_at,
               array_agg(DISTINCT d.nft ORDER BY d.nft) FILTER (WHERE d.nft IS NOT NULL) AS nfts,
               mode() WITHIN GROUP (ORDER BY d.to_addr) AS opener
          FROM public.golazos_chain_opened c
          LEFT JOIN dep d ON d.tx = c.open_tx
         WHERE c.window_lo = r.lo AND c.written_at IS NULL
         GROUP BY 1, 2, 3, 4
      ), pre AS (
        SELECT p.*, public._golazos_pack_dist(p.pack_nft_id) AS dist_id,
               EXISTS (SELECT 1 FROM public.golazos_pack_opens o WHERE o.pack_nft_id = p.pack_nft_id) AS existed
          FROM per p WHERE p.nfts IS NOT NULL AND p.opener IS NOT NULL
      ), ins AS (
        INSERT INTO public.golazos_pack_opens
               (pack_nft_id, dist_id, opener_address, opened_at, open_tx, open_block, nft_ids, moments_pulled, ingested_at)
        SELECT pack_nft_id, dist_id, opener, opened_at, open_tx, open_block, nfts, cardinality(nfts), now()
          FROM pre WHERE NOT existed
        ON CONFLICT (pack_nft_id) DO NOTHING
        RETURNING pack_nft_id
      ), q AS (
        -- name the pulls of every open this lane wrote: a script read of the opener's wallet AT the open block
        INSERT INTO public.golazos_chain_pull_reads (pack_nft_id, owner, block, ids)
        SELECT pre.pack_nft_id, pre.opener, pre.open_block, pre.nfts FROM pre
         WHERE NOT pre.existed
           AND NOT EXISTS (SELECT 1 FROM public.golazos_pack_open_pulls gp WHERE gp.pack_nft_id = pre.pack_nft_id)
        ON CONFLICT (pack_nft_id) DO NOTHING
        RETURNING 1
      ), mark AS (
        UPDATE public.golazos_chain_opened c
           SET written_at = now(), n_pulls = cardinality(pre.nfts), opener = pre.opener,
               created_row = coalesce(c.created_row, NOT pre.existed)
          FROM pre WHERE c.pack_nft_id = pre.pack_nft_id
        RETURNING NOT pre.existed AS created
      )
      SELECT v_written + (SELECT count(*) FROM ins), v_created + count(*) FILTER (WHERE created)
        INTO v_written, v_created FROM mark;
      -- an Opened with no Golazos.Deposit in its own tx is left unwritten (counted, never a 0-pull open)
      SELECT v_no_pulls + count(*) INTO v_no_pulls
        FROM public.golazos_chain_opened c
       WHERE c.window_lo = r.lo AND c.written_at IS NULL;
    END IF;

    UPDATE public.golazos_chain_open_reads
       SET status = 'done', finished_at = now(), request_id = NULL, last_error = NULL, n_events = v_n
     WHERE lo = r.lo AND ev = r.ev;
    v_done := v_done + 1;
  END LOOP;

  -- (1b) Collect pull script reads: {nft: [editionID, serialNumber]} for the Moments still in the wallet at the open block.
  FOR r IN
    SELECT q.*, h.status_code AS h_status, h.content AS h_content, h.error_msg AS h_error, (h.id IS NOT NULL) AS landed
      FROM public.golazos_chain_pull_reads q
      LEFT JOIN net._http_response h ON h.id = q.request_id
     WHERE q.status = 'in_flight'
  LOOP
    IF NOT r.landed THEN
      IF r.dispatched_at < now() - interval '30 minutes' THEN
        UPDATE public.golazos_chain_pull_reads
           SET status = CASE WHEN attempts + 1 >= v_max_att THEN 'failed' ELSE 'pending' END,
               attempts = attempts + 1, request_id = NULL, last_error = 'no_response',
               finished_at = CASE WHEN attempts + 1 >= v_max_att THEN now() END
         WHERE pack_nft_id = r.pack_nft_id;
        v_expired := v_expired + 1;
      END IF;
      CONTINUE;
    END IF;
    v_collected := v_collected + 1;
    v_dec := NULL;
    -- a script answer is a quoted base64 JSON-CDC value; anything else (an error body) is not decoded
    IF r.h_status = 200 AND btrim(r.h_content, E'" \n') ~ '^[A-Za-z0-9+/]+={0,2}$' THEN
      v_dec := CASE WHEN pg_input_is_valid(convert_from(decode(btrim(r.h_content, E'" \n'), 'base64'), 'UTF8'), 'jsonb')
                    THEN convert_from(decode(btrim(r.h_content, E'" \n'), 'base64'), 'UTF8')::jsonb END;
    END IF;
    IF v_dec IS NULL OR jsonb_typeof(v_dec -> 'value') IS DISTINCT FROM 'array' THEN
      IF r.h_status = 429 THEN
        UPDATE public.golazos_chain_pull_reads SET status = 'pending', request_id = NULL, last_error = 'http 429'
         WHERE pack_nft_id = r.pack_nft_id;
        v_throttled := v_throttled + 1;
      ELSE
        v_last_error := left('script ' || r.pack_nft_id || ': ' || coalesce(r.h_error, 'http ' || coalesce(r.h_status::text, 'null') || ': ' || r.h_content), 300);
        UPDATE public.golazos_chain_pull_reads
           SET status = CASE WHEN attempts + 1 >= v_max_att THEN 'failed' ELSE 'pending' END,
               attempts = attempts + 1, request_id = NULL, last_error = v_last_error,
               finished_at = CASE WHEN attempts + 1 >= v_max_att THEN now() END
         WHERE pack_nft_id = r.pack_nft_id;
        v_failed := v_failed + 1;
      END IF;
      CONTINUE;
    END IF;
    INSERT INTO public.golazos_pack_open_pulls (nft_id, pack_nft_id, edition_external_id, serial_number, ingested_at)
    SELECT kv -> 'key' ->> 'value', r.pack_nft_id,
           kv -> 'value' -> 'value' -> 0 ->> 'value',
           (kv -> 'value' -> 'value' -> 1 ->> 'value')::int, now()
      FROM jsonb_array_elements(v_dec -> 'value') kv
     WHERE (kv -> 'key' ->> 'value') = ANY (r.ids)
    ON CONFLICT (nft_id) DO NOTHING;
    GET DIAGNOSTICS v_n = ROW_COUNT;
    v_named := v_named + v_n;
    UPDATE public.golazos_chain_pull_reads
       SET status = 'done', finished_at = now(), request_id = NULL, last_error = NULL,
           n_named = jsonb_array_length(v_dec -> 'value')
     WHERE pack_nft_id = r.pack_nft_id;
  END LOOP;

  -- (2) Enqueue windows up to the sealed head (minus a margin).
  SELECT * INTO st FROM public.golazos_chain_opens_state WHERE id = 1;
  IF st.head IS NOT NULL AND st.next_lo + 249 <= st.head - v_margin THEN
    WITH w AS (
      SELECT g AS lo, g + 249 AS hi
        FROM generate_series(st.next_lo, least(st.head - v_margin - 249, st.next_lo + (v_max_enq - 1)::bigint * 250), 250) g
    ), ins AS (
      INSERT INTO public.golazos_chain_open_reads (lo, ev, hi)
      SELECT w.lo, 'Opened', w.hi FROM w
      ON CONFLICT (lo, ev) DO NOTHING
      RETURNING lo
    )
    SELECT count(*) INTO v_enqueued FROM ins;
    UPDATE public.golazos_chain_opens_state
       SET next_lo = (SELECT max(lo) + 250 FROM public.golazos_chain_open_reads WHERE ev = 'Opened'),
           updated_at = now()
     WHERE id = 1;
  END IF;

  -- (3) Dispatch: Deposit reads (they finish an open), then pull script reads, then windows newest first.
  FOR r IN
    SELECT 'ev' AS kind, w.lo, w.ev, w.hi, NULL::text AS pack, NULL::text AS owner, NULL::bigint AS block, NULL::text[] AS ids,
           CASE WHEN w.ev = 'Deposit' THEN 0 ELSE 2 END AS pri
      FROM public.golazos_chain_open_reads w WHERE w.status = 'pending'
    UNION ALL
    SELECT 'script', NULL, NULL, NULL, q.pack_nft_id, q.owner, q.block, q.ids, 1
      FROM public.golazos_chain_pull_reads q WHERE q.status = 'pending'
     ORDER BY pri, lo DESC NULLS LAST
     LIMIT v_per_tick
  LOOP
    IF r.kind = 'ev' THEN
      SELECT net.http_get(
        url := v_node || '/v1/events?type=' || v_a || CASE r.ev WHEN 'Deposit' THEN 'Golazos.Deposit' ELSE 'PackNFT.Opened' END
               || '&start_height=' || r.lo || '&end_height=' || r.hi,
        timeout_milliseconds := 30000
      ) INTO v_req;
      UPDATE public.golazos_chain_open_reads
         SET status = 'in_flight', request_id = v_req, dispatched_at = now()
       WHERE lo = r.lo AND ev = r.ev;
    ELSE
      SELECT net.http_post(
        url := v_node || '/v1/scripts?block_height=' || r.block,
        body := jsonb_build_object(
          'script', translate(encode(convert_to(v_src, 'UTF8'), 'base64'), E'\n', ''),
          'arguments', jsonb_build_array(
            translate(encode(convert_to(jsonb_build_object('type', 'Address', 'value', r.owner)::text, 'UTF8'), 'base64'), E'\n', ''),
            translate(encode(convert_to(jsonb_build_object('type', 'Array', 'value',
              (SELECT jsonb_agg(jsonb_build_object('type', 'UInt64', 'value', i)) FROM unnest(r.ids) i))::text, 'UTF8'), 'base64'), E'\n', ''))),
        headers := '{"Content-Type":"application/json"}'::jsonb,
        timeout_milliseconds := 60000
      ) INTO v_req;
      UPDATE public.golazos_chain_pull_reads
         SET status = 'in_flight', request_id = v_req, dispatched_at = now()
       WHERE pack_nft_id = r.pack;
    END IF;
    v_dispatched := v_dispatched + 1;
  END LOOP;

  PERFORM public.log_pipeline_run(
    'golazos-chain-opens', v_started, v_collected, v_written, 0, (v_failed = 0), v_last_error,
    'laliga_golazos', NULL, NULL,
    jsonb_build_object('reads_done', v_done, 'failed', v_failed, 'throttled', v_throttled, 'expired', v_expired,
                       'opened_seen', v_opened, 'opens_written', v_written, 'opens_created', v_created,
                       'pulls_named', v_named, 'opened_without_pulls', v_no_pulls,
                       'enqueued_windows', v_enqueued, 'dispatched', v_dispatched,
                       'next_lo', (SELECT next_lo FROM public.golazos_chain_opens_state WHERE id = 1),
                       'head', (SELECT head FROM public.golazos_chain_opens_state WHERE id = 1),
                       'pending', (SELECT count(*) FROM public.golazos_chain_open_reads WHERE status = 'pending'),
                       'failed_total', (SELECT count(*) FROM public.golazos_chain_open_reads WHERE status = 'failed')));
  RETURN jsonb_build_object('ok', v_failed = 0, 'collected', v_collected, 'reads_done', v_done, 'failed', v_failed,
                            'opened_seen', v_opened, 'opens_written', v_written, 'opens_created', v_created,
                            'pulls_named', v_named, 'enqueued_windows', v_enqueued, 'dispatched', v_dispatched,
                            'last_error', v_last_error);
END;
$function$;
REVOKE EXECUTE ON FUNCTION public.run_golazos_chain_opens_lane() FROM PUBLIC, anon, authenticated;

SELECT cron.schedule('rpc-golazos-chain-opens-lane', '* * * * *', 'SELECT public.run_golazos_chain_opens_lane();');
