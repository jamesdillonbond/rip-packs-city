-- DB invariant: physical cards on a public profile (2026-12-24).
-- get_public_physical_cards answers NULL unless the collector opted in (no row, 'off' and a stranger all read the same);
-- 'cards' carries no price of any kind; 'value' prices a stated printing at its own price and an unsaid one at the
-- LOWEST and counts what has no price; a cert number, claim id or user id is never in the answer; an unverified slab is
-- left out.
--
-- The function DDL below is a VERBATIM copy of the committed migration; __tests__/db-invariants-drift-guard.test.ts
-- fails CI if this copy drifts from it. Runs inside a rolled-back transaction.

BEGIN;

CREATE TABLE public.tcg_singles (id uuid PRIMARY KEY, game text, group_id int, group_name text, name text, card_number text, image_url text);
CREATE TABLE public.tcg_single_prices (single_id uuid, sub_type text, market_usd numeric, PRIMARY KEY (single_id, sub_type));
CREATE TABLE public.physical_card_claims (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid, kind text, tcg_single_id uuid,
  quantity int DEFAULT 1, printing text, grader text, cert_number text, grade text, verified_by text, verified_subject text,
  verified_year text, verified_set text, verified_card_number text, created_at timestamptz DEFAULT now());
CREATE TABLE public.physical_profile_settings (user_id uuid PRIMARY KEY, visibility text);

-- >>> BEGIN verbatim get_public_physical_cards (keep byte-identical to the migration) >>>
CREATE OR REPLACE FUNCTION public.get_public_physical_cards(p_user_id uuid)
RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  WITH v AS (
    SELECT visibility = 'value' AS show_value
      FROM public.physical_profile_settings WHERE user_id = p_user_id AND visibility IN ('cards', 'value')
  ), mine AS (
    SELECT s.game, s.group_id, s.group_name, s.name, s.card_number, s.image_url, c.printing, c.quantity, c.created_at, c.id, pr.market_usd
      FROM public.physical_card_claims c
      JOIN public.tcg_singles s ON s.id = c.tcg_single_id
      LEFT JOIN LATERAL (
        SELECT p.market_usd FROM public.tcg_single_prices p
         WHERE p.single_id = s.id AND p.market_usd IS NOT NULL AND (c.printing IS NULL OR p.sub_type = c.printing)
         ORDER BY p.market_usd LIMIT 1) pr ON true
     WHERE c.user_id = p_user_id AND c.kind = 'raw' AND EXISTS (SELECT 1 FROM v)
  ), slabs AS (
    SELECT c.* FROM public.physical_card_claims c
     WHERE c.user_id = p_user_id AND c.kind = 'graded' AND c.verified_by IS NOT NULL AND EXISTS (SELECT 1 FROM v)
  )
  SELECT jsonb_build_object(
    'show_value', v.show_value,
    'copies', (SELECT coalesce(sum(quantity), 0)::int FROM mine),
    'cards', (SELECT count(*)::int FROM mine),
    'sets', (SELECT count(DISTINCT (game, group_id))::int FROM mine),
    'slabs', (SELECT count(*)::int FROM slabs),
    'value_usd', CASE WHEN v.show_value THEN (SELECT sum(quantity * market_usd) FROM mine) END,
    'unpriced_copies', CASE WHEN v.show_value THEN (SELECT coalesce(sum(quantity) FILTER (WHERE market_usd IS NULL), 0)::int FROM mine) END,
    'top_cards', (
      SELECT coalesce(jsonb_agg(jsonb_build_object('name', t.name, 'set_name', t.group_name, 'card_number', t.card_number,
               'image_url', t.image_url, 'printing', t.printing, 'quantity', t.quantity,
               'market_usd', CASE WHEN v.show_value THEN t.market_usd END) ORDER BY t.rn), '[]'::jsonb)
        FROM (SELECT m.*, row_number() OVER (ORDER BY m.market_usd DESC NULLS LAST, m.created_at DESC, m.id) AS rn FROM mine m) t
       WHERE t.rn <= 12),
    'top_slabs', (
      SELECT coalesce(jsonb_agg(jsonb_build_object('grader', t.grader, 'grade', t.grade, 'subject', t.verified_subject,
               'year', t.verified_year, 'set_name', t.verified_set, 'card_number', t.verified_card_number) ORDER BY t.rn), '[]'::jsonb)
        FROM (SELECT s.*, row_number() OVER (ORDER BY s.created_at DESC, s.id) AS rn FROM slabs s) t
       WHERE t.rn <= 12))
    FROM v
$$;
-- <<< END verbatim get_public_physical_cards <<<

