-- DB invariant: public.panini_apply_last_sales — one batch of a card's newest sale onto its serial row (2027-01-01).
-- It replaced one UPDATE request per card from /api/cron/panini-ingest (146,250 rows rewritten in a day for 9,764 new
-- sales). What must hold: every row ends exactly as the per-card UPDATE left it (400 cards compared below, against that
-- statement run card by card), a row that already holds the sale is not written, an older sale never replaces a newer
-- one, and one unreadable date does not cost the batch its other sales.
--
-- The function DDL below is a VERBATIM copy of the committed migration;
-- __tests__/db-invariants-drift-guard.test.ts fails CI if this copy drifts from it.
-- Runs inside a rolled-back transaction so it leaves no residue.

BEGIN;

CREATE TABLE public.panini_card_serials (
  id bigint PRIMARY KEY, sku text UNIQUE, last_sale_usd numeric, last_sale_at timestamptz, last_sale_preserved_at timestamptz);
-- Production's trigger on this table (panini_preserve_sale_fields): a written sale clears the "preserved" mark.
CREATE FUNCTION public._t_preserve() RETURNS trigger LANGUAGE plpgsql AS $t$
BEGIN
  IF NEW.last_sale_usd IS NULL AND OLD.last_sale_usd IS NOT NULL THEN
    NEW.last_sale_usd := OLD.last_sale_usd; NEW.last_sale_at := OLD.last_sale_at;
    NEW.last_sale_preserved_at := COALESCE(OLD.last_sale_preserved_at, now());
  ELSIF NEW.last_sale_usd IS NOT NULL THEN
    NEW.last_sale_preserved_at := NULL;
  END IF;
  RETURN NEW;
END $t$;
CREATE TRIGGER t BEFORE UPDATE ON public.panini_card_serials FOR EACH ROW EXECUTE FUNCTION public._t_preserve();

