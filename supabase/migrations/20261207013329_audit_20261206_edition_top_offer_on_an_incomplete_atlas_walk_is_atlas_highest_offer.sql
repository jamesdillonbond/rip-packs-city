-- audit_20261206_edition_top_offer_on_an_incomplete_atlas_walk_is_atlas_highest_offer — 2026-12-06 ~5:35 PM PT (Claude cloud session).
--
-- THE BREACH (inbox 2026-12-07T0106Z, daytime monitor 5:06 PM PT): trust-health offer_edition_gap_max_usd
-- read 74 (breach_at 50) — ONE edition, 53:2453 Anthony Edwards Holo Icon: an open on-chain $80 EDITION
-- offer (127543351511324, since 2026-06-29) against a published highest_offer of $6.
--
-- MEASURED (12-06, ~5:10–5:30 PM PT) — it is the filing's reading 2, a REAL bid the edition surface drops:
--   • chain: DapperOffersV2 getOfferIds() on the buyer holds it; borrowOffer().getDetails() → purchased=false.
--   • Atlas: today's 11:26 AM PT walk of the edition (request 3969277) returned 200 of totalCount 201
--     events, newest first, oldest on the page 07-15; the June $80 offer is row 201. Yet the edition
--     object on EVERY row of that page says highestOfferCents "8000" — Dapper's own top offer is $80.
--   • our row: sync_edition_offers_from_atlas step (b) writes MAX(open offer events seen in 24 h) for
--     every edition verified in 24 h — on an INCOMPLETE walk that is a max over the newest 200 rows, a
--     LOWER BOUND, and it wrote $6. raise_edition_offers_from_chain (hourly) raises it back to $80
--     (the offer is not marketplace-hidden: Atlas carried it until 11-06), so the published top offer
--     flip-flopped. The trust leg caught one side of the flip.
--   • highestOfferCents is the right authority: over the 332 walks still in net._http_response it
--     equalled the page's max open EDITION/PARALLEL offer on 323; the other 9 are offers newer than
--     the walk. It excludes SERIAL offers (53:2453's page held a $149 SERIAL offer; it said 8000).
--
-- THE FIX:
--   1. topshot_atlas_edition_verified.highest_offer_cents — written by atlas_edition_verify_settle from
--      the response it already reads (regex on the first match, near the head of the body).
--   2. step (b): on an INCOMPLETE walk, best = GREATEST(highest_offer_cents, page max). A complete walk
--      is a census and is unchanged; a NULL/0 highest_offer_cents falls back to the page max exactly.
--   3. backfill the column for INCOMPLETE walks whose response is still retained (~6 h). 53:2453's own
--      11:26 AM PT response was purged before this applied, so it gets ONE fresh verify probe through the
--      normal lane after apply (an incomplete edition otherwise waits 30 days for its next walk — #85).
-- No reader changes. v_offer_sanity_flags / the trust leg are untouched — the cause is removed, the
-- metric is not loosened (the filing's instruction).
--
-- anon-exec: unchanged — already EXECUTE postgres + service_role only; CREATE OR REPLACE keeps the ACL (atlas_edition_verify_settle)
-- anon-exec: unchanged — same ACL; the REVOKE restated below is the one 20261001030000 carried (sync_edition_offers_from_atlas)
--
-- Pinned: supabase/tests/sync_edition_offers_from_atlas.sql (verbatim copy re-pointed here + an
-- incomplete-walk block). The settle has no pin of its own.
--
-- REVERT: re-apply the atlas_edition_verify_settle block of 20260914032500 and the
-- sync_edition_offers_from_atlas block of 20261001030000 (the column can stay, unread).

DO $guard$
BEGIN
  IF (SELECT md5(prosrc) FROM pg_proc WHERE proname = 'atlas_edition_verify_settle' AND pronamespace = 'public'::regnamespace) <> 'bffda94e1606bfd6a77f78cd6bf0324d'
  OR (SELECT md5(prosrc) FROM pg_proc WHERE proname = 'sync_edition_offers_from_atlas' AND pronamespace = 'public'::regnamespace) <> 'c2e6612b06d5d7c912a86f1e9ee4b011' THEN
    RAISE EXCEPTION 'base drifted: a live body is not the one this migration was written against';
  END IF;
END $guard$;

-- lock_timeout: the run applied 12-06 ~5:33 PM PT did NOT carry this line (a nullable ADD COLUMN is a
-- catalog-only change; it took its ACCESS EXCLUSIVE lock for milliseconds and succeeded). Added to the
-- file after the lock-taking-DDL guard flagged it, so a re-apply anywhere waits at most 3 s.
SET LOCAL lock_timeout = '3s';
ALTER TABLE public.topshot_atlas_edition_verified ADD COLUMN IF NOT EXISTS highest_offer_cents bigint;
COMMENT ON COLUMN public.topshot_atlas_edition_verified.highest_offer_cents IS
  'Atlas''s edition-level top offer (edition.highestOfferCents) from the verify probe, in cents; excludes SERIAL offers. On an INCOMPLETE walk (total_count > 200) the page holds only the newest 200 events, so this is the only evidence of an older top offer. Read by sync_edition_offers_from_atlas step (b). audit_20261206.';

CREATE OR REPLACE FUNCTION public.atlas_edition_verify_settle()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE q record; v_total int; v_complete boolean; v_settled int := 0; v_closed int := 0; v_n int;
BEGIN
  FOR q IN
    SELECT a.request_id, a.dispatched_at, substr(a.error, length('__edition__') + 1) AS atlas_edition_id, a.rows_upserted,
           (r0.content::jsonb->'pagination'->>'totalCount')::int AS total_count,
           -- 2026-12-06: Atlas's own edition-level top offer, carried on every transaction's
           -- edition object. The FIRST match is enough (all rows are this edition) and sits near
           -- the start of the body, so this is not a second parse of the ~1 MB response.
           substring(r0.content from '"highestOfferCents":"([0-9]+)"')::bigint AS highest_offer_cents
      FROM public.topshot_atlas_market_requests a
      LEFT JOIN net._http_response r0 ON r0.id = a.request_id
     WHERE a.offset_at = -4 AND a.drained_at IS NOT NULL AND a.status_code = 200
       AND a.error LIKE '\_\_edition\_\_%'
     ORDER BY a.dispatched_at
     LIMIT 20
  LOOP
    v_total := q.total_count;
    v_complete := v_total IS NOT NULL AND v_total <= 200;
    IF v_complete THEN
      UPDATE public.topshot_atlas_market_events ev
         SET completed = true
       WHERE ev.product = 'nba' AND ev.atlas_edition_id = q.atlas_edition_id
         AND NOT ev.completed AND ev.last_seen_at < q.dispatched_at;
      GET DIAGNOSTICS v_n = ROW_COUNT;
      v_closed := v_closed + v_n;
    END IF;
    INSERT INTO public.topshot_atlas_edition_verified (atlas_edition_id, verified_at, complete, open_listings, open_offers, total_count, highest_offer_cents)
    VALUES (q.atlas_edition_id, q.dispatched_at, v_complete,
            (SELECT count(*) FROM public.topshot_atlas_market_events e2 WHERE e2.product='nba' AND e2.atlas_edition_id = q.atlas_edition_id AND e2.kind='listing' AND NOT e2.completed),
            (SELECT count(*) FROM public.topshot_atlas_market_events e2 WHERE e2.product='nba' AND e2.atlas_edition_id = q.atlas_edition_id AND e2.kind='offer' AND NOT e2.completed),
            v_total, q.highest_offer_cents)
    ON CONFLICT (atlas_edition_id) DO UPDATE
      SET verified_at = EXCLUDED.verified_at, complete = EXCLUDED.complete,
          open_listings = EXCLUDED.open_listings, open_offers = EXCLUDED.open_offers,
          total_count = EXCLUDED.total_count, highest_offer_cents = EXCLUDED.highest_offer_cents;
    UPDATE public.topshot_atlas_market_requests SET offset_at = -5 WHERE request_id = q.request_id;
    v_settled := v_settled + 1;
  END LOOP;
  RETURN jsonb_build_object('settled', v_settled, 'closed', v_closed);
END $function$;

CREATE OR REPLACE FUNCTION public.sync_edition_offers_from_atlas()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
SET work_mem TO '16MB'
AS $$
DECLARE v_started timestamptz := clock_timestamp(); v_n int; v_undercut int; v_stale int; v_nulled int; v_offers int; v_reconfirmed int;
BEGIN
  -- The floor: lowest open ask per edition. DELTA FIRST — the floor is compared against
  -- edition_offers in one join and only new/changed editions reach ON CONFLICT; the guard on
  -- the conflict arm is unchanged. Inside the tick the floor is read off the open book
  -- sync_ts_listings_from_atlas built (same raw rows — the floor never joined editions — same
  -- extra predicate, same ordering); standalone it reads the base tables as before.
  -- ⛔ AN UNDERCUT 24 h FLOOR IS NOT A FLOOR (2026-09-26). The 24 h window is a RE-OBSERVATION
  -- window, and the firehose only re-reports listings that CHANGE (known-issues #85): a quiet
  -- cheap listing ages out of it while newer, dearer ones stay in. So the 24 h minimum can sit
  -- 100x above the real floor — measured 2026-09-26: 241 of 2,713 floor editions had an older
  -- still-open listing under half their 24 h floor; Tre Jones 124:5108 published "lowest ask
  -- $20.00" over 69 open listings from $0.20 and 14 sales at ~$0.21 in 30 d. The older listing
  -- cannot be confirmed live either, so the honest value is UNKNOWN: when an open (not
  -- completed) listing seen within 30 d is under HALF the 24 h minimum, low_ask is written NULL
  -- (a verified-complete settle or a fresh re-observation restores it). Never the older price —
  -- that would publish an unconfirmed ask as the floor.
  IF to_regclass('pg_temp._open24') IS NOT NULL THEN
    WITH floor24 AS (
      SELECT DISTINCT ON (o.external_id)
             o.external_id, o.atlas_edition_id, o.price_cents, o.serial_number, o.nft_id, o.last_seen_at
        FROM _open24 o
       WHERE o.external_id ~ '^[0-9]+:[0-9]+(::[0-9]+)?$'
       ORDER BY o.external_id, o.price_cents ASC, o.serial_number ASC NULLS LAST
    ), floor AS (
      SELECT f.external_id,
             CASE WHEN u.hit THEN NULL ELSE (f.price_cents::numeric / 100) END AS low_ask,
             CASE WHEN u.hit THEN NULL ELSE f.serial_number END AS serial_number,
             CASE WHEN u.hit THEN NULL ELSE f.nft_id END AS nft_id,
             -- audit_20260930: WHEN this floor listing was last OBSERVED -- the ask's
             -- confirmation time, never the write time (a 23 h-old listing is not news).
             CASE WHEN u.hit THEN NULL ELSE f.last_seen_at END AS seen_at,
             COALESCE(u.hit, false) AS undercut
        FROM floor24 f
        LEFT JOIN LATERAL (
          SELECT true AS hit FROM public.topshot_atlas_market_events ev
           WHERE ev.product = 'nba' AND ev.atlas_edition_id = f.atlas_edition_id
             AND ev.kind = 'listing' AND NOT ev.completed AND ev.nft_id IS NOT NULL
             AND ev.price_cents > 0 AND ev.price_cents < f.price_cents / 2
             AND ev.last_seen_at > now() - interval '30 days'
           LIMIT 1) u ON true
    ), cand AS (
      SELECT f.*
        FROM floor f
        LEFT JOIN public.edition_offers eo
               ON eo.collection_id = '95f28a17-224a-4025-96ad-adf8a4c63bfd' AND eo.external_id = f.external_id
       WHERE (eo.external_id IS NULL AND f.low_ask IS NOT NULL)
          OR (eo.external_id IS NOT NULL
              AND (eo.low_ask IS DISTINCT FROM f.low_ask::numeric
                   OR eo.low_ask_nft_id IS DISTINCT FROM f.nft_id))
    ), up AS (
      INSERT INTO public.edition_offers (collection_id, external_id, low_ask, low_ask_serial, low_ask_nft_id, low_ask_confirmed_at, updated_at)
      SELECT '95f28a17-224a-4025-96ad-adf8a4c63bfd', f.external_id, f.low_ask, f.serial_number, f.nft_id, f.seen_at, now()
        FROM cand f
      ON CONFLICT (collection_id, external_id) DO UPDATE
        SET low_ask = EXCLUDED.low_ask,
            low_ask_serial = EXCLUDED.low_ask_serial,
            low_ask_nft_id = EXCLUDED.low_ask_nft_id,
            low_ask_confirmed_at = EXCLUDED.low_ask_confirmed_at,
            updated_at = now()
        WHERE public.edition_offers.low_ask IS DISTINCT FROM EXCLUDED.low_ask
           OR public.edition_offers.low_ask_nft_id IS DISTINCT FROM EXCLUDED.low_ask_nft_id
      RETURNING (public.edition_offers.low_ask IS NULL) AS nulled
    )
    SELECT count(*), count(*) FILTER (WHERE nulled) INTO v_n, v_undercut FROM up;
  ELSE
    WITH floor24 AS (
      SELECT DISTINCT ON (m.external_id)
             m.external_id, ev.atlas_edition_id, ev.price_cents, ev.serial_number, ev.nft_id, ev.last_seen_at
        FROM public.topshot_atlas_market_events ev
        JOIN public.topshot_atlas_edition_map m ON m.atlas_edition_id = ev.atlas_edition_id
       WHERE ev.product = 'nba' AND ev.kind = 'listing' AND NOT ev.completed
         AND ev.nft_id IS NOT NULL AND ev.price_cents > 0
         AND ev.last_seen_at > now() - interval '24 hours'
         AND m.external_id ~ '^[0-9]+:[0-9]+(::[0-9]+)?$'
       ORDER BY m.external_id, ev.price_cents ASC, ev.serial_number ASC NULLS LAST
    ), floor AS (
      SELECT f.external_id,
             CASE WHEN u.hit THEN NULL ELSE (f.price_cents::numeric / 100) END AS low_ask,
             CASE WHEN u.hit THEN NULL ELSE f.serial_number END AS serial_number,
             CASE WHEN u.hit THEN NULL ELSE f.nft_id END AS nft_id,
             -- audit_20260930: WHEN this floor listing was last OBSERVED -- the ask's
             -- confirmation time, never the write time (a 23 h-old listing is not news).
             CASE WHEN u.hit THEN NULL ELSE f.last_seen_at END AS seen_at,
             COALESCE(u.hit, false) AS undercut
        FROM floor24 f
        LEFT JOIN LATERAL (
          SELECT true AS hit FROM public.topshot_atlas_market_events ev
           WHERE ev.product = 'nba' AND ev.atlas_edition_id = f.atlas_edition_id
             AND ev.kind = 'listing' AND NOT ev.completed AND ev.nft_id IS NOT NULL
             AND ev.price_cents > 0 AND ev.price_cents < f.price_cents / 2
             AND ev.last_seen_at > now() - interval '30 days'
           LIMIT 1) u ON true
    ), cand AS (
      SELECT f.*
        FROM floor f
        LEFT JOIN public.edition_offers eo
               ON eo.collection_id = '95f28a17-224a-4025-96ad-adf8a4c63bfd' AND eo.external_id = f.external_id
       WHERE (eo.external_id IS NULL AND f.low_ask IS NOT NULL)
          OR (eo.external_id IS NOT NULL
              AND (eo.low_ask IS DISTINCT FROM f.low_ask::numeric
                   OR eo.low_ask_nft_id IS DISTINCT FROM f.nft_id))
    ), up AS (
      INSERT INTO public.edition_offers (collection_id, external_id, low_ask, low_ask_serial, low_ask_nft_id, low_ask_confirmed_at, updated_at)
      SELECT '95f28a17-224a-4025-96ad-adf8a4c63bfd', f.external_id, f.low_ask, f.serial_number, f.nft_id, f.seen_at, now()
        FROM cand f
      ON CONFLICT (collection_id, external_id) DO UPDATE
        SET low_ask = EXCLUDED.low_ask,
            low_ask_serial = EXCLUDED.low_ask_serial,
            low_ask_nft_id = EXCLUDED.low_ask_nft_id,
            low_ask_confirmed_at = EXCLUDED.low_ask_confirmed_at,
            updated_at = now()
        WHERE public.edition_offers.low_ask IS DISTINCT FROM EXCLUDED.low_ask
           OR public.edition_offers.low_ask_nft_id IS DISTINCT FROM EXCLUDED.low_ask_nft_id
      RETURNING (public.edition_offers.low_ask IS NULL) AS nulled
    )
    SELECT count(*), count(*) FILTER (WHERE nulled) INTO v_n, v_undercut FROM up;
  END IF;

  -- (a0) The same test on a STORED floor. An edition with no listing re-observed in 24 h never
  -- reaches the upsert above (Atlas is not a census), so its old floor stood however far an open
  -- listing had undercut it — measured 2026-09-26 after the step above shipped: 996 stored floors
  -- under an open listing below half (158 below a tenth), Tre Jones 124:5108 among them. Same rule:
  -- NULL (unknown), never the older price. Per-row LATERAL ... LIMIT 1 on idx_tame_open_by_edition
  -- (~120 ms / 42k hit buffers on prod); an EXISTS here hash-semi-joins 411k events (15 s).
  WITH hit AS (
    SELECT DISTINCT eo.external_id
      FROM public.edition_offers eo
      JOIN public.topshot_atlas_edition_map m ON m.external_id = eo.external_id
     CROSS JOIN LATERAL (
       SELECT 1 FROM public.topshot_atlas_market_events ev
        WHERE ev.product = 'nba' AND ev.atlas_edition_id = m.atlas_edition_id
          AND ev.kind = 'listing' AND NOT ev.completed AND ev.nft_id IS NOT NULL
          AND ev.price_cents > 0 AND ev.price_cents < (eo.low_ask * 100)::bigint / 2
          AND ev.last_seen_at > now() - interval '30 days'
        LIMIT 1) u
     WHERE eo.collection_id = '95f28a17-224a-4025-96ad-adf8a4c63bfd' AND eo.low_ask IS NOT NULL
  ), stale AS (
    UPDATE public.edition_offers eo
       SET low_ask = NULL, low_ask_serial = NULL, low_ask_nft_id = NULL, updated_at = now()
      FROM hit h
     WHERE eo.collection_id = '95f28a17-224a-4025-96ad-adf8a4c63bfd' AND eo.external_id = h.external_id
       AND eo.low_ask IS NOT NULL
    RETURNING 1
  )
  SELECT count(*) INTO v_stale FROM stale;

  -- (a) evidence-based NULL: verified COMPLETE within 24 h, and no open listing remains.
  WITH gone AS (
    SELECT m.external_id
      FROM public.topshot_atlas_edition_verified v
      JOIN public.topshot_atlas_edition_map m ON m.atlas_edition_id = v.atlas_edition_id
     WHERE v.complete AND v.verified_at > now() - interval '24 hours'
       AND NOT EXISTS (SELECT 1 FROM public.topshot_atlas_market_events ev
                        WHERE ev.product = 'nba' AND ev.atlas_edition_id = v.atlas_edition_id
                          AND ev.kind = 'listing' AND NOT ev.completed AND ev.price_cents > 0)
  ), nulled AS (
    UPDATE public.edition_offers eo
       SET low_ask = NULL, low_ask_serial = NULL, low_ask_nft_id = NULL, updated_at = now()
      FROM gone g
     WHERE eo.collection_id = '95f28a17-224a-4025-96ad-adf8a4c63bfd' AND eo.external_id = g.external_id
       AND eo.low_ask IS NOT NULL
    RETURNING 1
  )
  SELECT count(*) INTO v_nulled FROM nulled;

  -- (a1) audit_20260930: RE-CONFIRMATION. The upsert above writes only a CHANGED floor, so an
  -- ask Atlas re-observed unchanged kept its old stamp, and the alert gate and every "ask seen
  -- Nh ago" read the age of the last CHANGE. When the exact floor listing (same nft, same price,
  -- still open) has been seen since the stored confirmation, move the confirmation forward to
  -- that observation. Reads a 30-min slice of idx_tame_open_listing_by_seen; a tick that misses
  -- a re-observation leaves the stamp OLDER (fail-closed), never newer.
  WITH seen AS (
    SELECT ev.nft_id, ev.price_cents, max(ev.last_seen_at) AS seen_at
      FROM public.topshot_atlas_market_events ev
     WHERE ev.product = 'nba' AND ev.kind = 'listing' AND NOT ev.completed AND ev.nft_id IS NOT NULL
       AND ev.last_seen_at > now() - interval '30 minutes'
     GROUP BY ev.nft_id, ev.price_cents
  ), re AS (
    UPDATE public.edition_offers eo
       SET low_ask_confirmed_at = s.seen_at
      FROM seen s
     WHERE eo.collection_id = '95f28a17-224a-4025-96ad-adf8a4c63bfd'
       AND eo.low_ask IS NOT NULL
       AND eo.low_ask_nft_id = s.nft_id
       AND (eo.low_ask * 100)::bigint = s.price_cents
       AND (eo.low_ask_confirmed_at IS NULL OR eo.low_ask_confirmed_at < s.seen_at)
    RETURNING 1
  )
  SELECT count(*) INTO v_reconfirmed FROM re;

  -- (b) highest_offer for editions verified within 24 h: MAX open EDITION/PARALLEL offer, else NULL
  --     when the verification was complete. Serial offers are not an edition's offer.
  --     ⛔ AN INCOMPLETE WALK'S PAGE MAX IS A LOWER BOUND, NOT THE MAX (2026-12-06). The probe reads
  --     the NEWEST 200 events; an edition with more (10,235 of 15,179 verified) never returns its
  --     older offers, so the page max published a $6 bid over a live $80 one on 53:2453 (Atlas's own
  --     edition object said highestOfferCents 8000; the June offer was row 201). The hourly chain
  --     raise put $80 back and this step took it down again. On an incomplete walk the settle's
  --     highest_offer_cents (Atlas's edition-level top offer) is the floor of the answer; GREATEST
  --     keeps a newer offer seen since the walk. A complete walk is a census and is unchanged.
  WITH ver AS (
    SELECT m.external_id, v.complete,
           GREATEST(CASE WHEN v.complete IS NOT TRUE AND v.highest_offer_cents > 0 THEN v.highest_offer_cents END,
           (SELECT max(ev.price_cents) FROM public.topshot_atlas_market_events ev
             WHERE ev.product = 'nba' AND ev.atlas_edition_id = v.atlas_edition_id AND ev.kind = 'offer'
               AND NOT ev.completed AND ev.offer_type IN ('EDITION', 'PARALLEL') AND ev.price_cents > 0
               AND ev.last_seen_at > now() - interval '24 hours')) AS best_cents
      FROM public.topshot_atlas_edition_verified v
      JOIN public.topshot_atlas_edition_map m ON m.atlas_edition_id = v.atlas_edition_id
     WHERE v.verified_at > now() - interval '24 hours'
       AND m.external_id ~ '^[0-9]+:[0-9]+(::[0-9]+)?$'
  ), off AS (
    INSERT INTO public.edition_offers (collection_id, external_id, highest_offer, updated_at)
    SELECT '95f28a17-224a-4025-96ad-adf8a4c63bfd', ver.external_id, ver.best_cents::numeric / 100, now()
      FROM ver
     WHERE ver.best_cents IS NOT NULL
    ON CONFLICT (collection_id, external_id) DO UPDATE
      SET highest_offer = EXCLUDED.highest_offer, updated_at = now()
      WHERE public.edition_offers.highest_offer IS DISTINCT FROM EXCLUDED.highest_offer
    RETURNING 1
  ), off_null AS (
    UPDATE public.edition_offers eo
       SET highest_offer = NULL, updated_at = now()
      FROM ver
     WHERE eo.collection_id = '95f28a17-224a-4025-96ad-adf8a4c63bfd' AND eo.external_id = ver.external_id
       AND ver.complete AND ver.best_cents IS NULL AND eo.highest_offer IS NOT NULL
    RETURNING 1
  )
  SELECT (SELECT count(*) FROM off) + (SELECT count(*) FROM off_null) INTO v_offers;

  RETURN jsonb_build_object('rows', v_n, 'undercut_nulled', v_undercut, 'stale_undercut_nulled', v_stale, 'nulled', v_nulled, 'offers', v_offers, 'reconfirmed', v_reconfirmed,
                            'duration_ms', (extract(epoch from clock_timestamp() - v_started) * 1000)::int);
END $$;
REVOKE ALL ON FUNCTION public.sync_edition_offers_from_atlas() FROM PUBLIC, anon, authenticated;

-- 3. backfill: incomplete walks only (the only rows step (b) reads it for), regex per joined row.
UPDATE public.topshot_atlas_edition_verified v
   SET highest_offer_cents = substring(r.content from '"highestOfferCents":"([0-9]+)"')::bigint
  FROM public.topshot_atlas_market_requests a
  JOIN net._http_response r ON r.id = a.request_id
 WHERE a.error LIKE '\_\_edition\_\_%' AND a.status_code = 200 AND a.offset_at = -5
   AND v.atlas_edition_id = substr(a.error, 12) AND v.verified_at = a.dispatched_at
   AND v.complete IS FALSE AND v.highest_offer_cents IS NULL;

DO $post$
BEGIN
  IF (SELECT md5(prosrc) FROM pg_proc WHERE proname = 'sync_edition_offers_from_atlas' AND pronamespace = 'public'::regnamespace) <> 'ffac940d232167d7bfa561aea601fef9'
  OR (SELECT md5(prosrc) FROM pg_proc WHERE proname = 'atlas_edition_verify_settle' AND pronamespace = 'public'::regnamespace) <> 'bfbc489bfd9bf67d9b28d955432c8263' THEN
    RAISE EXCEPTION 'post: a live body is not the one this file carries';
  END IF;
  IF has_function_privilege('anon', 'public.sync_edition_offers_from_atlas()', 'EXECUTE')
  OR has_function_privilege('anon', 'public.atlas_edition_verify_settle()', 'EXECUTE') THEN
    RAISE EXCEPTION 'post: anon can execute';
  END IF;
END $post$;
