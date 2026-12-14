-- audit_20261213_set_activity_two_phase_per_edition_read — 2026-12-13 ~8:20 PM PT (Cowork cloud, autonomous pass).
--
-- THE DEFECT (#266 tail): set pages' Recent Sales panel timed out at its 8 s statement_timeout on cold sets
-- (24 Vercel error groups in 24 h, e.g. Top Shot level-up, run-it-back-origins, the-champion-s-path-2024; All Day
-- launch-codes, move-the-chains). The per-edition branch read up to W full rows per edition across all history to
-- keep W: Level Up (86 editions) fetched 1,258 heap rows for 20, 1,428 cold disk reads, 4.2 s; Run It Back Origins'
-- per-edition read fetched 2,733 heap rows, 2,801 disk reads, 2.3 s of IO. The #266 last-good cache (12-07) fired
-- 0 times in the 23 h to 8:40 PM PT 12-13 (6 readers got "couldn't load"), so the failing reads are cold long-tail
-- sets the cache never held — the read itself is the lever.
--
-- THE FIX: before the per-edition output, two phases. Step A takes the W-th newest sold_at from
-- idx_sales_edition (edition_id, sold_at DESC) index-only. Step B reads full rows only at or above that cutoff,
-- collection-scoped (~W heap rows). Exact when the set has fewer than W sales in all, or when B returns >= W rows;
-- otherwise the original per-edition read runs unchanged. Head-mode paths and both output branches are untouched.
--
-- VERIFIED on prod via a scratch twin (zz_probe_get_set_activity; its DROP was held for operator confirmation at 8:24 PM PT, see the ledger): 1,372 sets (all Top Shot 199,
-- All Day 143, Golazos 23, UFC 471, Candy 385; Panini 151-set hash sample), W=20 at offsets 0 and 20 = 2,744 page
-- comparisons, 0 differences other than which rows of a same-millisecond tie block sit at a page edge (the live
-- function has no tiebreak; filed separately). Comparator caught three planted defects (price, substituted row,
-- missing row). Warm buffers, Run It Back Origins: old per-edition read 5,826 (2,801 from disk) vs new A+B
-- 5,038 all index hits, heap rows 2,733 -> 20.
--
-- anon-exec: intentional — get_set_activity stays service_role-only; CREATE OR REPLACE keeps the ACL (get_set_activity)
--
-- REVERT: re-apply the get_set_activity block of 20261207030826 (md5 5b5fe35dcc295b93df21d0a6b841f2a4).

DO $guard$
BEGIN
  IF (SELECT md5(prosrc) FROM pg_proc WHERE oid = 'public.get_set_activity(uuid,text,integer,integer)'::regprocedure)
     IS DISTINCT FROM '5b5fe35dcc295b93df21d0a6b841f2a4' THEN
    RAISE EXCEPTION 'base drifted: get_set_activity is not the 20261207030826 body';
  END IF;
END
$guard$;

SET LOCAL lock_timeout = '3s';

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
     IS DISTINCT FROM '473718840f692d99286a9f89dc2aaf6b' THEN
    RAISE EXCEPTION 'post: get_set_activity is not the body this file carries';
  END IF;
  IF has_function_privilege('anon', 'public.get_set_activity(uuid,text,integer,integer)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.get_set_activity(uuid,text,integer,integer)', 'EXECUTE') THEN
    RAISE EXCEPTION 'post: get_set_activity is executable by anon/authenticated';
  END IF;
END
$post$;
