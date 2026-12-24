-- audit_20261223: get_set_activity reads a wide set's KEYS before its rows (Candy set pages).
--
-- THE DEFECT. The "Recent sales" panel on a Candy set page with 1,000+ editions timed out at the
-- function's 8 s bound 48 times in the 7 days to 2026-12-23 (Vercel error groups): Palm Garden
-- Inklings 36, 2022 All-Star Tricons 7, The Bat Cowl Collection 5. For a set that wide in a small
-- collection, the 12-06 branch asks for whole rows of the collection's year, newest first, until
-- the window fills, and filters them by edition as it goes. Measured warm 2026-12-23 11:13 PM PT:
--   Palm Garden Inklings (1,029 editions, NO sale in the year): 20,319 table rows visited,
--     12,960 pages, to return nothing. Whole call 26,476 buffers.
--   2022 All-Star Tricons (4,322 editions): 11,284 rows removed by the filter, 8,200 pages, for 20.
-- Cold, those table pages are disk reads, and that is the timeout.
--
-- THE FIX. In that branch only, two steps where there was one:
--   K reads (edition_id, sold_at) for the set's sales in the year, which an index answers without
--     the table (idx_sales_YYYY_candy_edition_serial_sold: 304 buffers, 0 heap fetches, for Palm
--     Garden), and keeps the newest W. OFFSET 0 holds the ORDER BY / LIMIT outside the scan, so the
--     planner costs "this set's keys" and not "the collection, newest first, until W match".
--   R reads whole rows for the editions those keys name, at or above the oldest key.
-- Both run on one snapshot, so R holds every row K saw. Fewer than W keys: R is the set's whole
-- year. W keys: R has at least W rows and every row newer than the cutoff is among them. If R ever
-- comes back shorter than K, the original read runs (check, don't trust). No key at all: [].
-- Everything else in the function is byte-for-byte the 20261214042127 body.
--
-- VERIFIED on production, read-only, 11:16 PM PT 2026-12-23: every set with 1,000+ editions in a
-- collection under 50,000 year sales (4 Candy, 5 Panini), windows 20 / 30 / 100 / 130 / 400 = 45
-- comparisons of the old read against K+R: the same sale times in all 45, the same rows in 44; the
-- one difference is which of two same-instant sales sits on a page edge (the read has no
-- tiebreak, before or after).
-- Pin: supabase/tests/get_set_activity.sql (new). It passes on the old body too: the answer did
-- not change, the cost did. Eleven planted defects: every one that changes the answer fails it,
-- and the three the fallback absorbs pass with it and fail without it.
--
-- anon-exec: unchanged (get_set_activity) — CREATE OR REPLACE of an existing fn; ACL preserved, verified has_function_privilege anon=false, authenticated=false, service_role=true.
--
-- REVERT: re-apply the get_set_activity block of 20261214042127 (md5 473718840f692d99286a9f89dc2aaf6b).

DO $guard$
BEGIN
  IF (SELECT md5(prosrc) FROM pg_proc WHERE oid = 'public.get_set_activity(uuid,text,integer,integer)'::regprocedure)
     IS DISTINCT FROM '473718840f692d99286a9f89dc2aaf6b' THEN
    RAISE EXCEPTION 'base drifted: get_set_activity is not the 20261214042127 body';
  END IF;
END
$guard$;

CREATE OR REPLACE FUNCTION public.get_set_activity(p_collection_id uuid, p_set_slug text, p_limit integer DEFAULT 30, p_offset integer DEFAULT 0)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
 SET statement_timeout TO '8s'
AS $function$
DECLARE
  v_variants    text[];
  v_safe_limit  int := LEAST(GREATEST(COALESCE(p_limit, 30), 1), 100);
  v_safe_offset int := GREATEST(COALESCE(p_offset, 0), 0);
  v_edition_ids uuid[];
  v_n_eds       int;
  v_window      int;
  v_head        sales[];
  v_year_rows   int;
  v_mode        text := 'per_edition';
  v_cand_ids    uuid[];
  v_cutoff      timestamptz;
  v_n_active    int;
  v_floor       timestamptz;
  v_cut2        timestamptz;
  v_a_n         int;
  v_two         sales[];
  result        jsonb;
BEGIN
  SELECT array_agg(DISTINCT set_name) INTO v_variants
  FROM editions
  WHERE collection_id = p_collection_id
    AND set_name IS NOT NULL
    AND regexp_replace(lower(set_name), '[^a-z0-9]+', '-', 'g') = p_set_slug;
  IF v_variants IS NULL THEN RETURN '[]'::jsonb; END IF;

  SELECT array_agg(id) INTO v_edition_ids
  FROM editions
  WHERE collection_id = p_collection_id
    AND set_name = ANY(v_variants);
  IF v_edition_ids IS NULL THEN RETURN '[]'::jsonb; END IF;

  v_n_eds  := COALESCE(array_length(v_edition_ids, 1), 0);
  v_window := v_safe_limit + v_safe_offset;

  IF v_n_eds > 0 AND (v_n_eds::bigint * v_window::bigint) > 2000 THEN
    -- WIDE SET: one bounded pass over the collection's newest 5,000 sales in the
    -- year, keeping this set's rows; stops as soon as the window is full.
    SELECT array_agg(h.s ORDER BY (h.s).sold_at DESC) INTO v_head FROM (
      SELECT p.s
      FROM (
        SELECT s
        FROM sales s
        WHERE s.collection_id = p_collection_id
          AND s.sold_at >= now() - interval '365 days'
        ORDER BY s.sold_at DESC
        LIMIT 5000
      ) p
      WHERE (p.s).edition_id = ANY(v_edition_ids)
      LIMIT v_window
    ) h;

    IF COALESCE(array_length(v_head, 1), 0) >= v_window THEN
      v_mode := 'head';
    ELSE
      -- Did the pass see the collection's whole year? Then its rows are complete.
      SELECT count(*) INTO v_year_rows FROM (
        SELECT 1
        FROM sales s
        WHERE s.collection_id = p_collection_id
          AND s.sold_at >= now() - interval '365 days'
        LIMIT 5000
      ) y;
      IF v_year_rows < 5000 THEN
        v_mode := 'head';
      ELSE
        -- BIG SET in a SMALL-VOLUME collection (2026-12-06): step 1 below probes
        -- every edition (~8 index pages each over three year partitions), 40k+
        -- buffers for Candy's ~5,000-edition sets, 25 s cold. Here the set's own
        -- year rows are few and the collection is the predicate, so ask for them
        -- directly. EXECUTE with the collection as a LITERAL so every call is
        -- planned with it (a generic plan cannot use a per-collection partial
        -- index; the same read planned without one is catastrophic on Top Shot,
        -- 14 s / 46k buffers for metallic-gold-le — hence the volume gate).
        IF v_n_eds > 1000 AND (
             SELECT count(*) FROM (
               SELECT 1 FROM sales s
               WHERE s.collection_id = p_collection_id
                 AND s.sold_at >= now() - interval '365 days'
               LIMIT 50000
             ) z
           ) < 50000 THEN
          -- KEYS FIRST (2026-12-23). The read below this block asks for whole rows
          -- newest-first, so it walks the collection's year in the heap until the
          -- window fills: 20,319 heap rows (12,960 pages) to learn that Palm Garden
          -- Inklings has NO sale in the year, 11,284 to find 2022 All-Star Tricons'
          -- twenty, and past its 8 s bound when those pages are cold (48 timeouts in
          -- 7 days across four Candy sets). Step K reads only (edition_id, sold_at),
          -- which an index can answer without the heap; OFFSET 0 keeps the ORDER BY /
          -- LIMIT out of its plan, so it is costed as "all of this set's year keys"
          -- and not as "the collection, newest first, until 20 match". Step R reads
          -- whole rows for the editions those keys name, at or above the oldest key.
          -- Both carry the collection as a literal and run on one snapshot, so R
          -- holds every row K saw: fewer than W keys means R is the set's whole
          -- year, and W keys means R has at least W rows, every one newer than the
          -- cutoff among them. Check, don't trust: if R comes back shorter than K,
          -- the original read runs.
          EXECUTE format($q$
            SELECT array_agg(DISTINCT k.edition_id), min(k.sold_at), count(*)
            FROM (
              SELECT y.edition_id, y.sold_at
              FROM (
                SELECT s.edition_id, s.sold_at
                FROM sales s
                WHERE s.collection_id = %L::uuid
                  AND s.edition_id = ANY($1)
                  AND s.sold_at >= now() - interval '365 days'
                OFFSET 0
              ) y
              ORDER BY y.sold_at DESC
              LIMIT $2
            ) k
          $q$, p_collection_id)
          INTO v_cand_ids, v_cutoff, v_a_n
          USING v_edition_ids, v_window;

          IF COALESCE(v_a_n, 0) = 0 THEN
            v_head := '{}'::sales[];
          ELSE
            EXECUTE format($q$
              SELECT array_agg(h.s ORDER BY (h.s).sold_at DESC) FROM (
                SELECT r.s
                FROM (
                  SELECT s
                  FROM sales s
                  WHERE s.collection_id = %L::uuid
                    AND s.edition_id = ANY($1)
                    AND s.sold_at >= $2
                  OFFSET 0
                ) r
                ORDER BY (r.s).sold_at DESC
                LIMIT $3
              ) h
            $q$, p_collection_id)
            INTO v_head
            USING v_cand_ids, v_cutoff, v_window;

            IF COALESCE(array_length(v_head, 1), 0) < v_a_n THEN
              EXECUTE format($q$
                SELECT array_agg(h.s ORDER BY (h.s).sold_at DESC) FROM (
                  SELECT s
                  FROM sales s
                  WHERE s.collection_id = %L::uuid
                    AND s.edition_id = ANY($1)
                    AND s.sold_at >= now() - interval '365 days'
                  ORDER BY s.sold_at DESC
                  LIMIT $2
                ) h
              $q$, p_collection_id)
              INTO v_head
              USING v_edition_ids, v_window;
            END IF;
          END IF;
          v_mode := 'head';
        ELSE
          -- Big collection, sparse set. The set's newest W sales can only come
          -- from the W editions whose LATEST sale in the year is newest (an
          -- edition ranked below W has W editions each holding a newer sale).
          -- Step 1 reads each edition's latest sold_at INDEX-ONLY (no heap);
          -- step 2 reads full rows for those editions alone.
          SELECT array_agg(r.id) FILTER (WHERE r.rk <= v_window),
                 min(r.latest)   FILTER (WHERE r.rk <= v_window),
                 count(*)
            INTO v_cand_ids, v_cutoff, v_n_active
          FROM (
            SELECT ed.id, l.sold_at AS latest,
                   rank() OVER (ORDER BY l.sold_at DESC) AS rk
            FROM unnest(v_edition_ids) AS ed(id)
            CROSS JOIN LATERAL (
              SELECT s.sold_at
              FROM sales s
              WHERE s.edition_id = ed.id
                AND s.sold_at >= now() - interval '365 days'
              ORDER BY s.sold_at DESC
              LIMIT 1
            ) l
          ) r;

          SELECT array_agg(h.s ORDER BY (h.s).sold_at DESC) INTO v_head FROM (
            SELECT c.s
            FROM unnest(COALESCE(v_cand_ids, '{}'::uuid[])) AS ed(id)
            CROSS JOIN LATERAL (
              SELECT s
              FROM sales s
              WHERE s.collection_id = p_collection_id
                AND s.edition_id = ed.id
                AND s.sold_at >= now() - interval '365 days'
              ORDER BY s.sold_at DESC
              LIMIT v_window
            ) c
            ORDER BY (c.s).sold_at DESC
            LIMIT v_window
          ) h;

          -- Step 1 has no collection filter (index-only), so it trusts that a
          -- sale's collection matches its edition's. Check, don't trust: when
          -- editions were excluded, the answer is exact only if W rows sit at or
          -- above the cutoff (every excluded row is older). Otherwise take the
          -- full per-edition read.
          IF COALESCE(v_n_active, 0) <= v_window
             OR (SELECT count(*) FROM unnest(v_head) u WHERE u.sold_at >= v_cutoff) >= v_window THEN
            v_mode := 'head';
          ELSE
            v_mode := 'per_edition_year';
          END IF;
        END IF;
      END IF;
    END IF;
  END IF;

  -- PER-EDITION READ, TWO PHASES (2026-12-13). The single-phase read below fetched up
  -- to W full rows per edition (86 editions x 20 = 1,720 heap rows for Level Up) to
  -- keep W; cold, that was 1,428 disk reads and 4.2 s. Step A finds the W-th newest
  -- sold_at from idx_sales_edition (edition_id, sold_at DESC) alone. Step B reads full
  -- rows only at or above that cutoff, collection-scoped. Step A has no collection
  -- filter, so check, don't trust: B is exact when the set has fewer than W sales in
  -- all (the cutoff is then the oldest, so B holds every matching row) or when B
  -- returns at least W rows (every row of the true top W is at or above the cutoff,
  -- and no edition can hold more than W of them). Otherwise the original read runs.
  IF v_mode <> 'head' THEN
    v_floor := CASE WHEN v_mode = 'per_edition_year'
                    THEN now() - interval '365 days'
                    ELSE '-infinity'::timestamptz END;
    SELECT min(a.sold_at), count(*) INTO v_cut2, v_a_n FROM (
      SELECT l.sold_at
      FROM unnest(v_edition_ids) AS ed(id)
      CROSS JOIN LATERAL (
        SELECT s.sold_at
        FROM sales s
        WHERE s.edition_id = ed.id
          AND s.sold_at >= v_floor
        ORDER BY s.sold_at DESC
        LIMIT v_window
      ) l
      ORDER BY l.sold_at DESC
      LIMIT v_window
    ) a;
    IF COALESCE(v_a_n, 0) = 0 THEN
      v_head := '{}'::sales[];
      v_mode := 'head';
    ELSE
      SELECT array_agg(c.s) INTO v_two
      FROM unnest(v_edition_ids) AS ed(id)
      CROSS JOIN LATERAL (
        SELECT s
        FROM sales s
        WHERE s.collection_id = p_collection_id
          AND s.edition_id = ed.id
          AND s.sold_at >= v_cut2
        ORDER BY s.sold_at DESC
        LIMIT v_window
      ) c;
      IF v_a_n < v_window OR COALESCE(array_length(v_two, 1), 0) >= v_window THEN
        v_head := COALESCE(v_two, '{}'::sales[]);
        v_mode := 'head';
      END IF;
    END IF;
  END IF;

  IF v_mode = 'head' THEN
    SELECT COALESCE(jsonb_agg(to_jsonb(t.*)), '[]'::jsonb) INTO result FROM (
      SELECT
        COALESCE(e.external_id, e.id::text) AS route_slug,
        e.player_name,
        e.set_name,
        e.team_name,
        e.play_type,
        e.tier::text                        AS tier,
        e.thumbnail_url,
        e.name                              AS edition_name,
        ts.serial_number,
        ts.price_usd,
        ts.sold_at,
        ts.marketplace
      FROM (
        SELECT u.edition_id, u.serial_number, u.price_usd, u.sold_at, u.marketplace
        FROM unnest(v_head) u
        ORDER BY u.sold_at DESC
        LIMIT v_safe_limit OFFSET v_safe_offset
      ) ts
      JOIN editions e ON e.id = ts.edition_id
      ORDER BY ts.sold_at DESC
    ) t;
  ELSE
    -- NARROW SET, or a WIDE set too sparse for the pass: each edition's own
    -- most-recent window via idx_sales_edition, merged. A wide set keeps the
    -- 365-day floor as an index bound, so it returns what the stream would.
    SELECT COALESCE(jsonb_agg(to_jsonb(t.*)), '[]'::jsonb) INTO result FROM (
      SELECT
        COALESCE(e.external_id, e.id::text) AS route_slug,
        e.player_name,
        e.set_name,
        e.team_name,
        e.play_type,
        e.tier::text                        AS tier,
        e.thumbnail_url,
        e.name                              AS edition_name,
        ts.serial_number,
        ts.price_usd,
        ts.sold_at,
        ts.marketplace
      FROM (
        SELECT cand.edition_id, cand.serial_number, cand.price_usd, cand.sold_at, cand.marketplace
        FROM unnest(v_edition_ids) AS ed(id)
        CROSS JOIN LATERAL (
          SELECT s.edition_id, s.serial_number, s.price_usd, s.sold_at, s.marketplace
          FROM sales s
          WHERE s.collection_id = p_collection_id
            AND s.edition_id = ed.id
            AND s.sold_at >= CASE WHEN v_mode = 'per_edition_year'
                                  THEN now() - interval '365 days'
                                  ELSE '-infinity'::timestamptz END
          ORDER BY s.sold_at DESC
          LIMIT v_window
        ) cand
        ORDER BY cand.sold_at DESC
        LIMIT v_safe_limit OFFSET v_safe_offset
      ) ts
      JOIN editions e ON e.id = ts.edition_id
      ORDER BY ts.sold_at DESC
    ) t;
  END IF;

  RETURN result;
END;
$function$;

DO $post$
BEGIN
  IF (SELECT md5(prosrc) FROM pg_proc WHERE oid = 'public.get_set_activity(uuid,text,integer,integer)'::regprocedure)
     IS DISTINCT FROM 'fe02650b0962a1625aea5ad3c8ed955f' THEN
    RAISE EXCEPTION 'post: get_set_activity is not the body this file carries';
  END IF;
  IF has_function_privilege('anon', 'public.get_set_activity(uuid,text,integer,integer)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.get_set_activity(uuid,text,integer,integer)', 'EXECUTE') THEN
    RAISE EXCEPTION 'post: get_set_activity is executable by anon/authenticated';
  END IF;
END
$post$;
