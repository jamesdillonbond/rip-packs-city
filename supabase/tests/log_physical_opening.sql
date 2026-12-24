-- DB invariant: packs a collector opened (2026-12-24).
-- log_physical_opening: the same id twice is one opening and adds no card twice; a card from another set, or a printing
-- the card does not have, refuses the whole save; both prices are frozen on the day; an unpriced pull is counted, never
-- $0; no pack price is NULL, never 0; someone else's opening id is refused.
-- get_set_pack_price: the plain booster pack only, newest price from the last 14 days, NULL when there is none.
--
-- The function DDL below is a VERBATIM copy of the committed migration; __tests__/db-invariants-drift-guard.test.ts
-- fails CI if this copy drifts from it. Runs inside a rolled-back transaction.

BEGIN;

CREATE TABLE public.tcg_singles (id uuid PRIMARY KEY, game text, group_id int, group_name text, name text, card_number text);
CREATE TABLE public.tcg_single_prices (single_id uuid, sub_type text, market_usd numeric, PRIMARY KEY (single_id, sub_type));
CREATE TABLE public.sealed_products (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), group_id int, product_type text, name text);
CREATE TABLE public.sealed_price_snapshots (product_id uuid, snapshot_date date, market_usd numeric);
CREATE TABLE public.physical_card_claims (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid, kind text, tcg_single_id uuid,
  added_via text, quantity int, printing text, updated_at timestamptz DEFAULT now());
CREATE UNIQUE INDEX physical_card_claims_one_raw_printing
  ON public.physical_card_claims (user_id, tcg_single_id, (coalesce(printing, ''))) WHERE kind = 'raw';
CREATE TABLE public.physical_openings (id uuid PRIMARY KEY, user_id uuid NOT NULL, game text, group_id int, set_name text, packs int,
  pack_usd numeric, pulls jsonb, pulls_usd numeric, pulls_count int, pulls_unpriced int, added_to_collection boolean, opened_at timestamptz DEFAULT now());

-- >>> BEGIN verbatim get_set_pack_price (keep byte-identical to the migration) >>>
CREATE OR REPLACE FUNCTION public.get_set_pack_price(p_group_id int)
RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT jsonb_build_object('name', p.name, 'market_usd', s.market_usd, 'priced_on', s.snapshot_date)
    FROM public.sealed_products p
    CROSS JOIN LATERAL (
      SELECT x.market_usd, x.snapshot_date FROM public.sealed_price_snapshots x
       WHERE x.product_id = p.id AND x.snapshot_date >= current_date - 14 AND x.market_usd > 0
       ORDER BY x.snapshot_date DESC, x.market_usd LIMIT 1) s
   WHERE p.group_id = p_group_id AND p.product_type = 'booster_pack'
     AND p.name ~* 'booster pack$' AND p.name !~* 'sleeved|blister|bundle|fun pack'
   ORDER BY s.market_usd, p.id LIMIT 1
$$;
-- <<< END verbatim get_set_pack_price <<<

-- >>> BEGIN verbatim log_physical_opening (keep byte-identical to the migration) >>>
CREATE OR REPLACE FUNCTION public.log_physical_opening(p_id uuid, p_user_id uuid, p_group_id int, p_packs int, p_pulls jsonb, p_add boolean)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_set record;
  v_pulls jsonb;
  v_n int;
  v_row public.physical_openings%ROWTYPE;
