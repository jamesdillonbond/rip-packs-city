-- DB invariant: public.get_team_sets + public.get_team_activity — the Pinnacle
-- branch (a franchise page's Sets and Recent activity). Added 2026-09-26: both
-- read only `editions`, which holds no Pinnacle rows, so both sections were
-- hidden on every franchise page. Claims:
--
--   1. Sets: the franchise's catalog pins (™ stripped, every franchise a pin
--      names) grouped by trimmed set name/slug; editions = pins; cheapest
--      entry = min(floor, else FMV) over priced pins; owned = pins held (by
--      render_id), NULL without a wallet.
--   2. Activity: sales of those pins by render_id, newest first, routed to the
--      pin; both the narrow (per-pin window) and the wide (newest-first walk)
--      lanes return the same rows; limit/offset apply.
--   3. Another franchise's sales never appear; an unknown slug is [].
--
-- The function DDL below is VERBATIM from the committed migration
-- (get_team_activity: supabase/migrations/20261224055406_audit_20261223_get_team_activity_recent_window_two_stages.sql, re-pinned twice on 2026-12-23:
-- the recent-first probe, then the last 60 days in two stages; get_team_checklist / get_team_top_editions / get_series_editions:
-- supabase/migrations/20260929055624_audit_20260928_pinnacle_tiles_named_by_pin.sql; the rest:)
-- (supabase/migrations/20260926213521_audit_20260926_pinnacle_franchise_pages_show_sets_and_recent_sales.sql).
-- __tests__/db-invariants-drift-guard.test.ts fails CI on drift.
--
-- Re-pinned 2026-10-25 to 20261025235754_audit_20261025_recent_low_totals_ignore_an_ask_far_above_fmv_c.sql (cheapest entry calls recent_low_usd; get_team_activity unchanged).
--
-- Runs inside a rolled-back transaction so it leaves no residue.

BEGIN;

CREATE TABLE public.pinnacle_catalog (
  render_id text PRIMARY KEY, franchises text[], characters text[], set_name text,
  variant text, thumbnail_url text, fmv_usd numeric, floor_ask numeric, character_name text);
CREATE TABLE public.wallet_moments_cache (
  wallet_address text, collection_id uuid, edition_key text, render_id text);
CREATE TABLE public.pinnacle_sales (
  id bigserial PRIMARY KEY, render_id text, serial_number int, sale_price_usd numeric, sold_at timestamptz);

-- recent_low_usd: VERBATIM from supabase/migrations/20261025221903_audit_20261025_recent_low_totals_ignore_an_ask_far_above_fmv_a.sql (pinned by the drift guard).
CREATE OR REPLACE FUNCTION public.recent_low_usd(p_floor numeric, p_fmv numeric)
 RETURNS numeric
 LANGUAGE sql
 IMMUTABLE PARALLEL SAFE
AS $function$
  SELECT CASE
           WHEN p_floor > 0 AND (p_fmv IS NULL OR p_fmv <= 0 OR p_floor <= 3 * p_fmv) THEN p_floor
         END