-- >>> BEGIN verbatim panini_apply_last_sales (keep byte-identical to the migration) >>>
CREATE OR REPLACE FUNCTION public.panini_apply_last_sales(p_sales jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v jsonb;
BEGIN
  -- One batch of a card's newest sale onto its serial row: [{sku, amount_usd, sold_at, guard}]. It UPDATES only: a sale
  -- carries no edition, so a card not read yet is `missed`, never created.
  --   guard = true  the stamp is strict ISO-UTC: never replace a stored sale with an older one (`stale`).
  --   sold_at null  an undated sale: the price is written, the stored date is left.
  -- A row that already holds the sale is left alone (`unchanged`). It still counts as needing the write while
  -- last_sale_preserved_at is set: trg_panini_preserve_sale_fields clears that mark when a real sale is written.
  WITH raw AS (
    SELECT DISTINCT ON (x.sku) x.sku, x.amount_usd, x.sold_at, COALESCE(x.guard, false) AS guard,
           (x.sold_at IS NULL OR pg_input_is_valid(x.sold_at, 'timestamptz')) AS stamp_ok
    FROM jsonb_to_recordset(p_sales) AS x(sku text, amount_usd numeric, sold_at text, guard boolean)
    WHERE x.sku IS NOT NULL AND x.amount_usd IS NOT NULL
    ORDER BY x.sku
  ), i AS MATERIALIZED (
    -- One unreadable stamp must not cost the batch its other sales.
    SELECT r.sku, r.amount_usd, r.guard, CASE WHEN r.stamp_ok THEN r.sold_at::timestamptz END AS sold_at
    FROM raw r WHERE r.stamp_ok
  ), hit AS MATERIALIZED (
    SELECT s.id, i.sku, i.amount_usd, i.sold_at, i.guard,
           (i.guard AND s.last_sale_at > i.sold_at) IS TRUE AS stale,
           (s.last_sale_usd IS DISTINCT FROM i.amount_usd
            OR (i.sold_at IS NOT NULL AND s.last_sale_at IS DISTINCT FROM i.sold_at)
            OR s.last_sale_preserved_at IS NOT NULL) AS differs
    FROM i JOIN panini_card_serials s ON s.sku = i.sku
  ), locked AS MATERIALIZED (
    -- In one order, so two batches holding the same cards wait for each other instead of deadlocking.
    SELECT s.id, h.amount_usd, h.sold_at, h.guard
    FROM hit h JOIN panini_card_serials s ON s.id = h.id
    WHERE h.differs AND NOT h.stale
    ORDER BY s.id
    FOR UPDATE OF s
  ), upd AS (
    UPDATE panini_card_serials s
       SET last_sale_usd = l.amount_usd, last_sale_at = COALESCE(l.sold_at, s.last_sale_at)
      FROM locked l
     WHERE s.id = l.id AND (NOT l.guard OR s.last_sale_at IS NULL OR s.last_sale_at <= l.sold_at)
    RETURNING 1
  )
  SELECT jsonb_build_object(
    'offered',   (SELECT count(*) FROM raw),
    'written',   (SELECT count(*) FROM upd),
    'unchanged', (SELECT count(*) FROM hit WHERE NOT stale AND NOT differs),
    'stale',     (SELECT count(*) FROM hit WHERE stale),
    'missed',    (SELECT count(*) FROM i) - (SELECT count(*) FROM hit),
    'bad_stamp', (SELECT count(*) FROM raw WHERE NOT stamp_ok)
  ) INTO v;
  RETURN v;
END;
$function$;
-- <<< END verbatim panini_apply_last_sales <<<

INSERT INTO public.panini_card_serials VALUES
  (1, 'new',       NULL, NULL,                   NULL),
  (2, 'same',      5,    '2026-12-01T00:00:00Z', NULL),
  (3, 'marked',    5,    '2026-12-01T00:00:00Z', '2026-12-20T00:00:00Z'),
  (4, 'older',     9,    '2026-12-10T00:00:00Z', NULL),
  (5, 'undated',   7,    '2026-12-01T00:00:00Z', NULL),
  (6, 'bad',       7,    '2026-12-01T00:00:00Z', NULL),
  (7, 'bystander', 3,    '2026-12-01T00:00:00Z', '2026-12-20T00:00:00Z'),
  (8, 'repriced',  3,    '2026-12-01T00:00:00Z', NULL);
CREATE TEMP TABLE was AS SELECT id, xmin::text AS x, ctid::text AS c FROM public.panini_card_serials;

SELECT _assert_eq(public.panini_apply_last_sales('[
  {"sku":"new","amount_usd":12.5,"sold_at":"2026-12-05T00:00:00Z","guard":true},
  {"sku":"same","amount_usd":5,"sold_at":"2026-12-01T00:00:00Z","guard":true},
  {"sku":"marked","amount_usd":5,"sold_at":"2026-12-01T00:00:00Z","guard":true},
  {"sku":"older","amount_usd":1,"sold_at":"2026-12-02T00:00:00Z","guard":true},
  {"sku":"undated","amount_usd":8,"sold_at":null,"guard":false},
  {"sku":"bad","amount_usd":99,"sold_at":"last Tuesday-ish","guard":false},
  {"sku":"repriced","amount_usd":4,"sold_at":"2026-12-01T00:00:00Z","guard":true},
  {"sku":"never-read","amount_usd":1,"sold_at":"2026-12-02T00:00:00Z","guard":true}]'::jsonb)::text,
  '{"offered": 8, "written": 4, "unchanged": 1, "stale": 1, "missed": 1, "bad_stamp": 1}'::jsonb::text, 'each card is counted once, under what happened to it');

SELECT _assert_eq((SELECT string_agg(sku || ':' || last_sale_usd || '@' || to_char(last_sale_at AT TIME ZONE 'UTC', 'MM-DD') || CASE WHEN last_sale_preserved_at IS NOT NULL THEN ':marked' ELSE '' END, ' ' ORDER BY id) FROM public.panini_card_serials),
  'new:12.5@12-05 same:5@12-01 marked:5@12-01 older:9@12-10 undated:8@12-01 bad:7@12-01 bystander:3@12-01:marked repriced:4@12-01',
  'the rows hold the newest sale; an undated one keeps the stored date; a bad date and an older sale change nothing');
SELECT _assert_eq((SELECT string_agg(p.sku, ',' ORDER BY p.id) FROM public.panini_card_serials p JOIN was w USING (id) WHERE p.ctid::text = w.c),
  'same,older,bad,bystander', 'a row that already holds its sale is not rewritten');
SELECT _assert_eq((SELECT count(*) FROM public.panini_card_serials)::text, '8', 'a card not read yet is never created');
SELECT _assert_eq(public.panini_apply_last_sales('[]'::jsonb)->>'written', '0', 'an empty batch writes nothing');

-- The same rows as the statement it replaced, card by card, over 400 random cards.
TRUNCATE public.panini_card_serials;
SELECT setseed(0.42);
INSERT INTO public.panini_card_serials
SELECT g, 'c' || g, CASE WHEN r < 0.3 THEN NULL ELSE 1 + floor(random() * 3) END,
       CASE WHEN r < 0.3 THEN NULL ELSE '2026-12-01T00:00:00Z'::timestamptz + floor(random() * 4) * interval '1 day' END,
       CASE WHEN r > 0.7 THEN '2026-12-20T00:00:00Z'::timestamptz END
FROM (SELECT g, random() AS r FROM generate_series(1, 400) g) x;
CREATE TEMP TABLE sales_in AS
SELECT 'c' || g AS sku, (1 + floor(random() * 3))::numeric AS amount_usd,
       CASE WHEN r < 0.1 THEN NULL ELSE to_char('2026-12-01'::timestamp + floor(random() * 4) * interval '1 day', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') END AS sold_at,
       r > 0.2 AS guard
FROM (SELECT g, random() AS r FROM generate_series(1, 450) g) x;
UPDATE sales_in SET guard = false WHERE sold_at IS NULL;
CREATE TEMP TABLE expected (LIKE public.panini_card_serials);
INSERT INTO expected SELECT * FROM public.panini_card_serials;
CREATE TRIGGER t BEFORE UPDATE ON expected FOR EACH ROW EXECUTE FUNCTION public._t_preserve();
DO $d$
DECLARE r record;
BEGIN
  FOR r IN SELECT * FROM sales_in LOOP
    IF r.sold_at IS NULL THEN UPDATE expected SET last_sale_usd = r.amount_usd WHERE sku = r.sku;
    ELSIF NOT r.guard THEN UPDATE expected SET last_sale_usd = r.amount_usd, last_sale_at = r.sold_at::timestamptz WHERE sku = r.sku;
    ELSE UPDATE expected SET last_sale_usd = r.amount_usd, last_sale_at = r.sold_at::timestamptz
          WHERE sku = r.sku AND (last_sale_at IS NULL OR last_sale_at <= r.sold_at::timestamptz);
    END IF;
  END LOOP;
END $d$;
CREATE TEMP TABLE got AS SELECT public.panini_apply_last_sales((SELECT jsonb_agg(to_jsonb(s)) FROM sales_in s)) AS r;
SELECT _assert_eq((SELECT count(*) FROM (TABLE expected EXCEPT TABLE public.panini_card_serials) d)::text, '0', 'every row ends as the per-card UPDATE left it');
SELECT _assert_eq((SELECT (r->>'written')::int + (r->>'unchanged')::int + (r->>'stale')::int FROM got)::text, '400', 'every card read is counted once');
SELECT _assert_eq((SELECT (r->>'missed')::int FROM got)::text, '50', 'the 50 cards not read yet are the misses');
SELECT _assert_eq((SELECT (r->>'unchanged')::int > 10 AND (r->>'stale')::int > 10 AND (r->>'written')::int > 10 FROM got)::text, 'true', 'the sample exercises all three outcomes');

SELECT '✓ panini_apply_last_sales: all assertions passed' AS result;

ROLLBACK;
