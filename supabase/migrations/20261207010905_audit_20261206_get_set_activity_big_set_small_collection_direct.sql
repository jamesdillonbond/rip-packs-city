-- 2026-12-06 (PT) — Candy set pages' Recent Sales panel timed out (Vercel
-- `[entity-section] set activity get_set_activity … statement timeout`; 4 of the 12
-- in the 24 h to 5 PM PT 12-06 were /candy-mlb/set/the-bat-cowl-collection, more on
-- 2022-all-star-tricons, palm-garden-inklings, 2021-all-star-icons). Candy sets are
-- WIDE (up to 4,977 editions per slug) in a collection whose year holds 19,714
-- sales, so the 5,000-sale head pass rarely fills the window and the sparse path's
-- step 1 probes every edition across three year partitions: bat-cowl measured
-- 51,206 buffers / 322 ms warm and 25.1 s COLD (7,220 reads at ~3.4 ms) against the
-- function's 8 s statement_timeout — for 89 sales.
--
-- FIX: on that branch only, when the set has > 1,000 editions AND the collection
-- has < 50,000 sales in the year, read the set's newest W year-sales directly:
--   collection_id = <literal> AND edition_id = ANY(ids) AND sold_at >= now()-365d
--   ORDER BY sold_at DESC LIMIT W
-- via EXECUTE with the collection as a LITERAL, so each call is planned with it
-- and Candy's partial index `idx_sales_2026_candy_edition_serial_sold` applies
-- (measured: 1,083 buffers / 9 ms for bat-cowl). This is exactly the head pass's
-- answer (the set's newest W sales in the year), so v_mode = 'head'.
-- ⛔ The volume gate is load-bearing: the same read planned for Top Shot
-- (metallic-gold-le, 1,023 editions) took 14.0 s / 46,712 buffers. Today only Candy
-- passes it (Top Shot and All Day ≥ 50,000; Panini has 0 rows in `sales`, so it
-- answers on the v_year_rows < 5,000 branch before this one). Every other path is
-- unchanged.
--
-- PROVED before shipping (pg_temp copy vs the live body, 12-06 ~5:05 PM PT): every
-- Candy set slug with > 1,000 editions (2022-all-star-tricons, 2022-leadoff-icons,
-- palm-garden-inklings, the-bat-cowl-collection) × (30,0),(10,15) = 8 calls, all
-- byte-identical jsonb. No other collection reaches the new branch.
--
-- MEASURED AFTER APPLY (12-06 ~5:08 PM PT, warm): bat-cowl 51,206 → 18,448 buffers,
-- 322 → 143 ms; most of what remains is the unchanged 5,000-sale head pass. Live
-- prosrc md5 after apply = 658d1046ebe9aba6be0f737f4b88640e (this file's body).
--
-- Revert: re-apply the function block of
-- 20261115040451_audit_20261114_get_set_activity_sparse_wide_top_w_editions.sql
-- (same signature, CREATE OR REPLACE; its body md5 = f4ee01774c80cbc8276282dec7e38a7e).

DO $$
DECLARE v text;
BEGIN
  SELECT md5(prosrc) INTO v FROM pg_proc WHERE oid = 'public.get_set_activity(uuid,text,integer,integer)'::regprocedure;
  IF v IS DISTINCT FROM 'f4ee01774c80cbc8276282dec7e38a7e' THEN
    RAISE EXCEPTION 'get_set_activity live body md5 % is not the 11-14 base — another session changed it; rebase first', v;
  END IF;
END $$;

-- anon-exec: intentional — get_set_activity is service_role-only (REVOKEd from PUBLIC, anon, authenticated below), read server-side by the set page exactly like get_team_activity, its sibling.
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

REVOKE ALL ON FUNCTION public.get_set_activity(uuid, text, integer, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_set_activity(uuid, text, integer, integer) TO service_role;

-- Post-conditions: the Candy set this fixes answers a full window, the 11-14 Top
-- Shot sets still do, and the privileges held.
DO $$
DECLARE v jsonb;
BEGIN
  SELECT public.get_set_activity('209ade70-32c5-4470-bc7c-4793d660f713'::uuid, 'the-bat-cowl-collection', 30, 0) INTO v;
  IF jsonb_typeof(v) <> 'array' OR jsonb_array_length(v) <> 30 THEN RAISE EXCEPTION 'get_set_activity the-bat-cowl-collection did not return 30 rows'; END IF;
  SELECT public.get_set_activity('95f28a17-224a-4025-96ad-adf8a4c63bfd'::uuid, 'base-set', 5, 0) INTO v;
  IF jsonb_typeof(v) <> 'array' OR jsonb_array_length(v) <> 5 THEN RAISE EXCEPTION 'get_set_activity base-set did not return 5 rows'; END IF;
  SELECT public.get_set_activity('95f28a17-224a-4025-96ad-adf8a4c63bfd'::uuid, 'holo-icon', 30, 0) INTO v;
  IF jsonb_typeof(v) <> 'array' OR jsonb_array_length(v) <> 30 THEN RAISE EXCEPTION 'get_set_activity holo-icon did not return 30 rows'; END IF;
  IF has_function_privilege('anon', 'public.get_set_activity(uuid,text,integer,integer)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.get_set_activity(uuid,text,integer,integer)', 'EXECUTE') THEN
    RAISE EXCEPTION 'get_set_activity is executable by anon/authenticated';
  END IF;
END $$;