$function$;
CREATE OR REPLACE FUNCTION public.get_team_sets(p_collection_id uuid, p_team_slug text, p_wallet text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
 SET statement_timeout TO '8s'
AS $function$
DECLARE
  v_variants text[];
  result     jsonb;
BEGIN
  -- 2026-09-26: Disney Pinnacle has no `editions` rows, so this section read
  -- [] and the franchise page hid it. Its sets come from the render catalog:
  -- the pins get_team_top_editions lists (each pin's Franchises trait, ™/®/©
  -- stripped), grouped by the trimmed set name — the slug the set pages
  -- resolve — with ownership by the pin a wallet holds (render_id).
  IF p_collection_id = '7dd9dd11-e8b6-45c4-ac99-71331f959714'::uuid THEN
    SELECT array_agg(DISTINCT f.name) INTO v_variants
    FROM pinnacle_catalog pc
    CROSS JOIN LATERAL unnest(pc.franchises) AS u(fr)
    CROSS JOIN LATERAL (SELECT btrim(regexp_replace(u.fr, '[™®©]', '', 'g')) AS name) f
    WHERE f.name <> ''
      AND regexp_replace(lower(f.name), '[^a-z0-9]+', '-', 'g') = p_team_slug;
    IF v_variants IS NULL THEN RETURN '[]'::jsonb; END IF;

    WITH owned AS (
      SELECT DISTINCT w.render_id AS rid
      FROM wallet_moments_cache w
      WHERE p_wallet IS NOT NULL
        AND w.wallet_address = p_wallet
        AND w.collection_id = p_collection_id
        AND w.render_id IS NOT NULL
    ),
    te AS (
      SELECT
        btrim(pc.set_name) AS set_name,
        regexp_replace(lower(btrim(pc.set_name)), '[^a-z0-9]+', '-', 'g') AS set_slug,
        pc.fmv_usd,
        pc.floor_ask AS floor_price_usd,
        (o.rid IS NOT NULL) AS owned
      FROM pinnacle_catalog pc
      LEFT JOIN owned o ON o.rid = pc.render_id
      WHERE EXISTS (
          SELECT 1 FROM unnest(pc.franchises) AS u(fr)
          WHERE btrim(regexp_replace(u.fr, '[™®©]', '', 'g')) = ANY (v_variants))
        AND pc.set_name IS NOT NULL
        AND btrim(pc.set_name) <> ''
    )
    SELECT COALESCE(jsonb_agg(to_jsonb(g.*) ORDER BY g.editions DESC, g.set_name), '[]'::jsonb) INTO result FROM (
      SELECT
        te.set_slug,
        MIN(te.set_name) AS set_name,
        COUNT(*) AS editions,
        MIN(COALESCE(te.floor_price_usd, te.fmv_usd)) FILTER (WHERE COALESCE(te.floor_price_usd, te.fmv_usd) > 0) AS cheapest_entry_usd,
        CASE WHEN p_wallet IS NULL THEN NULL ELSE COUNT(*) FILTER (WHERE te.owned) END AS owned
      FROM te
      GROUP BY te.set_slug
    ) g;
    RETURN result;
  END IF;

  SELECT array_agg(DISTINCT team_name) INTO v_variants
  FROM editions
  WHERE collection_id = p_collection_id
    AND team_name IS NOT NULL
    AND regexp_replace(lower(trim(team_name)), '[^a-z0-9]+', '-', 'g') = ANY (ARRAY(SELECT unnest(public.team_franchise_slugs(p_collection_id, p_team_slug))));  -- 2026-09-25 (batch 62): the whole franchise, historic labels included; ARRAY(SELECT …) is an InitPlan (the helper runs once)
  IF v_variants IS NULL THEN RETURN '[]'::jsonb; END IF;

  WITH owned_keys AS (
    SELECT w.edition_key AS ek
    FROM wallet_moments_cache w
    WHERE p_wallet IS NOT NULL
      AND w.wallet_address = p_wallet
      AND w.collection_id = p_collection_id
    GROUP BY w.edition_key
  ),
  te AS (
    SELECT
      e.external_id,
      e.set_name,
      regexp_replace(lower(e.set_name), '[^a-z0-9]+', '-', 'g') AS set_slug,
      fmv.fmv_usd,
      fmv.floor_price_usd,
      (ok.ek IS NOT NULL) AS owned
    FROM editions e
    LEFT JOIN LATERAL (
      SELECT fmv_usd, floor_price_usd FROM fmv_snapshots
      WHERE edition_id = e.id ORDER BY computed_at DESC LIMIT 1
    ) fmv ON true
    LEFT JOIN owned_keys ok ON ok.ek = e.external_id
    WHERE e.collection_id = p_collection_id
      AND e.team_name = ANY(v_variants)
      AND e.set_name IS NOT NULL
      AND e.thumbnail_url IS NOT NULL
  )
  SELECT COALESCE(jsonb_agg(to_jsonb(g.*) ORDER BY g.editions DESC, g.set_name), '[]'::jsonb) INTO result FROM (
    SELECT
      te.set_slug,
      MIN(te.set_name) AS set_name,
      COUNT(*) AS editions,
      MIN(COALESCE(public.recent_low_usd(te.floor_price_usd, te.fmv_usd), te.fmv_usd)) FILTER (WHERE COALESCE(public.recent_low_usd(te.floor_price_usd, te.fmv_usd), te.fmv_usd) > 0) AS cheapest_entry_usd,
      CASE WHEN p_wallet IS NULL THEN NULL ELSE COUNT(*) FILTER (WHERE te.owned) END AS owned
    FROM te
    GROUP BY te.set_slug
  ) g;

  RETURN result;
END;
$function$;
CREATE OR REPLACE FUNCTION public.get_team_activity(p_collection_id uuid, p_team_slug text, p_limit integer DEFAULT 30, p_offset integer DEFAULT 0)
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
  v_found       int;
  v_since       timestamptz := now() - interval '60 days';
  result        jsonb;
BEGIN
  -- 2026-09-26: Disney Pinnacle has no `editions` rows, so this section read
  -- [] and the franchise page hid it. Its sales are pinnacle_sales of the
  -- franchise's catalog pins (each pin's Franchises trait, ™/®/© stripped) by
  -- render_id, newest first. Same two shapes as the Top Shot lanes below: a
  -- per-pin window on idx_pinnacle_sales_render_id for a narrow franchise, a
  -- newest-first walk for a wide one (measured: Moana 4 pins 779 buffers,
  -- Star Wars 723 pins 719 buffers).
  IF p_collection_id = '7dd9dd11-e8b6-45c4-ac99-71331f959714'::uuid THEN
    DECLARE
      v_render_ids text[];
    BEGIN
      SELECT array_agg(DISTINCT f.name) INTO v_variants
      FROM pinnacle_catalog pc
      CROSS JOIN LATERAL unnest(pc.franchises) AS u(fr)
      CROSS JOIN LATERAL (SELECT btrim(regexp_replace(u.fr, '[™®©]', '', 'g')) AS name) f
      WHERE f.name <> ''
        AND regexp_replace(lower(f.name), '[^a-z0-9]+', '-', 'g') = p_team_slug;
      IF v_variants IS NULL THEN RETURN '[]'::jsonb; END IF;

      SELECT array_agg(pc.render_id) INTO v_render_ids
      FROM pinnacle_catalog pc
      WHERE EXISTS (
            SELECT 1 FROM unnest(pc.franchises) AS u(fr)
            WHERE btrim(regexp_replace(u.fr, '[™®©]', '', 'g')) = ANY (v_variants));
      IF v_render_ids IS NULL THEN RETURN '[]'::jsonb; END IF;

      v_window := v_safe_limit + v_safe_offset;

      SELECT COALESCE(jsonb_agg(to_jsonb(t.*)), '[]'::jsonb) INTO result FROM (
        SELECT
          pc.render_id                        AS route_slug,
          btrim(pc.characters[1])             AS player_name,
          btrim(pc.character_name)            AS pin_name,
          btrim(pc.set_name)                  AS set_name,
          v_variants[1]                       AS team_name,
          NULL::text                          AS play_type,
          pc.variant                          AS tier,
          pc.thumbnail_url,
          ts.serial_number,
          ts.price_usd,
          ts.sold_at,
          ts.marketplace
        FROM (
          SELECT cand.render_id, cand.serial_number, cand.price_usd, cand.sold_at, cand.marketplace, cand.id
          FROM (
            SELECT s.render_id, s.serial_number, s.price_usd, s.sold_at, s.marketplace, s.id
            FROM unnest(v_render_ids) AS r(id)
            CROSS JOIN LATERAL (
              SELECT ps.render_id, ps.serial_number, ps.sale_price_usd AS price_usd, ps.sold_at,
                     NULL::text AS marketplace, ps.id
              FROM pinnacle_sales ps
              WHERE ps.render_id = r.id
              ORDER BY ps.sold_at DESC NULLS LAST, ps.id DESC
              LIMIT v_window
            ) s
            WHERE array_length(v_render_ids, 1)::bigint * v_window::bigint <= 2000
            UNION ALL
            SELECT ps.render_id, ps.serial_number, ps.sale_price_usd, ps.sold_at, NULL::text, ps.id
            FROM (
              SELECT ps0.* FROM pinnacle_sales ps0
              WHERE array_length(v_render_ids, 1)::bigint * v_window::bigint > 2000
                AND ps0.render_id = ANY (v_render_ids)
              ORDER BY ps0.sold_at DESC NULLS LAST, ps0.id DESC
              LIMIT v_window
            ) ps
          ) cand
          ORDER BY cand.sold_at DESC NULLS LAST, cand.id DESC
          LIMIT v_safe_limit OFFSET v_safe_offset
        ) ts
        JOIN pinnacle_catalog pc ON pc.render_id = ts.render_id
        ORDER BY ts.sold_at DESC NULLS LAST, ts.id DESC
      ) t;
      RETURN result;
    END;
  END IF;

  SELECT array_agg(DISTINCT team_name) INTO v_variants
  FROM editions
  WHERE collection_id = p_collection_id
    AND team_name IS NOT NULL
    AND regexp_replace(lower(trim(team_name)), '[^a-z0-9]+', '-', 'g') = ANY (ARRAY(SELECT unnest(public.team_franchise_slugs(p_collection_id, p_team_slug))));  -- 2026-09-25 (batch 62): the whole franchise, historic labels included; ARRAY(SELECT …) is an InitPlan (the helper runs once)
  IF v_variants IS NULL THEN RETURN '[]'::jsonb; END IF;

  SELECT array_agg(id) INTO v_edition_ids
  FROM editions
  WHERE collection_id = p_collection_id
    AND team_name = ANY(v_variants);
  IF v_edition_ids IS NULL THEN RETURN '[]'::jsonb; END IF;

  v_n_eds  := COALESCE(array_length(v_edition_ids, 1), 0);
  v_window := v_safe_limit + v_safe_offset;

  IF v_n_eds >= 60 AND (v_n_eds::bigint * v_window::bigint) <= 2000 THEN
    -- 2026-12-23: RECENT-FIRST PROBE, ahead of the per-edition path below. That path reads every
    -- edition's own newest rows (carolina-panthers, 153 editions: 744 rows, 2,314 buffers, ~900 disk
    -- reads cold) to return 6, and under a storage stall those scattered reads blew the 8 s budget on
    -- team hubs. A team that sells every day has its newest rows among the collection's newest 500,
    -- which are the pages every writer and reader keeps in memory (same team: 139 rows, 195 buffers).
    -- EXACT, never approximate: if the collection's newest 500 sales hold at least limit+offset of the
    -- team's, those ARE the team's newest limit+offset (ties on sold_at are unordered in every lane).
    -- Fewer than that proves nothing, so the per-edition path below runs as before.
    -- The inner LIMIT is a literal on purpose (a parameter there is planned as 10 % of the table in a
    -- generic plan). Under 60 editions the per-edition path is cheaper than a missed probe, so it is
    -- skipped. Measured 12-23: serves 31 of 32 All Day teams of 60+ editions, 0 of 15 on Top Shot,
    -- where a miss adds 388 buffers of the newest pages.
    WITH probe AS MATERIALIZED (
      SELECT w.edition_id, w.serial_number, w.price_usd, w.sold_at, w.marketplace
      FROM (
        SELECT s.edition_id, s.serial_number, s.price_usd, s.sold_at, s.marketplace
        FROM sales s
        WHERE s.collection_id = p_collection_id
        ORDER BY s.sold_at DESC
        LIMIT 500
      ) w
      WHERE w.edition_id = ANY (v_edition_ids)
      ORDER BY w.sold_at DESC
      LIMIT v_window
    )
    SELECT (SELECT count(*) FROM probe),
           (SELECT COALESCE(jsonb_agg(to_jsonb(t.*)), '[]'::jsonb) FROM (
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
                SELECT p.edition_id, p.serial_number, p.price_usd, p.sold_at, p.marketplace
                FROM probe p
                ORDER BY p.sold_at DESC
                LIMIT v_safe_limit OFFSET v_safe_offset
              ) ts
              JOIN editions e ON e.id = ts.edition_id
              ORDER BY ts.sold_at DESC
            ) t)
    INTO v_found, result;
    IF v_found >= v_window THEN
      RETURN result;
    END IF;
  END IF;

  IF v_n_eds > 0 AND (v_n_eds::bigint * v_window::bigint) <= 2000 THEN
    -- 2026-12-23 (second change): THE LAST 60 DAYS, IN TWO STAGES, ahead of the unbounded
    -- per-edition read below. That read fetches limit+offset rows from EVERY edition (atlanta-dream,
    -- 188 editions: about 2,800 buffers and 600 to 870 disk reads when cold) and was still timing
    -- out for teams the probe above misses. Stage one asks each edition only for the time of its
    -- newest sale in the window, which the covering index answers without the table
    -- (idx_sales_YYYY_edition_sold_cover), and the time bound removes every older year's partition.
    -- Stage two reads rows for the limit+offset editions that sold most recently, and no others.
    -- EXACT, never approximate. Among the window's sales, the newest limit+offset belong to the
    -- limit+offset editions whose newest sale is latest (each of those editions holds one sale at
    -- least that new, so nothing from another edition can outrank them all). And when the window
    -- holds limit+offset team sales, nothing older than the window can belong in the answer.
    -- With fewer, the rows found prove nothing and the unbounded read below runs as before.
    WITH newest AS MATERIALIZED (
      SELECT ed.id, n.sold_at
      FROM unnest(v_edition_ids) AS ed(id)
      CROSS JOIN LATERAL (
        SELECT s.sold_at
        FROM sales s
        WHERE s.collection_id = p_collection_id
          AND s.edition_id = ed.id
          AND s.sold_at >= v_since
        ORDER BY s.sold_at DESC
        LIMIT 1
      ) n
      ORDER BY n.sold_at DESC
      LIMIT v_window
    ), recent AS MATERIALIZED (
      SELECT c.edition_id, c.serial_number, c.price_usd, c.sold_at, c.marketplace
      FROM newest t
      CROSS JOIN LATERAL (
        SELECT s.edition_id, s.serial_number, s.price_usd, s.sold_at, s.marketplace
        FROM sales s
        WHERE s.collection_id = p_collection_id
          AND s.edition_id = t.id
          AND s.sold_at >= v_since
        ORDER BY s.sold_at DESC
        LIMIT v_window
      ) c
      ORDER BY c.sold_at DESC
      LIMIT v_window
    )
    SELECT (SELECT count(*) FROM recent),
           (SELECT COALESCE(jsonb_agg(to_jsonb(t.*)), '[]'::jsonb) FROM (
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
                SELECT r.edition_id, r.serial_number, r.price_usd, r.sold_at, r.marketplace
                FROM recent r
                ORDER BY r.sold_at DESC
                LIMIT v_safe_limit OFFSET v_safe_offset
              ) ts
              JOIN editions e ON e.id = ts.edition_id
              ORDER BY ts.sold_at DESC
            ) t)
    INTO v_found, result;
    IF v_found >= v_window THEN
      RETURN result;
    END IF;

    -- NARROW TEAM, UNBOUNDED: take each edition's own most-recent window via
    -- sales_YYYY_edition_id_sold_at_idx, then merge. Bounded by the gate above.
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
          ORDER BY s.sold_at DESC
          LIMIT v_window
        ) cand
        ORDER BY cand.sold_at DESC
        LIMIT v_safe_limit OFFSET v_safe_offset
      ) ts
      JOIN editions e ON e.id = ts.edition_id
      ORDER BY ts.sold_at DESC
    ) t;
  ELSE
    -- WIDE TEAM: unchanged from the pre-2026-09-01 body. Do not "simplify" this away.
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
        SELECT s.edition_id, s.serial_number, s.price_usd, s.sold_at, s.marketplace
        FROM sales s
        WHERE s.collection_id = p_collection_id
          AND s.edition_id = ANY(v_edition_ids)
        ORDER BY s.sold_at DESC
        LIMIT v_safe_limit OFFSET v_safe_offset
      ) ts
      JOIN editions e ON e.id = ts.edition_id
      ORDER BY ts.sold_at DESC
    ) t;
  END IF;

  RETURN result;
