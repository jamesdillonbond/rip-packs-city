-- DB invariant: public.get_top_sales — the Analytics tab's "top sales" and the
-- /api/top-sales feed. Added 2026-12-23 with the small-index first pass. Claims:
--
--   1. When the period holds at least p_limit sales of $100 and up in the
--      collection, the answer is the dearest p_limit of them, dearest first.
--   2. With fewer, the answer is what the original read returns: every sale over
--      $0 competes, so cheaper sales fill the list. Never a partial list, never
--      a row twice.
--   3. A sale before p_since, a sale in another collection, a sale at $0, a sale
--      whose edition row is missing and a sale with no edition never appear, and
--      a missing edition does not count toward "the limit is filled".
--   4. $100.00 is inside the first pass; $99.99 is not, and still shows when the
--      list has room.
--   5. No rows is NULL, as before. A NULL limit returns every row, as before.
--   6. Each row carries the same eight keys in the same order.
--   7. Sales alike in edition, time and price (they are one key in the first pass since
--      2026-12-31) each show once, and the limit still holds.
--
-- NOT covered here: cost. These claims hold for the original body, for the first
-- version of the change (20261224063045) and for this one alike. The first version
-- gated the original read with a WHERE and made it hash every edition whenever it
-- did run (10,266 pages against 119 for LaLiga, 30 days); it was live from 10:30 to
-- 10:36 PM PT on 2026-12-23 and passed every assertion below. After any change to
-- this function, read the plan of BOTH paths (a collection that fills the limit
-- and one that does not), in buffers.
--
-- The function DDL below is VERBATIM from the committed migration
-- (supabase/migrations/20261231194251_audit_20261231_get_top_sales_picks_from_the_index.sql).
-- __tests__/db-invariants-drift-guard.test.ts fails CI on drift.
--
-- Runs inside a rolled-back transaction so it leaves no residue.

BEGIN;

CREATE TABLE public.editions (id uuid PRIMARY KEY, collection_id uuid, player_name text, set_name text,
  tier text, circulation_count int);
CREATE TABLE public.sales (collection_id uuid, edition_id uuid, serial_number int, price_usd numeric,
  sold_at timestamptz, marketplace text);