BEGIN
  -- One save at a time per collector, so the cap and the repeat check cannot race.
  PERFORM pg_advisory_xact_lock(hashtextextended('physical_openings:' || p_user_id::text, 0));
  SELECT * INTO v_row FROM public.physical_openings WHERE id = p_id;
  IF FOUND THEN
    IF v_row.user_id <> p_user_id THEN RAISE EXCEPTION 'opening id in use' USING ERRCODE = '22023'; END IF;
    RETURN to_jsonb(v_row) - 'user_id';
  END IF;
  IF (SELECT count(*) FROM public.physical_openings WHERE user_id = p_user_id) >= 2000 THEN
    RAISE EXCEPTION 'physical_openings row cap reached' USING ERRCODE = 'P0001';
  END IF;

  SELECT s.game, s.group_name INTO v_set FROM public.tcg_singles s WHERE s.group_id = p_group_id LIMIT 1;
  IF NOT FOUND THEN RAISE EXCEPTION 'unknown set' USING ERRCODE = '22023'; END IF;

  -- Every pull must be a card of this set in a printing it has; one that is not refuses the whole save.
  SELECT count(*), jsonb_agg(jsonb_build_object('single_id', s.id, 'name', s.name, 'card_number', s.card_number,
           'printing', p.sub_type, 'quantity', r.q, 'market_usd', p.market_usd) ORDER BY p.market_usd DESC NULLS LAST, s.id)
         FILTER (WHERE s.id IS NOT NULL AND (r.printing IS NULL OR p.sub_type IS NOT NULL))
    INTO v_n, v_pulls
    FROM (SELECT x.single_id, x.printing, least(999, sum(greatest(1, coalesce(x.quantity, 1))))::int AS q
            FROM jsonb_to_recordset(p_pulls) AS x(single_id uuid, printing text, quantity int) GROUP BY 1, 2) r
    LEFT JOIN public.tcg_singles s ON s.id = r.single_id AND s.group_id = p_group_id
    LEFT JOIN public.tcg_single_prices p ON p.single_id = s.id AND p.sub_type = r.printing;
  IF coalesce(jsonb_array_length(v_pulls), 0) <> v_n THEN
    RAISE EXCEPTION 'a pull is not a card of this set' USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.physical_openings (id, user_id, game, group_id, set_name, packs, pack_usd, pulls, pulls_usd, pulls_count, pulls_unpriced, added_to_collection)
  SELECT p_id, p_user_id, v_set.game, p_group_id, v_set.group_name, p_packs,
         (public.get_set_pack_price(p_group_id)->>'market_usd')::numeric, coalesce(v_pulls, '[]'::jsonb),
         sum(e.quantity * e.market_usd), coalesce(sum(e.quantity), 0), coalesce(sum(e.quantity) FILTER (WHERE e.market_usd IS NULL), 0), p_add
    FROM jsonb_to_recordset(coalesce(v_pulls, '[]'::jsonb)) AS e(quantity int, market_usd numeric)
  RETURNING * INTO v_row;

  IF p_add AND v_n > 0 THEN
    INSERT INTO public.physical_card_claims AS c (user_id, kind, tcg_single_id, added_via, quantity, printing)
    SELECT p_user_id, 'raw', e.single_id, 'checklist', e.quantity, e.printing
      FROM jsonb_to_recordset(v_pulls) AS e(single_id uuid, quantity int, printing text)
    ON CONFLICT (user_id, tcg_single_id, (coalesce(printing, ''))) WHERE kind = 'raw'
    DO UPDATE SET quantity = least(999, c.quantity + excluded.quantity), updated_at = now();
  END IF;
  RETURN to_jsonb(v_row) - 'user_id';
END $$;
-- <<< END verbatim log_physical_opening <<<

INSERT INTO public.tcg_singles VALUES
  ('10000000-0000-0000-0000-000000000001', 'pokemon', 9, 'Set', 'Caterpie', '1/3'),
  ('10000000-0000-0000-0000-000000000002', 'pokemon', 9, 'Set', 'Metapod', '2/3'),
  ('10000000-0000-0000-0000-000000000003', 'pokemon', 8, 'Other', 'Elsewhere', '1/9');
INSERT INTO public.tcg_single_prices VALUES
  ('10000000-0000-0000-0000-000000000001', 'Normal', 1), ('10000000-0000-0000-0000-000000000001', 'Reverse Holofoil', 5),
  ('10000000-0000-0000-0000-000000000002', 'Normal', NULL), ('10000000-0000-0000-0000-000000000003', 'Normal', 50);
INSERT INTO public.sealed_products (id, group_id, product_type, name) VALUES
  ('20000000-0000-0000-0000-000000000001', 9, 'booster_pack', 'Set Booster Pack'),
  ('20000000-0000-0000-0000-000000000002', 9, 'booster_pack', 'Set Sleeved Booster Pack'),
  ('20000000-0000-0000-0000-000000000003', 8, 'booster_pack', 'Other Booster Pack');