END;
$function$;

\set pin '''7dd9dd11-e8b6-45c4-ac99-71331f959714'''
\set w '''0xabc'''

INSERT INTO public.pinnacle_catalog (render_id, franchises, characters, set_name, variant, thumbnail_url, fmv_usd, floor_ask) VALUES
  ('r1', ARRAY['Star Wars™'], ARRAY['Luke'], ' Set A ', 'Standard', '/img/r1', 10,   8),
  ('r2', ARRAY['Star Wars'],  ARRAY['Leia'], 'Set A',   'Golden',   '/img/r2', 5,    NULL),
  ('r3', ARRAY['Star Wars'],  ARRAY['Han'],  'Set B',   'Standard', '/img/r3', NULL, NULL),
  ('r4', ARRAY['Moana'],      ARRAY['Moana'],'Set C',   'Standard', '/img/r4', 7,    6);
INSERT INTO public.wallet_moments_cache (wallet_address, collection_id, edition_key, render_id) VALUES
  (:w, :pin::uuid, 'K', 'r2'), (:w, :pin::uuid, 'K', 'r2');
INSERT INTO public.pinnacle_sales (render_id, serial_number, sale_price_usd, sold_at) VALUES
  ('r1', 1, 11, now() - interval '5 days'),
  ('r2', 2, 22, now() - interval '1 day'),
  ('r3', 3, 33, now() - interval '3 days'),
  ('r4', 4, 44, now());