CREATE OR REPLACE FUNCTION public.get_top_sales(p_collection_id uuid DEFAULT '95f28a17-224a-4025-96ad-adf8a4c63bfd'::uuid, p_since timestamp with time zone DEFAULT (now() - '30 days'::interval), p_limit integer DEFAULT 10)
 RETURNS json
 LANGUAGE sql
 STABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$
  -- 2026-12-23: the Analytics tab's "top sales" sorted every sale in the period to keep the dearest
  -- few (Top Shot, 30 days: 116,503 rows fetched from the table, 75,003 pages, to return 10).
  -- `hi` asks the small partial indexes first (idx_sales_YYYY_top_sales_board: sales of $100 and
  -- up, by sold_at). EXACT, never approximate: if the period holds at least p_limit
  -- such sales in this collection, the dearest p_limit of them ARE the dearest p_limit of all, since
  -- every sale left out is under $100. With fewer, `hi` proves nothing and the original read runs,
  -- unchanged. Rows that tie on price are unordered here, as they were before.
  -- The original read is switched off THROUGH ITS LIMIT (0 when `hi` filled the list), never
  -- through a WHERE: a constant filter above its join made the planner hash every edition
  -- (10,266 pages for LaLiga, 30 days, against 119) for the first fifteen minutes this was live.
  -- A Limit of 0 returns before it asks its input for a row, so that read is never started.
  -- 2026-12-31: `hi` opened the sales row of every $100+ sale in the period to compare prices (this
  -- year, all collections: 18,862 rows across the table; it ran past the 30 s limit on a cold cache). `top`
  -- now picks the dearest p_limit from the index alone, which carries the price, collection and
  -- edition, and `hi` opens the rows of those. Sales that share an edition, a time and a price are one
  -- key in `top` and all of them come back in `hi`, whose own LIMIT cuts the list to p_limit.
  -- A key whose edition has no row leaves `hi` short, and a short `hi` proves nothing, as above.
  WITH top AS MATERIALIZED (
    SELECT s.edition_id, s.sold_at, s.price_usd
    FROM sales s
    WHERE s.collection_id = p_collection_id
      AND s.sold_at >= p_since
      AND s.price_usd >= 100
    ORDER BY s.price_usd DESC
    LIMIT p_limit
  ), hi AS MATERIALIZED (
    -- LATERAL with OFFSET 0: a lookup per key. A plain join cannot see how few keys there are.
    SELECT r.price_usd, r.sold_at, r.serial_number, r.marketplace, r.player_name, r.set_name, r.tier, r.circulation_count
    FROM (SELECT DISTINCT top.edition_id, top.sold_at, top.price_usd FROM top) k
    CROSS JOIN LATERAL (
      SELECT
        s.price_usd,
        s.sold_at,
        s.serial_number,
        s.marketplace,
        e.player_name,
        e.set_name,
        e.tier::text AS tier,
        e.circulation_count
      FROM sales s
      JOIN editions e ON e.id = s.edition_id
      WHERE s.edition_id = k.edition_id
        AND s.sold_at = k.sold_at
        AND s.price_usd = k.price_usd
        AND s.collection_id = p_collection_id
      OFFSET 0
    ) r
    ORDER BY r.price_usd DESC
    LIMIT p_limit
  ), filled AS MATERIALIZED (
    SELECT (p_limit IS NOT NULL AND (SELECT count(*) FROM hi) >= p_limit) AS ok
  )
  SELECT json_agg(row_to_json(t)) FROM (
    SELECT u.price_usd, u.sold_at, u.serial_number, u.marketplace,
           u.player_name, u.set_name, u.tier, u.circulation_count
    FROM (
      SELECT hi.* FROM hi WHERE (SELECT f.ok FROM filled f)
      UNION ALL
      SELECT lo.* FROM (
        SELECT
          s.price_usd,
          s.sold_at,
          s.serial_number,
          s.marketplace,
          e.player_name,
          e.set_name,
          e.tier::text AS tier,
          e.circulation_count
        FROM sales s
        JOIN editions e ON e.id = s.edition_id
        WHERE s.collection_id = p_collection_id
          AND s.sold_at >= p_since
          AND s.price_usd > 0
        ORDER BY s.price_usd DESC
        LIMIT CASE WHEN (SELECT f.ok FROM filled f) THEN 0 ELSE p_limit END
      ) lo
    ) u
    ORDER BY u.price_usd DESC
  ) t;
$function$;

\set a '''00000000-0000-0000-0000-00000000000a'''
\set b '''00000000-0000-0000-0000-00000000000b'''
\set c '''00000000-0000-0000-0000-00000000000c'''
\set d '''00000000-0000-0000-0000-00000000000d'''
\set z '''00000000-0000-0000-0000-00000000000e'''

INSERT INTO public.editions VALUES
  ('00000000-0000-0000-0001-000000000001', :a::uuid, 'Ann', 'Set A', 'RARE', 99),
  ('00000000-0000-0000-0001-000000000002', :b::uuid, 'Bea', 'Set B', 'COMMON', 4000),
  ('00000000-0000-0000-0001-000000000003', :c::uuid, 'Cy',  'Set C', 'COMMON', 4000),
  ('00000000-0000-0000-0001-000000000004', :d::uuid, 'Di',  'Set D', 'COMMON', 4000);

-- A: twelve sales of $100 and up (serial n sold for n x $100), 300 cheap ones, one $9,999 sale
-- from before the period, one $0 sale. serial_number names the row.
INSERT INTO public.sales
  SELECT :a::uuid, '00000000-0000-0000-0001-000000000001', g, g * 100, now() - make_interval(hours => g), 'm' FROM generate_series(1, 12) g;
INSERT INTO public.sales
  SELECT :a::uuid, '00000000-0000-0000-0001-000000000001', 1000 + g, 1 + (g % 50), now() - make_interval(mins => g), 'm' FROM generate_series(1, 300) g;
INSERT INTO public.sales VALUES
  (:a::uuid, '00000000-0000-0000-0001-000000000001', 9999, 9999, now() - interval '31 days', 'm'),
  (:a::uuid, '00000000-0000-0000-0001-000000000001', 7777, 0,    now() - interval '1 hour', 'm');

-- B: three sales of $100 and up, twenty cheap ones at $1..$20.
INSERT INTO public.sales
  SELECT :b::uuid, '00000000-0000-0000-0001-000000000002', g, g * 1000, now() - make_interval(hours => g), 'm' FROM generate_series(1, 3) g;