INSERT INTO public.sealed_price_snapshots VALUES
  ('20000000-0000-0000-0000-000000000001', current_date - 3, 3), ('20000000-0000-0000-0000-000000000001', current_date, 4),
  ('20000000-0000-0000-0000-000000000002', current_date, 2), ('20000000-0000-0000-0000-000000000003', current_date - 30, 9);

DO $$
DECLARE
  me uuid := '00000000-0000-0000-0000-000000000001';
  op uuid := '30000000-0000-0000-0000-000000000001';
  pulls jsonb := '[{"single_id":"10000000-0000-0000-0000-000000000001","printing":"Reverse Holofoil","quantity":1},
                   {"single_id":"10000000-0000-0000-0000-000000000001","printing":"Reverse Holofoil","quantity":1},
                   {"single_id":"10000000-0000-0000-0000-000000000002","printing":"Normal","quantity":3}]';
  j jsonb;
  bad jsonb;
BEGIN
  IF public.get_set_pack_price(9)->>'market_usd' <> '4' THEN RAISE EXCEPTION 'plain pack, newest price: %', public.get_set_pack_price(9); END IF;
  IF public.get_set_pack_price(8) IS NOT NULL THEN RAISE EXCEPTION 'a month-old price is no price'; END IF;

  j := public.log_physical_opening(op, me, 9, 6, pulls, true);
  IF concat_ws('/', j->>'packs', j->>'pack_usd', j->>'pulls_usd', j->>'pulls_count', j->>'pulls_unpriced') <> '6/4/10/5/3' THEN RAISE EXCEPTION 'first save: %', j; END IF;
  IF j ? 'user_id' THEN RAISE EXCEPTION 'the answer carries the user id'; END IF;
  IF (SELECT string_agg(printing || quantity, ',' ORDER BY printing) FROM public.physical_card_claims) <> 'Normal3,Reverse Holofoil2' THEN RAISE EXCEPTION 'cards added once each'; END IF;

  -- The same id again, after prices moved: the saved opening comes back, unchanged, and nothing is added twice.
  UPDATE public.tcg_single_prices SET market_usd = 99;
  IF public.log_physical_opening(op, me, 9, 6, pulls, true) <> j THEN RAISE EXCEPTION 'a repeat must return the saved opening'; END IF;
  IF (SELECT count(*) FROM public.physical_openings) <> 1 OR (SELECT sum(quantity) FROM public.physical_card_claims) <> 5 THEN RAISE EXCEPTION 'a repeat was counted twice'; END IF;

  FOREACH bad IN ARRAY ARRAY['[{"single_id":"10000000-0000-0000-0000-000000000003","printing":"Normal","quantity":1}]'::jsonb,
                             '[{"single_id":"10000000-0000-0000-0000-000000000001","printing":"Foil of Lies","quantity":1}]'::jsonb] LOOP
    BEGIN
      PERFORM public.log_physical_opening(gen_random_uuid(), me, 9, 1, pulls || bad, true);
      RAISE EXCEPTION 'accepted %', bad USING ERRCODE = 'ZZZZZ';
    EXCEPTION WHEN invalid_parameter_value THEN NULL;
    END;
  END LOOP;
  BEGIN
    PERFORM public.log_physical_opening(op, '00000000-0000-0000-0000-000000000002', 9, 1, '[]', false);
    RAISE EXCEPTION 'another collector used this id' USING ERRCODE = 'ZZZZZ';
  EXCEPTION WHEN invalid_parameter_value THEN NULL;
  END;
  IF (SELECT count(*) FROM public.physical_openings) <> 1 THEN RAISE EXCEPTION 'a refused save left a row'; END IF;

  j := public.log_physical_opening('30000000-0000-0000-0000-000000000002', me, 8, 1, '[]', false);
  IF j->>'pack_usd' IS NOT NULL OR j->>'pulls_usd' IS NOT NULL OR j->>'pulls_count' <> '0' THEN RAISE EXCEPTION 'nothing tapped, no pack price: %', j; END IF;
  IF (SELECT sum(quantity) FROM public.physical_card_claims) <> 5 THEN RAISE EXCEPTION 'not asked to add, nothing added'; END IF;
END $$;

ROLLBACK;