INSERT INTO public.tcg_singles SELECT ('10000000-0000-0000-0000-0000000000' || lpad(i::text, 2, '0'))::uuid, 'pokemon', 9, 'Set', 'Card ' || i, i || '/20', NULL
  FROM generate_series(1, 20) i;
INSERT INTO public.tcg_single_prices VALUES
  ('10000000-0000-0000-0000-000000000001', 'Normal', 1), ('10000000-0000-0000-0000-000000000001', 'Reverse Holofoil', 5),
  ('10000000-0000-0000-0000-000000000002', 'Holofoil', 100), ('10000000-0000-0000-0000-000000000003', 'Normal', NULL);
INSERT INTO public.physical_card_claims (user_id, kind, tcg_single_id, quantity, printing) VALUES
  ('00000000-0000-0000-0000-000000000001', 'raw', '10000000-0000-0000-0000-000000000001', 2, 'Reverse Holofoil'),
  ('00000000-0000-0000-0000-000000000001', 'raw', '10000000-0000-0000-0000-000000000001', 1, NULL),
  ('00000000-0000-0000-0000-000000000001', 'raw', '10000000-0000-0000-0000-000000000002', 1, 'Holofoil'),
  ('00000000-0000-0000-0000-000000000001', 'raw', '10000000-0000-0000-0000-000000000003', 4, 'Normal'),
  ('00000000-0000-0000-0000-000000000002', 'raw', '10000000-0000-0000-0000-000000000002', 7, 'Holofoil');
INSERT INTO public.physical_card_claims (user_id, kind, grader, cert_number, grade, verified_by, verified_subject) VALUES
  ('00000000-0000-0000-0000-000000000001', 'graded', 'psa', '84704893', 'GEM MT 10', 'psa', 'LILLARD'),
  ('00000000-0000-0000-0000-000000000001', 'graded', 'psa', '84704894', 'MINT 9', NULL, 'NOT CHECKED');

DO $$
DECLARE
  me uuid := '00000000-0000-0000-0000-000000000001';
  j jsonb;
BEGIN
  IF public.get_public_physical_cards(me) IS NOT NULL THEN RAISE EXCEPTION 'no setting must show nothing'; END IF;
  INSERT INTO public.physical_profile_settings VALUES (me, 'off');
  IF public.get_public_physical_cards(me) IS NOT NULL THEN RAISE EXCEPTION 'off must show nothing'; END IF;

  UPDATE public.physical_profile_settings SET visibility = 'cards';
  j := public.get_public_physical_cards(me);
  IF concat_ws('/', j->>'copies', j->>'cards', j->>'sets', j->>'slabs') <> '8/4/1/1' THEN RAISE EXCEPTION 'counts: %', j; END IF;
  IF j->>'value_usd' IS NOT NULL OR j->>'unpriced_copies' IS NOT NULL
     OR EXISTS (SELECT 1 FROM jsonb_array_elements(j->'top_cards') c WHERE c->>'market_usd' IS NOT NULL) THEN
    RAISE EXCEPTION 'a price leaked into the cards-only view: %', j; END IF;
  IF j::text ~ '8470489' OR j::text LIKE '%' || me::text || '%' OR j::text ~ 'NOT CHECKED' OR j ? 'id' THEN
    RAISE EXCEPTION 'something private or unverified is in the public answer: %', j; END IF;

  UPDATE public.physical_profile_settings SET visibility = 'value';
  j := public.get_public_physical_cards(me);
  IF j->>'value_usd' <> '111' THEN RAISE EXCEPTION '2 reverse holos at 5, one unsaid at the lowest (1), one at 100: %', j->>'value_usd'; END IF;
  IF j->>'unpriced_copies' <> '4' THEN RAISE EXCEPTION 'unpriced copies are counted: %', j->>'unpriced_copies'; END IF;
  IF j->'top_cards'->0->>'market_usd' <> '100' OR j->'top_cards'->3->>'market_usd' IS NOT NULL THEN RAISE EXCEPTION 'dearest first, unpriced last: %', j->'top_cards'; END IF;
  IF public.get_public_physical_cards('00000000-0000-0000-0000-000000000002') IS NOT NULL THEN RAISE EXCEPTION 'one collector opting in must not show another'; END IF;

  INSERT INTO public.physical_card_claims (user_id, kind, tcg_single_id, printing)
    SELECT me, 'raw', id, 'Normal' FROM public.tcg_singles WHERE card_number ~ '^(1[0-9]|20)/';
  j := public.get_public_physical_cards(me);
  IF jsonb_array_length(j->'top_cards') <> 12 OR j->>'cards' <> '15' THEN RAISE EXCEPTION 'twelve listed, all counted: % of %', jsonb_array_length(j->'top_cards'), j->>'cards'; END IF;
END $$;

ROLLBACK;