INSERT INTO public.sales
  SELECT :b::uuid, '00000000-0000-0000-0001-000000000002', 100 + g, g, now() - make_interval(mins => g), 'm' FROM generate_series(1, 20) g;

-- C: five sales of $100 and up, but the dearest names an edition with no row and the next has
-- no edition at all; ten cheap ones at $1..$10.
INSERT INTO public.sales VALUES
  (:c::uuid, '00000000-0000-0000-0009-000000000009', 50, 50000, now() - interval '1 hour', 'm'),
  (:c::uuid, NULL,                                   40, 40000, now() - interval '1 hour', 'm'),
  (:c::uuid, '00000000-0000-0000-0001-000000000003', 3,  300,   now() - interval '1 hour', 'm'),
  (:c::uuid, '00000000-0000-0000-0001-000000000003', 2,  200,   now() - interval '2 hours', 'm'),
  (:c::uuid, '00000000-0000-0000-0001-000000000003', 1,  150,   now() - interval '3 hours', 'm');
INSERT INTO public.sales
  SELECT :c::uuid, '00000000-0000-0000-0001-000000000003', 100 + g, g, now() - make_interval(mins => g), 'm' FROM generate_series(1, 10) g;

-- D: the boundary. $500, $400, $300, $200, $100.00, then $99.99 and $5.
INSERT INTO public.sales VALUES
  (:d::uuid, '00000000-0000-0000-0001-000000000004', 5, 500,    now() - interval '1 hour', 'm'),
  (:d::uuid, '00000000-0000-0000-0001-000000000004', 4, 400,    now() - interval '1 hour', 'm'),
  (:d::uuid, '00000000-0000-0000-0001-000000000004', 3, 300,    now() - interval '1 hour', 'm'),
  (:d::uuid, '00000000-0000-0000-0001-000000000004', 2, 200,    now() - interval '1 hour', 'm'),
  (:d::uuid, '00000000-0000-0000-0001-000000000004', 1, 100.00, now() - interval '1 hour', 'm'),
  (:d::uuid, '00000000-0000-0000-0001-000000000004', 99, 99.99, now() - interval '1 hour', 'm'),
  (:d::uuid, '00000000-0000-0000-0001-000000000004', 55, 5,     now() - interval '1 hour', 'm');

CREATE FUNCTION pg_temp.serials(j json) RETURNS text LANGUAGE sql AS
  $$ SELECT string_agg(x->>'serial_number', ',' ORDER BY ord) FROM json_array_elements(j) WITH ORDINALITY q(x, ord) $$;

-- 1. Filled from the first pass: the dearest five, dearest first; the old $9,999 sale is not among them.
SELECT _assert_eq(pg_temp.serials(public.get_top_sales(:a::uuid, now() - interval '30 days', 5)),
  '12,11,10,9,8', 'A: the dearest five of the period, dearest first');
SELECT _assert_eq(pg_temp.serials(public.get_top_sales(:a::uuid, now() - interval '30 days', 12)),
  '12,11,10,9,8,7,6,5,4,3,2,1', 'A: exactly twelve fills a limit of twelve');
SELECT _assert_eq(json_array_length(public.get_top_sales(:a::uuid, now() - interval '30 days', 5))::text,
  '5', 'A: five rows for a limit of five, no row twice');
SELECT _assert_eq(pg_temp.serials(public.get_top_sales(:a::uuid, now() - interval '32 days', 1)),
  '9999', 'A: a longer period does reach the old sale');

-- 2. Not filled: thirteen asks for one more than the first pass holds, so the cheap sales compete.
SELECT _assert_eq((SELECT string_agg(x->>'price_usd', ',' ORDER BY ord) FROM json_array_elements(public.get_top_sales(:a::uuid, now() - interval '30 days', 13)) WITH ORDINALITY q(x, ord)),
  '1200,1100,1000,900,800,700,600,500,400,300,200,100,50', 'A: a limit past the first pass continues into the cheaper sales');
SELECT _assert_eq(pg_temp.serials(public.get_top_sales(:b::uuid, now() - interval '30 days', 5)),
  '3,2,1,120,119', 'B: three dear sales do not fill five; the list is completed, not cut short');
SELECT _assert_eq(pg_temp.serials(public.get_top_sales(:b::uuid, now() - interval '30 days', 3)),
  '3,2,1', 'B: three dear sales fill a limit of three');