-- ── 1. sets ───────────────────────────────────────────────────────────────────
SELECT _assert_eq((SELECT string_agg((x->>'set_slug') || ':' || (x->>'editions') || ':' || COALESCE(x->>'cheapest_entry_usd','null') || ':' || COALESCE(x->>'owned','null'), ',')
                   FROM jsonb_array_elements(public.get_team_sets(:pin::uuid, 'star-wars', NULL)) x),
  'set-a:2:5:null,set-b:1:null:null', 'sets by trimmed slug; cheapest = min(floor 8, FMV 5); unpriced set null; no wallet -> owned null');
SELECT _assert_eq((public.get_team_sets(:pin::uuid, 'star-wars', :w) -> 0 ->> 'owned'), '1', 'owned counts PINS held (r2 twice = 1)');
SELECT _assert_eq((public.get_team_sets(:pin::uuid, 'star-wars', :w) -> 0 ->> 'set_name'), 'Set A', 'set name trimmed');
SELECT _assert_eq(public.get_team_sets(:pin::uuid, 'no-such', NULL)::text, '[]', 'unknown franchise -> []');

-- ── 2. activity: newest first, both lanes agree ─────────────────────────────────
SELECT _assert_eq((SELECT string_agg((x->>'route_slug') || '@' || (x->>'price_usd'), ',') FROM jsonb_array_elements(public.get_team_activity(:pin::uuid, 'star-wars', 30, 0)) x),
  'r2@22,r3@33,r1@11', 'narrow lane: Star Wars sales newest first; Moana''s never appear');
