-- audit_20261130_ts_sold_floor_clear_full_sweep_hourly_incremental_otherwise
--
-- 2026-11-30 (PT, ~7:40 AM; Claude Code cloud, autonomous pass). IO, measured: a pg_stat_statements diff over 26 min
-- (scratch snapshot audit_20261130_pgss_snap, 7:15 AM PT) put close_sold_topshot_listings_and_floors (pg_cron 825,
-- every 10 min) among the top disk readers: ~50k disk reads per call. Its floor step (2) probes sales (by nft_id, per
-- year partition) and unmapped_sales for EVERY Top Shot edition with a low ask — 14,250 lateral probes, 92,685
-- buffers / 4,959 disk reads / 3.5 s on a run that found 0 sold floors.
--
-- WHAT. The full sweep runs on the :00 tick (one per hour, unchanged logic). The other five ticks restrict step 2 to
-- the editions whose ask NFT had a sale INGESTED in the last 2 h (sales.ingested_at / unmapped_sales.ingested_at, both
-- indexed; sold_at bounded below by the oldest low_ask_confirmed_at, which is exact — a floor clears only on a sale
-- after its confirmation — and prunes the year partitions; WITHOUT that bound the older partitions have no
-- ingested_at index and seq-scan: measured 192,827 disk reads). Same per-edition logic, run on fewer editions:
-- measured 1,528 buffers / 21 ms for the candidate read. Steps 1a/1b/3 unchanged. A sale ingested > 2 h before a tick
-- (i.e. ~11 consecutive failed ticks) is still caught by the next :00 full sweep, so worst-case latency for that corner
-- is 1 h; the normal case stays 10 min. pipeline_runs extra gains floor_mode / floor_candidates.
--
-- Base: live prosrc md5 c805045e00ddabfcfcd75a5077db4fa2 (= 20261126091058's body), asserted.
-- anon-exec: unchanged (close_sold_topshot_listings_and_floors) — CREATE OR REPLACE of an existing fn; ACL preserved, asserted.
-- REVERT: re-apply the function from 20261126091058_audit_20261126_ts_sold_floor_clear_rolled_back_writes_count_zero.sql.

DO $mig$
BEGIN
  IF (SELECT md5(prosrc) FROM pg_proc WHERE oid = 'public.close_sold_topshot_listings_and_floors(integer,integer)'::regprocedure)
     IS DISTINCT FROM 'c805045e00ddabfcfcd75a5077db4fa2' THEN
    RAISE EXCEPTION 'base drifted: close_sold_topshot_listings_and_floors is not the 20261126091058 body';
  END IF;
END
$mig$;

CREATE OR REPLACE FUNCTION public.close_sold_topshot_listings_and_floors(p_backlog_batch integer DEFAULT 10000, p_verify integer DEFAULT 6)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_cid constant uuid := '95f28a17-224a-4025-96ad-adf8a4c63bfd';
  v_started timestamptz := clock_timestamp();
  v_recent int := 0; v_backlog int := 0; v_backlog_scanned int := 0;
  v_found int := 0; v_floor_events int := 0; v_cleared int := 0; v_refilled int := 0; v_dispatched int := 0;
  v_cursor text; v_done timestamptz; v_last text;
  v_err text; r record; v_req bigint;
  -- 2026-11-30: the floor step's FULL sweep (14k per-edition sales probes, ~92k buffers / ~5k disk reads a run) runs on
  -- the :00 tick only; the other five ticks check just the editions whose ask NFT had a sale INGESTED in the last 2 h.
  v_full boolean := extract(minute FROM now()) < 10;
  v_recent_nfts text[];
BEGIN
  BEGIN
    -- 1a. RECENT: every Top Shot sale in the last 24 h closes the seller's earlier open listing of that NFT.
    WITH s AS (
      SELECT x.nft_id, max(x.sold_at) AS sold_at
        FROM public.sales x
       WHERE x.collection_id = v_cid AND x.sold_at > now() - interval '24 hours' AND x.nft_id IS NOT NULL
       GROUP BY x.nft_id
    ), hit AS (
      SELECT ev.uuid, ev.nft_id, ev.listed_at, s.sold_at
        FROM s
        JOIN public.topshot_atlas_market_events ev ON ev.nft_id = s.nft_id
       WHERE ev.product = 'nba' AND ev.kind = 'listing' AND NOT ev.completed
         AND ev.listed_at < s.sold_at
    ), rec AS (
      INSERT INTO public.topshot_sold_listing_closes (uuid, nft_id, listed_at, sold_at, arm)
      SELECT h.uuid, h.nft_id, h.listed_at, h.sold_at, 'recent' FROM hit h
      ON CONFLICT (uuid) DO NOTHING
      RETURNING uuid
    )
    UPDATE public.topshot_atlas_market_events ev SET completed = true
      FROM hit h WHERE ev.uuid = h.uuid AND NOT ev.completed;
    GET DIAGNOSTICS v_recent = ROW_COUNT;

    -- 1b. BACKLOG (one-time): walk open listing events by uuid, p_backlog_batch per tick.
    SELECT backlog_cursor, backlog_done_at INTO v_cursor, v_done FROM public.topshot_sold_listing_close_state WHERE id = 1;
    IF v_done IS NULL AND p_backlog_batch > 0 THEN
      SELECT count(*), max(b.uuid) INTO v_backlog_scanned, v_last
        FROM (SELECT ev.uuid
                FROM public.topshot_atlas_market_events ev
               WHERE (v_cursor IS NULL OR ev.uuid > v_cursor)
                 AND ev.product = 'nba' AND ev.kind = 'listing' AND NOT ev.completed AND ev.nft_id IS NOT NULL
               ORDER BY ev.uuid
               LIMIT p_backlog_batch) b;

      IF v_backlog_scanned > 0 THEN
        WITH batch AS MATERIALIZED (
          SELECT ev.uuid, ev.nft_id, ev.listed_at
            FROM public.topshot_atlas_market_events ev
           WHERE (v_cursor IS NULL OR ev.uuid > v_cursor) AND ev.uuid <= v_last
             AND ev.product = 'nba' AND ev.kind = 'listing' AND NOT ev.completed AND ev.nft_id IS NOT NULL
        ), hit AS (
          SELECT b.uuid, b.nft_id, b.listed_at, x.sold_at
            FROM batch b
           CROSS JOIN LATERAL (
             SELECT s.sold_at FROM public.sales s
              WHERE s.collection_id = v_cid AND s.nft_id = b.nft_id AND s.sold_at > b.listed_at
              ORDER BY s.sold_at DESC LIMIT 1) x
        ), rec AS (
          INSERT INTO public.topshot_sold_listing_closes (uuid, nft_id, listed_at, sold_at, arm)
          SELECT h.uuid, h.nft_id, h.listed_at, h.sold_at, 'backlog' FROM hit h
          ON CONFLICT (uuid) DO NOTHING
          RETURNING uuid
        )
        UPDATE public.topshot_atlas_market_events ev SET completed = true
          FROM hit h WHERE ev.uuid = h.uuid AND NOT ev.completed;
        GET DIAGNOSTICS v_backlog = ROW_COUNT;
      END IF;

      UPDATE public.topshot_sold_listing_close_state
         SET backlog_cursor = COALESCE(v_last, backlog_cursor),
             backlog_done_at = CASE WHEN v_backlog_scanned < p_backlog_batch THEN now() END,
             updated_at = now()
       WHERE id = 1;
    END IF;

    -- 2026-11-30: incremental candidate set. A sale can only clear a floor confirmed BEFORE it, so sold_at is bounded
    -- below by the oldest confirmation (prunes the year partitions to the ones that matter); ingested_at bounds the
    -- window. A 2 h window over a 10-minute tick covers ~11 missed ticks; anything older is caught by the :00 full sweep.
    IF NOT v_full THEN
      SELECT coalesce(array_agg(DISTINCT z.nft_id), '{}') INTO v_recent_nfts FROM (
        SELECT s.nft_id::text AS nft_id FROM public.sales s
         WHERE s.ingested_at > now() - interval '2 hours' AND s.collection_id = v_cid AND s.nft_id IS NOT NULL
           AND s.sold_at > (SELECT min(o.low_ask_confirmed_at) FROM public.edition_offers o
                             WHERE o.collection_id = v_cid AND o.low_ask IS NOT NULL AND o.low_ask_nft_id IS NOT NULL)
        UNION ALL
        SELECT u.nft_id FROM public.unmapped_sales u
         WHERE u.ingested_at > now() - interval '2 hours' AND u.collection_id = v_cid
           AND u.resolved_at IS NULL AND u.nft_id <> '') z;
    END IF;

    -- 2. FLOOR: an ask whose exact NFT sold after the ask was last confirmed is gone. One statement: record the old
    -- values, close the floor listing's own event (so the next ts-listings-atlas-sync cannot re-read it as the floor
    -- while the backlog walk has not reached it), and clear the ask -- all from the same materialised set.
    WITH f AS MATERIALIZED (
      SELECT o.external_id, o.low_ask AS old_low_ask, o.low_ask_serial AS old_low_ask_serial,
             o.low_ask_nft_id AS old_low_ask_nft_id, o.low_ask_confirmed_at AS old_confirmed_at,
             x.sold_at, x.price_usd AS sold_price
        FROM public.edition_offers o
       CROSS JOIN LATERAL (
         SELECT y.sold_at, y.price_usd FROM (
           SELECT s.sold_at, s.price_usd FROM public.sales s
            WHERE s.collection_id = v_cid AND s.nft_id = o.low_ask_nft_id AND s.sold_at > o.low_ask_confirmed_at
           UNION ALL
           -- 2026-11-05: a sale still waiting in unmapped_sales for its edition map is just as sold.
           SELECT u.sold_at, u.price_usd FROM public.unmapped_sales u
            WHERE u.collection_id = v_cid AND u.nft_id = o.low_ask_nft_id AND u.resolved_at IS NULL
              AND u.nft_id <> '' AND u.sold_at > o.low_ask_confirmed_at) y
          ORDER BY y.sold_at DESC LIMIT 1) x
       WHERE o.collection_id = v_cid AND o.low_ask IS NOT NULL AND o.low_ask_nft_id IS NOT NULL
         AND o.low_ask_confirmed_at IS NOT NULL
         AND (v_full OR o.low_ask_nft_id = ANY (v_recent_nfts))
    ), evh AS (
      SELECT ev.uuid, ev.nft_id, ev.listed_at, f.sold_at
        FROM f
        JOIN public.topshot_atlas_market_events ev ON ev.nft_id = f.old_low_ask_nft_id
       WHERE ev.product = 'nba' AND ev.kind = 'listing' AND NOT ev.completed AND ev.listed_at < f.sold_at
    ), evrec AS (
      INSERT INTO public.topshot_sold_listing_closes (uuid, nft_id, listed_at, sold_at, arm)
      SELECT evh.uuid, evh.nft_id, evh.listed_at, evh.sold_at, 'floor' FROM evh
      ON CONFLICT (uuid) DO NOTHING
      RETURNING uuid
    ), evup AS (
      UPDATE public.topshot_atlas_market_events ev SET completed = true
        FROM evh WHERE ev.uuid = evh.uuid AND NOT ev.completed
      RETURNING 1
    ), rec AS (
      INSERT INTO public.topshot_sold_floor_clears (external_id, atlas_edition_id, old_low_ask, old_low_ask_serial,
             old_low_ask_nft_id, old_confirmed_at, sold_at, sold_price_usd)
      SELECT f.external_id, m.atlas_edition_id, f.old_low_ask, f.old_low_ask_serial, f.old_low_ask_nft_id,
             f.old_confirmed_at, f.sold_at, f.sold_price
        FROM f
        LEFT JOIN LATERAL (SELECT mm.atlas_edition_id FROM public.topshot_atlas_edition_map mm
                            WHERE mm.external_id = f.external_id LIMIT 1) m ON true
      RETURNING 1
    ), clr AS (
      UPDATE public.edition_offers o
         SET low_ask = NULL, low_ask_serial = NULL, low_ask_nft_id = NULL, updated_at = now()
        FROM f
       WHERE o.collection_id = v_cid AND o.external_id = f.external_id
         AND o.low_ask_nft_id = f.old_low_ask_nft_id AND o.low_ask IS NOT NULL
      RETURNING 1
    )
    SELECT (SELECT count(*) FROM f), (SELECT count(*) FROM evup), (SELECT count(*) FROM clr)
      INTO v_found, v_floor_events, v_cleared;

    -- 3. RE-VERIFY cleared editions that are still NULL; ones the next sync already refilled need no probe.
    UPDATE public.topshot_sold_floor_clears c SET refilled_before_verify = true
      FROM public.edition_offers o
     WHERE NOT c.refilled_before_verify
       AND (c.verify_dispatched_at IS NULL OR c.verify_attempts < 3)
       AND o.collection_id = v_cid AND o.external_id = c.external_id AND o.low_ask IS NOT NULL;
    GET DIAGNOSTICS v_refilled = ROW_COUNT;

    -- A probe that came back non-200 (Atlas 403 / Cloudflare challenge) or drained with no status is RETRIED, at most
    -- 3 attempts, no sooner than 10 min after the last one (2026-11-04: 12 x 403 + 17 status-less of the first 152).
    FOR r IN
      WITH inflight AS MATERIALIZED (
        SELECT q.error FROM public.topshot_atlas_market_requests q
         WHERE q.drained_at IS NULL AND q.dispatched_at > now() - interval '10 minutes'
      ), cand AS (
        SELECT DISTINCT ON (c.atlas_edition_id) c.id, c.atlas_edition_id, c.cleared_at, c.verify_attempts
          FROM public.topshot_sold_floor_clears c
         WHERE NOT c.refilled_before_verify
           AND c.atlas_edition_id IS NOT NULL AND c.cleared_at > now() - interval '3 days'
           AND (c.verify_dispatched_at IS NULL
                OR (c.verify_attempts < 3
                    AND c.verify_dispatched_at < now() - interval '10 minutes'
                    AND EXISTS (SELECT 1 FROM public.topshot_atlas_market_requests q
                                 WHERE q.request_id = c.verify_request_id AND q.drained_at IS NOT NULL
                                   AND q.status_code IS DISTINCT FROM 200)))
         ORDER BY c.atlas_edition_id, c.cleared_at DESC
      )
      SELECT cand.id, cand.atlas_edition_id
        FROM cand LEFT JOIN inflight i ON i.error = '__edition__' || cand.atlas_edition_id
       WHERE i.error IS NULL
       ORDER BY cand.verify_attempts DESC, cand.cleared_at DESC
       LIMIT GREATEST(p_verify, 0)
    LOOP
      v_req := net.http_post(
        url := 'https://api.production.atlas.dapperlabs.com/public/atlas.v1.MarketplaceService/SearchMarketplaceTransactions',
        body := jsonb_build_object('product', 'nba', 'editionId', r.atlas_edition_id, 'limit', 200),
        headers := public.atlas_market_headers('nba'),
        timeout_milliseconds := 20000);
      INSERT INTO public.topshot_atlas_market_requests (request_id, product, offset_at, error)
      VALUES (v_req, 'nba', -4, '__edition__' || r.atlas_edition_id);
      UPDATE public.topshot_sold_floor_clears
         SET verify_dispatched_at = now(), verify_request_id = v_req, verify_attempts = verify_attempts + 1
       WHERE atlas_edition_id = r.atlas_edition_id AND NOT refilled_before_verify
         AND (verify_dispatched_at IS NULL OR verify_attempts < 3);
      v_dispatched := v_dispatched + 1;
    END LOOP;
  EXCEPTION WHEN query_canceled OR OTHERS THEN
    v_err := left(SQLERRM, 300);
    -- 2026-11-26: the block rolled back, so nothing it counted was written; the reads (floors_found,
    -- backlog_scanned) did happen and are kept.
    v_recent := 0; v_backlog := 0; v_floor_events := 0; v_cleared := 0; v_refilled := 0; v_dispatched := 0;
  END;

  -- bounded after the catch: one upsert, one log row.
  IF v_err IS NULL THEN
    INSERT INTO public.rpc_trust_health_precompute (metric, value, computed_at, duration_ms)
    VALUES ('topshot_sold_floor_asks_found', v_found, now(),
            (extract(epoch from clock_timestamp() - v_started) * 1000)::int)
    ON CONFLICT (metric) DO UPDATE SET value = EXCLUDED.value, computed_at = EXCLUDED.computed_at, duration_ms = EXCLUDED.duration_ms;
  END IF;
  PERFORM public.log_pipeline_run('ts-sold-floor-clear', v_started, v_found, v_cleared + v_recent + v_backlog + v_floor_events, 0,
    v_err IS NULL, v_err, 'nba_top_shot', NULL, NULL,
    jsonb_build_object('via', 'pg_cron', 'floor_mode', CASE WHEN v_full THEN 'full' ELSE 'incremental' END,
      'floor_candidates', CASE WHEN v_full THEN NULL ELSE coalesce(array_length(v_recent_nfts, 1), 0) END,
      'listings_closed_recent', v_recent, 'listings_closed_backlog', v_backlog, 'backlog_scanned', v_backlog_scanned,
      'floors_found', v_found, 'floor_listing_events_closed', v_floor_events, 'floors_cleared', v_cleared, 'refilled_before_verify', v_refilled,
      'verify_dispatched', v_dispatched,
      'duration_ms', (extract(epoch from clock_timestamp() - v_started) * 1000)::int));
  RETURN jsonb_build_object('listings_closed_recent', v_recent, 'listings_closed_backlog', v_backlog,
    'backlog_scanned', v_backlog_scanned, 'floors_found', v_found, 'floor_listing_events_closed', v_floor_events,
    'floors_cleared', v_cleared, 'refilled_before_verify', v_refilled, 'verify_dispatched', v_dispatched, 'error', v_err);
END
$function$;

DO $mig$
BEGIN
  IF has_function_privilege('anon', 'public.close_sold_topshot_listings_and_floors(integer,integer)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.close_sold_topshot_listings_and_floors(integer,integer)', 'EXECUTE') THEN
    RAISE EXCEPTION 'anon/authenticated EXECUTE on close_sold_topshot_listings_and_floors';
  END IF;
END
$mig$;

-- READ BACK 2026-11-30 (production caller, pg_cron 825): 7:50 AM PT tick floor_mode=incremental, 435 candidate NFTs,
-- 15 floors found+cleared, 2,599 ms (the six full ticks before it: 14.9–23.4 s). 8:00 AM PT tick floor_mode=full,
-- 9 found, 26.5 s. EQUIVALENCE on that sample: all 9 floors the full sweep cleared had their sale ingested 7:52–7:58 AM
-- PT (after the 7:50 tick, inside the 2 h window), i.e. the next incremental tick would have caught every one — 0 missed.
-- Live prosrc md5 after apply: 75a8520410e8bea42cc5e3816b2fa7bc (= this file's body).
