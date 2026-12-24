-- DB invariant: public.get_set_activity — the "Recent sales" panel on a set page.
-- Added 2026-12-23 with the keys-first step for a set of 1,000+ editions in a small
-- collection (four Candy sets; 48 timeouts in 7 days). Claims, for that path:
--
--   1. A set with no sale in the last 365 days returns [] (and a sale older than
--      that never appears).
--   2. A set with fewer sales than the page asks for returns all of them, newest
--      first.
--   3. A set with more returns the newest p_limit after p_offset, newest first,
--      and each page continues the one before it.
--   4. A sale carrying one of the set's edition ids under ANOTHER collection never
--      appears, however new it is.
--   5. Two sales in the same instant at a page edge: the page is still full and
--      its times are the right times (which of the two sits on the edge is not
--      ordered, as before).
--   6. Each row carries the same twelve keys.
-- And for the paths this change does not touch (a narrow set; a set whose sales
-- are among the collection's newest 5,000): the same answer as a plain read.
--
-- NOT covered here: cost. Every claim above holds for the body this one replaced.
-- What changed is how many table pages the wide-set path visits (Palm Garden
-- Inklings: 12,960 for that step, now none; 2022 All-Star Tricons: 8,200, now 20
-- rows' worth). After any change to this function, read the plan in buffers.
--
-- The function DDL below is VERBATIM from the committed migration
-- (supabase/migrations/20261224073133_audit_20261223_get_set_activity_wide_set_keys_first.sql).
-- __tests__/db-invariants-drift-guard.test.ts fails CI on drift.
--
-- Runs inside a rolled-back transaction so it leaves no residue.

BEGIN;

CREATE TABLE public.editions (id uuid PRIMARY KEY, collection_id uuid, external_id text, player_name text,
  set_name text, team_name text, play_type text, tier text, thumbnail_url text, name text);
CREATE TABLE public.sales (id bigserial, collection_id uuid, edition_id uuid, serial_number int, price_usd numeric,
  sold_at timestamptz, marketplace text);
CREATE INDEX ON public.sales (collection_id, sold_at DESC);
CREATE INDEX ON public.sales (edition_id, sold_at DESC);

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

-- ── Fixtures ────────────────────────────────────────────────────────────────
-- Collection C is "small": 5,200 filler sales in the last days plus the sets'
-- own, all inside the year, so the newest-5,000 pass finds none of the wide
-- sets' sales and the year holds 5,000+ rows but fewer than 50,000.
CREATE FUNCTION pg_temp.ed(p_set int, p_i int) RETURNS uuid LANGUAGE sql IMMUTABLE AS
$$ SELECT ('00000000-0000-4000-8' || lpad(p_set::text, 3, '0') || '-' || lpad(p_i::text, 12, '0'))::uuid $$;

INSERT INTO public.editions (id, collection_id, external_id, player_name, set_name, team_name, play_type, tier, thumbnail_url, name)
SELECT pg_temp.ed(st.n, i), 'cccccccc-0000-4000-8000-000000000001', 's' || st.n || '-' || i, 'Player ' || i,
       st.name, 'Team', 'Play', 'COMMON', NULL, st.name || ' #' || i
FROM (VALUES (1, 'Wide Quiet', 1001), (2, 'Wide Few', 1001), (3, 'Wide Many', 1001), (4, 'Wide Ties', 1001),
             (5, 'Narrow', 3), (6, 'Filler', 5), (7, 'Wide Fresh', 1001)) AS st(n, name, eds)
CROSS JOIN LATERAL generate_series(1, st.eds) i;

-- Filler: the collection's newest 5,200 sales, one a minute back from an hour ago.
INSERT INTO public.sales (collection_id, edition_id, serial_number, price_usd, sold_at, marketplace)
SELECT 'cccccccc-0000-4000-8000-000000000001', pg_temp.ed(6, 1 + (g % 5)), g, 1, now() - interval '1 hour' - g * interval '1 minute', 'm'
FROM generate_series(1, 5200) g;

-- Wide Quiet: nothing in the year, three sales before it.
INSERT INTO public.sales (collection_id, edition_id, serial_number, price_usd, sold_at, marketplace)
SELECT 'cccccccc-0000-4000-8000-000000000001', pg_temp.ed(1, g), g, 5, now() - interval '400 days' - g * interval '1 day', 'm'
FROM generate_series(1, 3) g;

-- Wide Few: seven sales, 30 to 36 days back, plus one before the year.
INSERT INTO public.sales (collection_id, edition_id, serial_number, price_usd, sold_at, marketplace)
SELECT 'cccccccc-0000-4000-8000-000000000001', pg_temp.ed(2, g * 100), g, 10 + g, now() - interval '30 days' - g * interval '1 day', 'm'
FROM generate_series(1, 7) g;
INSERT INTO public.sales (collection_id, edition_id, serial_number, price_usd, sold_at, marketplace)
VALUES ('cccccccc-0000-4000-8000-000000000001', pg_temp.ed(2, 100), 99, 999, now() - interval '366 days', 'm');

-- Wide Many: sixty sales, 40 days back and older, an hour apart, over forty editions
-- (so some editions hold two), plus a NEWER sale of one of its editions recorded
-- under another collection, plus one before the year.
INSERT INTO public.sales (collection_id, edition_id, serial_number, price_usd, sold_at, marketplace)
SELECT 'cccccccc-0000-4000-8000-000000000001', pg_temp.ed(3, 1 + (g % 40) * 25), g, 20 + g, now() - interval '40 days' - g * interval '1 hour', 'm'
FROM generate_series(1, 60) g;
INSERT INTO public.sales (collection_id, edition_id, serial_number, price_usd, sold_at, marketplace)
VALUES ('dddddddd-0000-4000-8000-000000000002', pg_temp.ed(3, 26), 777, 7777, now() - interval '39 days', 'other-collection'),
       ('cccccccc-0000-4000-8000-000000000001', pg_temp.ed(3, 26), 778, 7778, now() - interval '370 days', 'm');

-- Wide Ties: twenty-five sales a day apart from 50 days back; the 20th and the 21st
-- share one instant, in different editions.
INSERT INTO public.sales (collection_id, edition_id, serial_number, price_usd, sold_at, marketplace)
SELECT 'cccccccc-0000-4000-8000-000000000001', pg_temp.ed(4, g), g, 30 + g,
       now() - interval '50 days' - (CASE WHEN g = 21 THEN 20 ELSE g END) * interval '1 day', 'm'
FROM generate_series(1, 25) g;

-- Narrow: three editions, five sales (the per-edition path).
INSERT INTO public.sales (collection_id, edition_id, serial_number, price_usd, sold_at, marketplace)
SELECT 'cccccccc-0000-4000-8000-000000000001', pg_temp.ed(5, 1 + (g % 3)), g, 40 + g, now() - interval '60 days' - g * interval '1 day', 'm'
FROM generate_series(1, 5) g;

-- Wide Fresh: 1,001 editions whose 30 sales ARE the collection's newest (the
-- newest-5,000 pass answers; the keys-first step is never reached).
INSERT INTO public.sales (collection_id, edition_id, serial_number, price_usd, sold_at, marketplace)
SELECT 'cccccccc-0000-4000-8000-000000000001', pg_temp.ed(7, g), g, 50 + g, now() - g * interval '1 minute', 'm'
FROM generate_series(1, 30) g;

ANALYZE public.sales;
ANALYZE public.editions;

-- What a plain read returns for a set: "serial@epoch" newest first.
CREATE FUNCTION pg_temp.want(p_set text, p_limit int, p_offset int) RETURNS text LANGUAGE sql AS $$
  SELECT coalesce(string_agg(t.serial_number || '@' || extract(epoch FROM t.sold_at)::bigint, ',' ORDER BY t.sold_at DESC), '')
  FROM (
    SELECT s.serial_number, s.sold_at
    FROM public.sales s JOIN public.editions e ON e.id = s.edition_id
    WHERE e.set_name = p_set AND s.collection_id = 'cccccccc-0000-4000-8000-000000000001'
      AND e.collection_id = s.collection_id AND s.sold_at >= now() - interval '365 days'
    ORDER BY s.sold_at DESC LIMIT p_limit OFFSET p_offset
  ) t
$$;
-- What the function returns, in the same form, in the order it returned it.
CREATE FUNCTION pg_temp.got(p_slug text, p_limit int, p_offset int) RETURNS text LANGUAGE sql AS $$
  SELECT coalesce(string_agg((x.v->>'serial_number') || '@' || extract(epoch FROM (x.v->>'sold_at')::timestamptz)::bigint, ',' ORDER BY x.ord), '')
  FROM jsonb_array_elements(public.get_set_activity('cccccccc-0000-4000-8000-000000000001', p_slug, p_limit, p_offset)) WITH ORDINALITY x(v, ord)
$$;
-- The times only (a tie may swap which row sits on a page edge).
CREATE FUNCTION pg_temp.times(p text) RETURNS text LANGUAGE sql IMMUTABLE AS
$$ SELECT coalesce(string_agg(split_part(t, '@', 2), ',' ORDER BY ord), '') FROM unnest(string_to_array(nullif(p, ''), ',')) WITH ORDINALITY u(t, ord) $$;

DO $t$
DECLARE
  c uuid := 'cccccccc-0000-4000-8000-000000000001';
  j jsonb;
  r record;
BEGIN
  -- The fixture is the shape the keys-first step is for.
  PERFORM _assert_eq((SELECT count(*) FROM public.sales WHERE collection_id = c AND sold_at >= now() - interval '365 days')::text,
                     '5327', 'fixture: the collection holds 5,327 sales in the year (5,000+ and under 50,000)');
  PERFORM _assert((SELECT count(*) FROM public.editions WHERE set_name = 'Wide Many') > 1000, 'fixture: Wide Many has more than 1,000 editions');
  PERFORM _assert_eq((SELECT count(*) FROM (SELECT edition_id FROM public.sales WHERE collection_id = c ORDER BY sold_at DESC LIMIT 5000) n
                       JOIN public.editions e ON e.id = n.edition_id WHERE e.set_name LIKE 'Wide %' AND e.set_name <> 'Wide Fresh')::text,
                     '0', 'fixture: none of the quiet wide sets'' sales are among the newest 5,000');

  -- 1. Nothing in the year.
  PERFORM _assert_eq(public.get_set_activity(c, 'wide-quiet', 20, 0)::text, '[]', '1: a wide set with no sale in the year returns []');

  -- 2. Fewer than the page.
  PERFORM _assert_eq(pg_temp.got('wide-few', 20, 0), pg_temp.want('Wide Few', 20, 0), '2: fewer sales than the page: all of them, newest first');
  PERFORM _assert_eq(jsonb_array_length(public.get_set_activity(c, 'wide-few', 20, 0))::text, '7', '2: seven rows, and the sale before the year is not one of them');
  PERFORM _assert_eq(pg_temp.got('wide-few', 5, 5), pg_temp.want('Wide Few', 5, 5), '2: the second page of a short set is its last two');

  -- 3. More than the page; pages continue.
  FOR r IN SELECT * FROM (VALUES (20, 0), (20, 20), (20, 40), (20, 60), (30, 0), (100, 0), (1, 0), (1, 59), (7, 13)) AS v(l, o) LOOP
    PERFORM _assert_eq(pg_temp.got('wide-many', r.l, r.o), pg_temp.want('Wide Many', r.l, r.o),
                       format('3: wide-many limit %s offset %s is the plain read''s page', r.l, r.o));
  END LOOP;
  PERFORM _assert_eq(jsonb_array_length(public.get_set_activity(c, 'wide-many', 100, 0))::text, '60', '3: all sixty, no more');
  PERFORM _assert_eq(jsonb_array_length(public.get_set_activity(c, 'wide-many', 20, 60))::text, '0', '3: a page past the end is empty');

  -- 4. Another collection's sale of the same edition.
  PERFORM _assert(public.get_set_activity(c, 'wide-many', 100, 0)::text NOT LIKE '%other-collection%',
                  '4: a sale recorded under another collection never appears');
  PERFORM _assert(public.get_set_activity(c, 'wide-many', 100, 0)::text NOT LIKE '%7778%', '4: nor one before the year');

  -- 5. A tie on the page edge.
  PERFORM _assert_eq(jsonb_array_length(public.get_set_activity(c, 'wide-ties', 20, 0))::text, '20', '5: a tie on the edge still fills the page');
  PERFORM _assert_eq(pg_temp.times(pg_temp.got('wide-ties', 20, 0)), pg_temp.times(pg_temp.want('Wide Ties', 20, 0)), '5: and its times are the plain read''s times');
  PERFORM _assert_eq(pg_temp.got('wide-ties', 19, 0), pg_temp.want('Wide Ties', 19, 0), '5: the page before the tie is exact');
  PERFORM _assert_eq(pg_temp.times(pg_temp.got('wide-ties', 30, 0)), pg_temp.times(pg_temp.want('Wide Ties', 30, 0)), '5: the whole set has the plain read''s times');
  PERFORM _assert_eq(jsonb_array_length(public.get_set_activity(c, 'wide-ties', 30, 0))::text, '25', '5: twenty-five rows in all');

  -- 6. Row shape.
  j := public.get_set_activity(c, 'wide-many', 1, 0)->0;
  PERFORM _assert_eq((SELECT string_agg(k, ',' ORDER BY k) FROM jsonb_object_keys(j) k),
                     'edition_name,marketplace,play_type,player_name,price_usd,route_slug,serial_number,set_name,sold_at,team_name,thumbnail_url,tier',
                     '6: each row carries the twelve keys');
  PERFORM _assert_eq(j->>'set_name', 'Wide Many', '6: and they are the edition''s own');

  -- Untouched paths.
  PERFORM _assert_eq(pg_temp.got('narrow', 20, 0), pg_temp.want('Narrow', 20, 0), 'narrow set: the per-edition path returns the plain read');
  PERFORM _assert_eq(pg_temp.got('wide-fresh', 20, 0), pg_temp.want('Wide Fresh', 20, 0), 'wide set among the newest 5,000: the first pass returns the plain read');
  PERFORM _assert_eq(public.get_set_activity(c, 'no-such-set', 20, 0)::text, '[]', 'an unknown slug returns []');

  RAISE NOTICE 'get_set_activity: all assertions passed';
END
$t$;

ROLLBACK;