-- a window of 1000 x 3 pins > 2000 takes the wide lane
SELECT _assert_eq((SELECT string_agg((x->>'route_slug') || '@' || (x->>'price_usd'), ',') FROM jsonb_array_elements(public.get_team_activity(:pin::uuid, 'star-wars', 100, 900)) x),
  NULL, 'wide lane past the end -> empty');
SELECT _assert_eq((SELECT string_agg(x->>'route_slug', ',') FROM jsonb_array_elements(public.get_team_activity(:pin::uuid, 'star-wars', 1, 1)) x),
  'r3', 'offset/limit apply');
SELECT _assert_eq((public.get_team_activity(:pin::uuid, 'star-wars', 30, 0) -> 0 ->> 'team_name'), 'Star Wars', 'team_name without ™');
SELECT _assert_eq((public.get_team_activity(:pin::uuid, 'star-wars', 30, 0) -> 0 ->> 'player_name'), 'Leia', 'player_name = the pin''s character');
-- #23 (2026-09-28): the tile TITLE is the pin's own name, never its first character.
UPDATE public.pinnacle_catalog SET character_name = 'Rebel Salute' WHERE render_id = 'r2';
SELECT _assert_eq((SELECT x->>'pin_name' FROM jsonb_array_elements(public.get_team_activity(:pin::uuid, 'star-wars', 30, 0)) x WHERE x->>'route_slug' = 'r2'), 'Rebel Salute', 'pin_name = the pin''s own name');
SELECT _assert_eq((SELECT x->>'player_name' FROM jsonb_array_elements(public.get_team_activity(:pin::uuid, 'star-wars', 30, 0)) x WHERE x->>'route_slug' = 'r2'), 'Leia', 'player_name stays the character (the link)');
SELECT _assert_eq(public.get_team_activity(:pin::uuid, 'no-such', 30, 0)::text, '[]', 'unknown franchise -> []');

-- the wide lane on real rows: 700 extra Star Wars pins push pins x window past 2000
INSERT INTO public.pinnacle_catalog (render_id, franchises, characters, set_name, variant)
  SELECT 'x' || g, ARRAY['Star Wars'], ARRAY['Extra'], 'Set Z', 'Standard' FROM generate_series(1, 700) g;
SELECT _assert_eq((SELECT string_agg((x->>'route_slug') || '@' || (x->>'price_usd'), ',') FROM jsonb_array_elements(public.get_team_activity(:pin::uuid, 'star-wars', 30, 0)) x),
  'r2@22,r3@33,r1@11', 'wide lane returns the same rows as the narrow one');

