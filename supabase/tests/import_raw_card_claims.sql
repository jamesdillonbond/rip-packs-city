-- DB invariant: physical-card import and set values (2026-12-24).
-- import_raw_card_claims SETS counts: the same file twice changes nothing, two lines of one card add up, a printing the
-- card does not have is dropped (or filled when there is only one), and a row naming no catalogue card is counted.
-- get_physical_collection_sets: a stated printing is priced at its own price and never another's; an unsaid one at the
-- LOWEST; an unpriced copy is counted, never $0 worth; one collector never sees another's cards.
--
-- The function DDL below is a VERBATIM copy of the committed migration; __tests__/db-invariants-drift-guard.test.ts
-- fails CI if this copy drifts from it. Runs inside a rolled-back transaction.

BEGIN;

CREATE TABLE public.tcg_singles (id uuid PRIMARY KEY, game text, group_id int, group_name text, group_published_on date, name text, number_key text);
CREATE TABLE public.tcg_single_prices (single_id uuid, sub_type text, market_usd numeric, PRIMARY KEY (single_id, sub_type));
CREATE TABLE public.physical_card_claims (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid, kind text, tcg_single_id uuid,
  added_via text, quantity int, printing text, updated_at timestamptz DEFAULT now());
CREATE UNIQUE INDEX physical_card_claims_one_raw_printing
  ON public.physical_card_claims (user_id, tcg_single_id, (coalesce(printing, ''))) WHERE kind = 'raw';

-- >>> BEGIN verbatim import_raw_card_claims (keep byte-identical to the migration) >>>
CREATE OR REPLACE FUNCTION public.import_raw_card_claims(p_user_id uuid, p_rows jsonb)
RETURNS TABLE (added int, updated int, unchanged int, skipped int)
LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  WITH r AS (
    SELECT x.single_id, x.printing, greatest(1, coalesce(x.quantity, 1)) AS q, s.id AS sid
      FROM jsonb_to_recordset(p_rows) AS x(single_id uuid, printing text, quantity int)
      LEFT JOIN public.tcg_singles s ON s.id = x.single_id
  ), k AS (
    SELECT r.sid, r.q,
           coalesce(
             (SELECT p.sub_type FROM public.tcg_single_prices p WHERE p.single_id = r.sid AND p.sub_type = r.printing),
             (SELECT min(p.sub_type) FROM public.tcg_single_prices p WHERE p.single_id = r.sid HAVING count(*) = 1)) AS pr
      FROM r WHERE r.sid IS NOT NULL
  ), agg AS (
    SELECT sid, pr, least(999, sum(q))::int AS q FROM k GROUP BY sid, pr
  ), ins AS (
    INSERT INTO public.physical_card_claims AS c (user_id, kind, tcg_single_id, added_via, quantity, printing)
    SELECT p_user_id, 'raw', a.sid, 'import', a.q, a.pr FROM agg a
    ON CONFLICT (user_id, tcg_single_id, (coalesce(printing, ''))) WHERE kind = 'raw'
    DO UPDATE SET quantity = excluded.quantity, updated_at = now() WHERE c.quantity <> excluded.quantity
    RETURNING (xmax = 0) AS is_new
  )
  SELECT (SELECT count(*) FROM ins WHERE is_new)::int,
         (SELECT count(*) FROM ins WHERE NOT is_new)::int,
         ((SELECT count(*) FROM agg) - (SELECT count(*) FROM ins))::int,
         (SELECT count(*) FROM r WHERE sid IS NULL)::int
$$;
-- <<< END verbatim import_raw_card_claims <<<

-- >>> BEGIN verbatim get_physical_collection_sets (keep byte-identical to the migration) >>>
CREATE OR REPLACE FUNCTION public.get_physical_collection_sets(p_user_id uuid)
RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  WITH mine AS (
    SELECT c.tcg_single_id AS sid, c.printing, c.quantity, s.game, s.group_id, pr.market_usd, np.n AS n_printings
      FROM public.physical_card_claims c
      JOIN public.tcg_singles s ON s.id = c.tcg_single_id
      LEFT JOIN LATERAL (
        SELECT p.market_usd FROM public.tcg_single_prices p
         WHERE p.single_id = s.id AND p.market_usd IS NOT NULL AND (c.printing IS NULL OR p.sub_type = c.printing)
         ORDER BY p.market_usd LIMIT 1) pr ON true
      CROSS JOIN LATERAL (SELECT count(*)::int AS n FROM public.tcg_single_prices p WHERE p.single_id = s.id) np
     WHERE c.user_id = p_user_id AND c.kind = 'raw'
  ), g AS (
    SELECT DISTINCT game, group_id FROM mine
  ), cat AS (
    SELECT s.id, s.game, s.group_id, s.group_name, s.group_published_on,
           CASE WHEN s.number_key ~ '^[0-9]{1,4}/[0-9]{1,4}$'
                 AND split_part(s.number_key, '/', 1)::int BETWEEN 1 AND split_part(s.number_key, '/', 2)::int
                THEN split_part(s.number_key, '/', 1)::int END AS base_no,
           greatest(1, (SELECT count(*) FROM public.tcg_single_prices p WHERE p.single_id = s.id))::int AS n_printings,
           EXISTS (SELECT 1 FROM mine m WHERE m.sid = s.id) AS owned
      FROM g JOIN public.tcg_singles s ON s.game = g.game AND s.group_id = g.group_id
  ), per_cat AS (
    SELECT game, group_id, max(group_name) AS set_name, max(group_published_on) AS released_on,
           NULLIF(count(DISTINCT base_no), 0)::int AS base_total,
           count(DISTINCT base_no) FILTER (WHERE owned)::int AS base_owned,
           count(*)::int AS cards_total, count(*) FILTER (WHERE owned)::int AS cards_owned,
           sum(n_printings)::int AS printings_total
      FROM cat GROUP BY game, group_id
  ), per_mine AS (
    SELECT game, group_id, sum(quantity)::int AS copies,
           coalesce(sum(quantity) FILTER (WHERE market_usd IS NULL), 0)::int AS unpriced_copies,
           sum(quantity * market_usd) AS value_usd,
           count(*) FILTER (WHERE printing IS NOT NULL OR n_printings <= 1)::int AS printings_owned,
           count(*) FILTER (WHERE printing IS NULL AND n_printings > 1)::int AS unsaid
      FROM mine GROUP BY game, group_id
  )
  SELECT coalesce(jsonb_agg(jsonb_build_object(
           'game', c.game, 'group_id', c.group_id, 'set_name', c.set_name, 'released_on', c.released_on,
           'base_total', c.base_total, 'base_owned', CASE WHEN c.base_total IS NOT NULL THEN c.base_owned END,
           'cards_total', c.cards_total, 'cards_owned', c.cards_owned,
           'printings_total', c.printings_total, 'printings_owned', m.printings_owned, 'unsaid', m.unsaid,
           'copies', m.copies, 'unpriced_copies', m.unpriced_copies, 'value_usd', m.value_usd
         ) ORDER BY m.value_usd DESC NULLS LAST, c.group_id), '[]'::jsonb)
    FROM per_cat c JOIN per_mine m USING (game, group_id)