-- 3. Missing edition, no edition, another collection.
SELECT _assert_eq(pg_temp.serials(public.get_top_sales(:c::uuid, now() - interval '30 days', 4)),
  '3,2,1,110', 'C: sales without an edition row neither show nor count toward a filled limit');
SELECT _assert_eq(pg_temp.serials(public.get_top_sales(:c::uuid, now() - interval '30 days', 3)),
  '3,2,1', 'C: three sales with an edition fill a limit of three');
SELECT _assert((SELECT bool_and(x->>'player_name' = 'Cy') FROM json_array_elements(public.get_top_sales(:c::uuid, now() - interval '30 days', 50)) x),
  'C: no other collection''s sale appears');

-- 4. The $100 boundary.
SELECT _assert_eq(pg_temp.serials(public.get_top_sales(:d::uuid, now() - interval '30 days', 5)),
  '5,4,3,2,1', 'D: $100.00 is inside the first pass');
SELECT _assert_eq(pg_temp.serials(public.get_top_sales(:d::uuid, now() - interval '30 days', 6)),
  '5,4,3,2,1,99', 'D: $99.99 shows when the list has room');

-- 5. Empty and NULL limit; a $0 sale never shows.
SELECT _assert(public.get_top_sales(:z::uuid, now() - interval '30 days', 5) IS NULL, 'no sales is NULL');
SELECT _assert(public.get_top_sales(:a::uuid, now() + interval '1 day', 5) IS NULL, 'a period with no sales is NULL');
SELECT _assert_eq(json_array_length(public.get_top_sales(:a::uuid, now() - interval '30 days', NULL))::text,
  '312', 'A: a NULL limit returns every sale over $0 in the period');
SELECT _assert_eq(json_array_length(public.get_top_sales(:d::uuid, now() - interval '30 days', 50))::text,
  '7', 'D: a limit past every sale returns each once');
SELECT _assert((SELECT bool_and((x->>'price_usd')::numeric > 0) FROM json_array_elements(public.get_top_sales(:a::uuid, now() - interval '30 days', 400)) x),
  'A: a $0 sale never shows');

-- 6. The row shape, from both passes.
SELECT _assert_eq((SELECT string_agg(k, ',') FROM json_object_keys(public.get_top_sales(:a::uuid, now() - interval '30 days', 5)->0) k),
  'price_usd,sold_at,serial_number,marketplace,player_name,set_name,tier,circulation_count', 'first pass: the eight keys, in order');
SELECT _assert_eq((SELECT string_agg(k, ',') FROM json_object_keys(public.get_top_sales(:b::uuid, now() - interval '30 days', 5)->4) k),
  'price_usd,sold_at,serial_number,marketplace,player_name,set_name,tier,circulation_count', 'original read: the eight keys, in order');
SELECT _assert_eq(public.get_top_sales(:a::uuid, now() - interval '30 days', 1)->0->>'tier', 'RARE', 'tier is carried as text');
SELECT _assert_eq(public.get_top_sales(:a::uuid, now() - interval '30 days', 1)->0->>'circulation_count', '99', 'circulation_count is carried');

-- 7. Sales alike in edition, time and price: each shows once, none is dropped, and the limit holds.
\set f '''00000000-0000-0000-0000-00000000000f'''
INSERT INTO public.sales
  SELECT :f::uuid, '00000000-0000-0000-0001-000000000004', g, 500, date_trunc('hour', now()) - interval '2 hours', 'm' FROM generate_series(1, 3) g;
INSERT INTO public.sales VALUES
  (:f::uuid, '00000000-0000-0000-0001-000000000004', 9, 200, now() - interval '3 hours', 'm'),
  (:z::uuid, '00000000-0000-0000-0001-000000000004', 66, 500, date_trunc('hour', now()) - interval '2 hours', 'm');
SELECT _assert_eq((SELECT string_agg(x->>'serial_number', ',' ORDER BY (x->>'serial_number')::int) FROM json_array_elements(public.get_top_sales(:f::uuid, now() - interval '30 days', 4)) x),
  '1,2,3,9', 'F: three alike sales each show once, beside the cheaper one, and no other collection''s twin');
SELECT _assert_eq((SELECT string_agg(x->>'price_usd', ',') FROM json_array_elements(public.get_top_sales(:f::uuid, now() - interval '30 days', 2)) x),
  '500,500', 'F: alike sales past the limit are cut');

SELECT '✓ get_top_sales: all assertions passed' AS result;

ROLLBACK;