-- ── 3. 2026-10-25 (#211 part C): the non-Pinnacle cheapest entry ignores a "recent low" above 3x FMV ──
CREATE TABLE public.editions (id uuid PRIMARY KEY, collection_id uuid, external_id text, team_name text,
  set_name text, thumbnail_url text);
CREATE TABLE public.fmv_snapshots (edition_id uuid, fmv_usd numeric, floor_price_usd numeric, computed_at timestamptz);
CREATE FUNCTION public.team_franchise_slugs(p_collection_id uuid, p_team_slug text) RETURNS text[]
  LANGUAGE sql IMMUTABLE AS $$ SELECT ARRAY[p_team_slug] $$;
\set ts '''00000000-0000-0000-0000-0000000000a1'''
INSERT INTO public.editions VALUES
  ('00000000-0000-0000-0000-0000000000e1', :ts::uuid, '1:1', 'Trail Blazers', 'Base Set', '/t/1'),
  ('00000000-0000-0000-0000-0000000000e2', :ts::uuid, '1:2', 'Trail Blazers', 'Base Set', '/t/2');
-- e1: an ask 50x its FMV carried forward (the 220:7651 shape); e2: an in-bound floor.
INSERT INTO public.fmv_snapshots VALUES
  ('00000000-0000-0000-0000-0000000000e1', 2, 100, now()),
  ('00000000-0000-0000-0000-0000000000e2', 10, 8, now());
SELECT _assert_eq((public.get_team_sets(:ts::uuid, 'trail-blazers', NULL) -> 0 ->> 'cheapest_entry_usd'), '2',
  'cheapest entry: the out-of-band floor contributes its FMV (2), so min(2, 8) = 2');
-- No-change control: an in-bound floor (5 = 2.5x FMV 2) is still the entry price.
UPDATE public.fmv_snapshots SET floor_price_usd = 5 WHERE edition_id = '00000000-0000-0000-0000-0000000000e1';
SELECT _assert_eq((public.get_team_sets(:ts::uuid, 'trail-blazers', NULL) -> 0 ->> 'cheapest_entry_usd'), '5',
  'cheapest entry: an in-bound floor is kept (min(5, 8))');

-- ── 4. 2026-12-23: get_team_activity's recent-first probe (the non-Pinnacle lanes) ──
-- A team of 60+ editions under the narrow gate reads the collection's newest 500 sales first. The
-- property pinned here is EXACTNESS: the probe may answer only when it holds limit+offset of the
-- team's sales, and a probe that holds FEWER must hand over to the per-edition path, never return
-- what it found. Every sold_at below is distinct, so the expected order is fully determined.
ALTER TABLE public.editions ADD COLUMN player_name text, ADD COLUMN play_type text, ADD COLUMN tier text;
CREATE TABLE public.sales (collection_id uuid, edition_id uuid, serial_number int, price_usd numeric,
  sold_at timestamptz, marketplace text);
\set ad '''00000000-0000-0000-0000-0000000000ad'''
-- 60 Probe Team editions (the probe's floor), 59 for Small Team (one under it), 1 Other.
INSERT INTO public.editions (id, collection_id, external_id, team_name, set_name, player_name)
  SELECT ('00000000-0000-0000-0001-' || lpad(g::text, 12, '0'))::uuid, :ad::uuid, 'p' || g, 'Probe Team', 'S', 'P' || g FROM generate_series(1, 60) g;
INSERT INTO public.editions (id, collection_id, external_id, team_name, set_name, player_name)
  SELECT ('00000000-0000-0000-0002-' || lpad(g::text, 12, '0'))::uuid, :ad::uuid, 's' || g, 'Small Team', 'S', 'S' || g FROM generate_series(1, 59) g;
INSERT INTO public.editions (id, collection_id, external_id, team_name, set_name, player_name)
  VALUES ('00000000-0000-0000-0003-000000000001', :ad::uuid, 'o1', 'Other', 'S', 'O');
-- Eight Probe Team sales, one per edition p1..p8, p1 the newest (1 minute ago .. 8 minutes ago),
-- and the same shape for Small Team (s1..s8).
INSERT INTO public.sales
  SELECT :ad::uuid, ('00000000-0000-0000-0001-' || lpad(g::text, 12, '0'))::uuid, g, g, now() - make_interval(mins => g), 'm' FROM generate_series(1, 8) g;
INSERT INTO public.sales
  SELECT :ad::uuid, ('00000000-0000-0000-0002-' || lpad(g::text, 12, '0'))::uuid, g, g, now() - make_interval(mins => g, secs => 30), 'm' FROM generate_series(1, 8) g;

-- 4a. All eight are inside the collection's newest 500: the probe answers, newest first.
SELECT _assert_eq((SELECT string_agg(x->>'route_slug', ',') FROM jsonb_array_elements(public.get_team_activity(:ad::uuid, 'probe-team', 6, 0)) x),
  'p1,p2,p3,p4,p5,p6', 'probe: the six newest team sales, newest first');
SELECT _assert_eq((SELECT string_agg(x->>'route_slug', ',') FROM jsonb_array_elements(public.get_team_activity(:ad::uuid, 'probe-team', 3, 3)) x),
  'p4,p5,p6', 'probe: limit 3 offset 3 is rows four to six');
SELECT _assert_eq((public.get_team_activity(:ad::uuid, 'probe-team', 6, 0) -> 0 ->> 'team_name'), 'Probe Team', 'probe: the row carries its edition (team_name)');
SELECT _assert_eq((public.get_team_activity(:ad::uuid, 'probe-team', 6, 0) -> 0 ->> 'price_usd'), '1', 'probe: and its sale (price_usd)');
SELECT _assert_eq((SELECT count(*)::text FROM jsonb_array_elements(public.get_team_activity(:ad::uuid, 'probe-team', 6, 0)) x WHERE x->>'team_name' <> 'Probe Team'),
  '0', 'probe: no other team''s sale is returned');
-- A team under the floor skips the probe and reads the same answer from the per-edition path.
SELECT _assert_eq((SELECT string_agg(x->>'route_slug', ',') FROM jsonb_array_elements(public.get_team_activity(:ad::uuid, 'small-team', 6, 0)) x),
  's1,s2,s3,s4,s5,s6', 'under 60 editions: per-edition path, same shape of answer');

-- 4b. THE EXACTNESS CASE. 495 newer Other sales push the window so that only p1..p3 remain inside
-- the collection's newest 500 (495 + p1, s1, p2, s2, p3). The probe now holds 3 of the 6 asked for. Returning those
-- three would publish a partial list as the answer; the function must fall through and return six.
INSERT INTO public.sales
  SELECT :ad::uuid, '00000000-0000-0000-0003-000000000001', g, 1, now() - make_interval(secs => g / 10.0), 'm' FROM generate_series(1, 495) g;
SELECT _assert_eq((SELECT count(*)::text FROM (SELECT s.edition_id FROM public.sales s WHERE s.collection_id = :ad::uuid ORDER BY s.sold_at DESC LIMIT 500) w
    JOIN public.editions e ON e.id = w.edition_id WHERE e.team_name = 'Probe Team'),
  '3', 'fixture: exactly three Probe Team sales are inside the newest 500');
SELECT _assert_eq((SELECT string_agg(x->>'route_slug', ',') FROM jsonb_array_elements(public.get_team_activity(:ad::uuid, 'probe-team', 6, 0)) x),
  'p1,p2,p3,p4,p5,p6', 'a probe holding 3 of 6 hands over: all six come back, never the three');
SELECT _assert_eq((SELECT string_agg(x->>'route_slug', ',') FROM jsonb_array_elements(public.get_team_activity(:ad::uuid, 'probe-team', 3, 3)) x),
  'p4,p5,p6', 'holding 3 is enough for the LIMIT but not for limit+offset: page two still comes back whole');
-- ...while a request the three DO satisfy is still answered by the probe, and correctly.
SELECT _assert_eq((SELECT string_agg(x->>'route_slug', ',') FROM jsonb_array_elements(public.get_team_activity(:ad::uuid, 'probe-team', 2, 1)) x),
  'p2,p3', 'limit 2 offset 1 needs three, the probe holds three: rows two and three');

-- 4c. None inside the newest 500 at all: the per-edition path answers alone.
INSERT INTO public.sales
  SELECT :ad::uuid, '00000000-0000-0000-0003-000000000001', g, 1, now() - make_interval(secs => g / 100.0), 'm' FROM generate_series(1, 600) g;
SELECT _assert_eq((SELECT string_agg(x->>'route_slug', ',') FROM jsonb_array_elements(public.get_team_activity(:ad::uuid, 'probe-team', 6, 0)) x),
  'p1,p2,p3,p4,p5,p6', 'no team sale in the newest 500: the per-edition path returns the same six');
-- The wide lane (editions x window over 2000: 60 x 34) is untouched and agrees.
SELECT _assert_eq((SELECT string_agg(x->>'route_slug', ',') FROM jsonb_array_elements(public.get_team_activity(:ad::uuid, 'probe-team', 34, 0)) x),
  'p1,p2,p3,p4,p5,p6,p7,p8', 'wide lane: all eight, newest first');
SELECT _assert_eq(public.get_team_activity(:ad::uuid, 'no-such-team', 6, 0)::text, '[]', 'unknown team -> []');

-- 4d. The probe reads the NEWEST 500, not any 500. Ten Probe Team sales four days old and 490 Other
-- sales three days old fill the OLDEST 500 rows of the table; a probe walking the wrong way would
-- find those ten, see "at least six" and answer with them.
INSERT INTO public.sales
  SELECT :ad::uuid, ('00000000-0000-0000-0001-' || lpad(g::text, 12, '0'))::uuid, g, 99, now() - interval '4 days' - make_interval(mins => g), 'm' FROM generate_series(11, 20) g;
INSERT INTO public.sales
  SELECT :ad::uuid, '00000000-0000-0000-0003-000000000001', g, 1, now() - interval '3 days' - make_interval(secs => g), 'm' FROM generate_series(1, 490) g;
SELECT _assert_eq((SELECT string_agg(x->>'route_slug', ',') FROM jsonb_array_elements(public.get_team_activity(:ad::uuid, 'probe-team', 6, 0)) x),
  'p1,p2,p3,p4,p5,p6', 'old team sales at the far end do not displace the newest six');

-- ── 5. 2026-12-23 (second change): the last 60 days, in two stages (narrow teams) ──
-- Stage one asks each edition for the time of its newest sale in the window; stage two reads rows
-- for the limit+offset editions that sold most recently. Pinned here: the answer is the same list
-- the unbounded per-edition read gives, and a window holding FEWER than limit+offset hands over to
-- that read instead of returning what it found. None of these teams reaches the probe's 60 editions.
--   Mix Team:  m1 sold 1,3,5,7,9,11 minutes ago, m2 sold 2,4,6 minutes ago, m3..m9 once each, 20..26
--              minutes ago. serial_number is the minute, so an answer reads as a list of minutes.
--   Half Team: h1..h3 sold 1..3 hours ago; h4..h8 sold 100..104 days ago (outside the window).
--   Old Team:  o1..o8 sold 200..207 days ago; nothing in the window.
INSERT INTO public.editions (id, collection_id, external_id, team_name, set_name, player_name)
  SELECT ('00000000-0000-0000-0005-' || lpad(g::text, 12, '0'))::uuid, :ad::uuid, 'm' || g, 'Mix Team', 'S', 'M' || g FROM generate_series(1, 9) g;
INSERT INTO public.editions (id, collection_id, external_id, team_name, set_name, player_name)
  SELECT ('00000000-0000-0000-0006-' || lpad(g::text, 12, '0'))::uuid, :ad::uuid, 'h' || g, 'Half Team', 'S', 'H' || g FROM generate_series(1, 8) g;
INSERT INTO public.editions (id, collection_id, external_id, team_name, set_name, player_name)
  SELECT ('00000000-0000-0000-0007-' || lpad(g::text, 12, '0'))::uuid, :ad::uuid, 'o' || g, 'Old Team', 'S', 'O' || g FROM generate_series(1, 8) g;
INSERT INTO public.sales
  SELECT :ad::uuid, '00000000-0000-0000-0005-000000000001', g, 1, now() - make_interval(mins => g, secs => 10), 'm' FROM unnest(ARRAY[1,3,5,7,9,11]) g;
INSERT INTO public.sales
  SELECT :ad::uuid, '00000000-0000-0000-0005-000000000002', g, 1, now() - make_interval(mins => g, secs => 10), 'm' FROM unnest(ARRAY[2,4,6]) g;
INSERT INTO public.sales
  SELECT :ad::uuid, ('00000000-0000-0000-0005-' || lpad(g::text, 12, '0'))::uuid, 17 + g, 1, now() - make_interval(mins => 17 + g, secs => 10), 'm' FROM generate_series(3, 9) g;
INSERT INTO public.sales
  SELECT :ad::uuid, ('00000000-0000-0000-0006-' || lpad(g::text, 12, '0'))::uuid, g, 1, now() - make_interval(hours => g), 'm' FROM generate_series(1, 3) g;
INSERT INTO public.sales
  SELECT :ad::uuid, ('00000000-0000-0000-0006-' || lpad(g::text, 12, '0'))::uuid, g, 1, now() - make_interval(days => 96 + g), 'm' FROM generate_series(4, 8) g;
INSERT INTO public.sales
  SELECT :ad::uuid, ('00000000-0000-0000-0007-' || lpad(g::text, 12, '0'))::uuid, g, 1, now() - make_interval(days => 199 + g), 'm' FROM generate_series(1, 8) g;

-- 5a. Two editions interleave. The six newest are minutes 1..6, three from each edition: one
-- edition's own six (1,3,5,7,9,11) is the wrong answer, and so is one row from each of six editions.
SELECT _assert_eq((SELECT string_agg(x->>'serial_number', ',') FROM jsonb_array_elements(public.get_team_activity(:ad::uuid, 'mix-team', 6, 0)) x),
  '1,2,3,4,5,6', 'two stages: interleaved editions come back merged, newest first');
SELECT _assert_eq((SELECT string_agg(x->>'route_slug', ',') FROM jsonb_array_elements(public.get_team_activity(:ad::uuid, 'mix-team', 6, 0)) x),
  'm1,m2,m1,m2,m1,m2', 'two stages: each row carries its own edition');
-- Stage one keeps the editions that sold MOST recently (the other end is minutes 25 and 26).
SELECT _assert_eq((SELECT string_agg(x->>'serial_number', ',') FROM jsonb_array_elements(public.get_team_activity(:ad::uuid, 'mix-team', 2, 0)) x),
  '1,2', 'two stages: limit 2 is the two newest sales');
SELECT _assert_eq((SELECT string_agg(x->>'serial_number', ',') FROM jsonb_array_elements(public.get_team_activity(:ad::uuid, 'mix-team', 3, 3)) x),
  '4,5,6', 'two stages: limit 3 offset 3 is rows four to six');
SELECT _assert_eq((SELECT string_agg(x->>'serial_number', ',') FROM jsonb_array_elements(public.get_team_activity(:ad::uuid, 'mix-team', 12, 0)) x),
  '1,2,3,4,5,6,7,9,11,20,21,22', 'two stages: a deeper page crosses into the single-sale editions in order');

-- 5b. THE EXACTNESS CASE. The window holds three Half Team sales and six are asked for. Returning
-- the three would publish a partial list as the answer; the unbounded read must supply all six.
SELECT _assert_eq((SELECT string_agg(x->>'route_slug', ',') FROM jsonb_array_elements(public.get_team_activity(:ad::uuid, 'half-team', 6, 0)) x),
  'h1,h2,h3,h4,h5,h6', 'a window holding 3 of 6 hands over: the older sales complete the list');
-- 5c. A request the window does satisfy is answered from the window, and with the window's rows.
SELECT _assert_eq((SELECT string_agg(x->>'route_slug', ',') FROM jsonb_array_elements(public.get_team_activity(:ad::uuid, 'half-team', 3, 0)) x),
  'h1,h2,h3', 'the window holds exactly the three asked for');
-- 5d. Nothing in the window at all.
SELECT _assert_eq((SELECT string_agg(x->>'route_slug', ',') FROM jsonb_array_elements(public.get_team_activity(:ad::uuid, 'old-team', 6, 0)) x),
  'o1,o2,o3,o4,o5,o6', 'no sale in the window: the unbounded read answers alone');
SELECT _assert_eq((SELECT count(*)::text FROM jsonb_array_elements(public.get_team_activity(:ad::uuid, 'old-team', 30, 0)) x),
  '8', 'a team with fewer sales than the limit returns all of them');

-- 5e. The window bounds BOTH stages, the same way. Blend Team: b1 sold at 10..15 minutes and again
-- at 200..205 days; b2 sold once, a minute ago, and never before. Reading either stage on the wrong
-- side of the bound answers with b1 alone (its six recent rows, or its six old ones).
INSERT INTO public.editions (id, collection_id, external_id, team_name, set_name, player_name)
  SELECT ('00000000-0000-0000-0008-' || lpad(g::text, 12, '0'))::uuid, :ad::uuid, 'b' || g, 'Blend Team', 'S', 'B' || g FROM generate_series(1, 2) g;
INSERT INTO public.sales
  SELECT :ad::uuid, '00000000-0000-0000-0008-000000000001', g, 1, now() - make_interval(mins => g, secs => 20), 'm' FROM generate_series(10, 15) g;
INSERT INTO public.sales
  SELECT :ad::uuid, '00000000-0000-0000-0008-000000000001', g, 1, now() - make_interval(days => g), 'm' FROM generate_series(200, 205) g;
INSERT INTO public.sales
  VALUES (:ad::uuid, '00000000-0000-0000-0008-000000000002', 1, 1, now() - interval '1 minute 20 seconds', 'm');
SELECT _assert_eq((SELECT string_agg(x->>'serial_number', ',') FROM jsonb_array_elements(public.get_team_activity(:ad::uuid, 'blend-team', 6, 0)) x),
  '1,10,11,12,13,14', 'both stages read the same side of the bound: the one-sale edition leads');
SELECT _assert_eq((SELECT string_agg(x->>'serial_number', ',') FROM jsonb_array_elements(public.get_team_activity(:ad::uuid, 'blend-team', 9, 0)) x),
  '1,10,11,12,13,14,15,200,201', 'a page deeper than the window continues into the old sales');

SELECT '✓ get_team_sets + get_team_activity: all assertions passed' AS result;

ROLLBACK;