$$;
-- <<< END verbatim get_physical_collection_sets <<<

INSERT INTO public.tcg_singles VALUES
  ('10000000-0000-0000-0000-000000000001', 'pokemon', 9, 'Set', '2025-03-28', 'Caterpie', '1/3'),
  ('10000000-0000-0000-0000-000000000002', 'pokemon', 9, 'Set', '2025-03-28', 'Metapod', '2/3'),
  ('10000000-0000-0000-0000-000000000003', 'pokemon', 9, 'Set', '2025-03-28', 'Metapod (Poke Ball Pattern)', '2/3'),
  ('10000000-0000-0000-0000-000000000004', 'pokemon', 9, 'Set', '2025-03-28', 'Secret', '4/3');
INSERT INTO public.tcg_single_prices VALUES
  ('10000000-0000-0000-0000-000000000001', 'Normal', 1), ('10000000-0000-0000-0000-000000000001', 'Reverse Holofoil', 5),
  ('10000000-0000-0000-0000-000000000002', 'Normal', 2), ('10000000-0000-0000-0000-000000000002', 'Reverse Holofoil', NULL),
  ('10000000-0000-0000-0000-000000000004', 'Holofoil', 100);

DO $$
DECLARE
  me uuid := '00000000-0000-0000-0000-000000000001';
  r record;
  s jsonb;
  f jsonb := '[{"single_id":"10000000-0000-0000-0000-000000000001","printing":"Reverse Holofoil","quantity":2},
               {"single_id":"10000000-0000-0000-0000-000000000001","printing":"Reverse Holofoil","quantity":1},
               {"single_id":"10000000-0000-0000-0000-000000000001","printing":"Gold","quantity":1},
               {"single_id":"10000000-0000-0000-0000-000000000002","printing":"Reverse Holofoil","quantity":4},
               {"single_id":"10000000-0000-0000-0000-000000000004","printing":null,"quantity":1},
               {"single_id":"90000000-0000-0000-0000-000000000009","quantity":1}]';
BEGIN
  SELECT * INTO r FROM public.import_raw_card_claims(me, f);
  PERFORM _assert_eq(concat_ws('/', r.added, r.updated, r.unchanged, r.skipped), '4/0/0/1', 'first import: four card-printings, one unknown card counted');
  SELECT * INTO r FROM public.import_raw_card_claims(me, f);
  PERFORM _assert_eq(concat_ws('/', r.added, r.updated, r.unchanged, r.skipped), '0/0/4/1', 'the same file again changes nothing');
  PERFORM _assert_eq((SELECT quantity::text FROM public.physical_card_claims WHERE printing = 'Reverse Holofoil' AND tcg_single_id = '10000000-0000-0000-0000-000000000001'), '3', 'two lines of one card add up');
  PERFORM _assert_eq((SELECT printing FROM public.physical_card_claims WHERE tcg_single_id = '10000000-0000-0000-0000-000000000004'), 'Holofoil', 'a one-printing card is filled in');
  PERFORM _assert_eq((SELECT count(*)::text FROM public.physical_card_claims WHERE printing IS NULL), '1', 'a printing the card does not have is dropped, the card kept');

  s := public.get_physical_collection_sets(me)->0;
  PERFORM _assert_eq(s->>'value_usd', '116', '3 reverse holos at 5, one unsaid at the LOWEST (1), one Holofoil at 100');
  PERFORM _assert_eq(s->>'unpriced_copies', '4', 'the unpriced reverse holos are counted, not priced as Normal');
  PERFORM _assert_eq(concat_ws('/', s->>'base_owned', s->>'base_total'), '2/2', 'two versions of one number are one slot; the secret is not in the numbered set');
  PERFORM _assert_eq(concat_ws('/', s->>'cards_owned', s->>'cards_total'), '3/4', 'every card counts versions and secrets');
  PERFORM _assert_eq(concat_ws('/', s->>'printings_owned', s->>'printings_total', s->>'unsaid'), '3/6/1', 'an unsaid printing fills no printing slot');
  PERFORM _assert_eq(jsonb_array_length(public.get_physical_collection_sets('00000000-0000-0000-0000-000000000002'))::text, '0', 'another collector sees none of it');
END $$;

ROLLBACK;
