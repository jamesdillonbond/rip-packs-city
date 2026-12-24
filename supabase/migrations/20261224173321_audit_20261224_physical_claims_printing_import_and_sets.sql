-- 2026-12-24 — physical cards, part 2 (Trevor 7:48 AM PT: "continuing to build out features, roadmaps, research, and
-- anything else related to physical cards"). Three things the preview could not do:
--   1. PRINTING on a raw claim. A Pokémon card is sold as Normal / Holofoil / Reverse Holofoil (17,498 catalogue cards
--      have more than one), and the page priced every copy as its main printing. NULL = the collector did not say.
--   2. IMPORT from another app's CSV: match_tcg_import (TCGplayer Product ID = our source_product_id, or
--      set + number + name) and import_raw_card_claims (sets counts, so the same file twice changes nothing).
--   3. SETS: per-set progress three ways — numbered set, every card, every printing — and a checklist.
-- All functions are service_role only. No value is stored; nothing here joins into RPC FMV.
-- physical_card_claims held 0 rows when this was written (2026-12-24 7:49 AM PT).
SET LOCAL lock_timeout = '3s';

CREATE INDEX IF NOT EXISTS tcg_singles_number_head ON public.tcg_singles (game, (split_part(number_key, '/', 1)));

ALTER TABLE public.physical_card_claims ADD COLUMN IF NOT EXISTS printing text;
ALTER TABLE public.physical_card_claims
  ADD CONSTRAINT physical_card_claims_printing_check CHECK (printing IS NULL OR (kind = 'raw' AND length(printing) BETWEEN 1 AND 40));
ALTER TABLE public.physical_card_claims DROP CONSTRAINT physical_card_claims_added_via_check;
ALTER TABLE public.physical_card_claims
  ADD CONSTRAINT physical_card_claims_added_via_check CHECK (added_via IN ('scan', 'typed', 'cert', 'import', 'checklist'));
-- One row per user per card PER PRINTING (NULL printing is its own row).
CREATE UNIQUE INDEX IF NOT EXISTS physical_card_claims_one_raw_printing
  ON public.physical_card_claims (user_id, tcg_single_id, (coalesce(printing, ''))) WHERE kind = 'raw';
DROP INDEX IF EXISTS public.physical_card_claims_one_raw_row;

COMMENT ON COLUMN public.physical_card_claims.printing IS
  'TCGplayer printing (tcg_single_prices.sub_type: Normal, Holofoil, Reverse Holofoil, 1st Edition …) the collector says this copy is. NULL = not said; filled automatically only when the card has exactly one printing.';

-- Cap 2,000 → 5,000 (an imported collection is often over 2,000 cards), and a row that already exists is never refused:
-- BEFORE INSERT fires on ON CONFLICT DO UPDATE too, so at the cap a second copy of a held card was turned away.
-- anon-exec: unchanged (physical_card_claims_row_cap) — CREATE OR REPLACE of an existing trigger fn; ACL preserved.
CREATE OR REPLACE FUNCTION public.physical_card_claims_row_cap()
RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('physical_card_claims:' || NEW.user_id::text, 0));
  IF NEW.kind = 'raw' AND EXISTS (
    SELECT 1 FROM public.physical_card_claims c
     WHERE c.user_id = NEW.user_id AND c.kind = 'raw' AND c.tcg_single_id = NEW.tcg_single_id
       AND coalesce(c.printing, '') = coalesce(NEW.printing, '')) THEN
    RETURN NEW;
  END IF;
  IF (SELECT count(*) FROM public.physical_card_claims WHERE user_id = NEW.user_id) >= 5000 THEN
    RAISE EXCEPTION 'physical_card_claims row cap reached' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END $$;

-- The 3-argument form infers the index dropped above, so it goes in the same transaction; callers using the three
-- named arguments resolve to the new one through its default.
DROP FUNCTION IF EXISTS public.add_raw_card_claim(uuid, uuid, text);
-- anon-exec: revoked (add_raw_card_claim) — SECDEF write function; service_role only.
CREATE FUNCTION public.add_raw_card_claim(p_user_id uuid, p_tcg_single_id uuid, p_added_via text, p_printing text DEFAULT NULL)
RETURNS TABLE (id uuid, quantity int)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
#variable_conflict use_column
DECLARE
  v_printing text := p_printing;
BEGIN
  IF v_printing IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.tcg_single_prices p WHERE p.single_id = p_tcg_single_id AND p.sub_type = v_printing) THEN
    RAISE EXCEPTION 'unknown printing for this card' USING ERRCODE = '22023';
  END IF;
  IF v_printing IS NULL THEN
    SELECT min(p.sub_type) INTO v_printing FROM public.tcg_single_prices p
     WHERE p.single_id = p_tcg_single_id HAVING count(*) = 1;
  END IF;
  RETURN QUERY
  INSERT INTO public.physical_card_claims AS c (user_id, kind, tcg_single_id, added_via, quantity, printing)
  VALUES (p_user_id, 'raw', p_tcg_single_id, p_added_via, 1, v_printing)
  ON CONFLICT (user_id, tcg_single_id, (coalesce(printing, ''))) WHERE kind = 'raw'
  DO UPDATE SET quantity = least(999, c.quantity + 1), updated_at = now()
  RETURNING c.id, c.quantity;
END $$;
REVOKE ALL ON FUNCTION public.add_raw_card_claim(uuid, uuid, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.add_raw_card_claim(uuid, uuid, text, text) TO service_role;

-- p_rows: [{ "single_id": uuid, "printing": text|null, "quantity": int }]. SETS each card's count to the file's, so a
-- repeat import changes nothing. Cards not in p_rows are untouched. skipped = rows naming no catalogue card.
-- anon-exec: revoked (import_raw_card_claims) — SECDEF write function; service_role only.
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
REVOKE ALL ON FUNCTION public.import_raw_card_claims(uuid, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.import_raw_card_claims(uuid, jsonb) TO service_role;

-- p_rows: [{ i, product_id, game, set, number, name, printing }] → one row back per input row, matched or not.
--   how 'product_id' — TCGplayer's own id. how 'text' — same game, same card number, same name; when the file names a
--   set, only a card in that set counts as a set match (set_match). More than one candidate is never guessed between:
--   single_id stays NULL and candidates says how many.
-- anon-exec: revoked (match_tcg_import) — SECDEF read; service_role only.
CREATE OR REPLACE FUNCTION public.match_tcg_import(p_rows jsonb)
RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  WITH r AS (
    SELECT x.i, x.product_id, NULLIF(x.game, '') AS game, NULLIF(btrim(x.printing), '') AS printing,
           split_part(regexp_replace(lower(replace(coalesce(x.number, ''), ' ', '')), '(^|/|-)0+([0-9])', '\1\2', 'g'), '/', 1) AS num,
           regexp_replace(lower(regexp_replace(coalesce(x.name, ''), '\s*(-\s*)?\(?[A-Za-z]{0,3}[0-9]+(/[A-Za-z]{0,3}[0-9]+)?\)?\s*$', '')), '[^a-z0-9]+', '', 'g') AS nm,
           regexp_replace(lower(regexp_replace(coalesce(x.set, ''), '^[^:]{1,12}:\s*', '')), '[^a-z0-9]+', '', 'g') AS st
      FROM jsonb_to_recordset(p_rows) AS x(i int, product_id bigint, game text, "set" text, number text, name text, printing text)
  ), hit AS (
    SELECT r.i, s.id, 'product_id'::text AS how, true AS set_match
      FROM r JOIN public.tcg_singles s ON s.source = 'tcgcsv' AND s.source_product_id = r.product_id
    UNION ALL
    SELECT r.i, s.id, 'text', (r.st <> '' AND s.st = r.st)
      FROM r
      CROSS JOIN LATERAL (
        SELECT t.id,
               regexp_replace(lower(regexp_replace(t.name, '\s*(-\s*)?\(?[A-Za-z]{0,3}[0-9]+(/[A-Za-z]{0,3}[0-9]+)?\)?\s*$', '')), '[^a-z0-9]+', '', 'g') AS nm,
               regexp_replace(lower(regexp_replace(coalesce(t.group_name, ''), '^[^:]{1,12}:\s*', '')), '[^a-z0-9]+', '', 'g') AS st
          FROM public.tcg_singles t
         WHERE t.game = r.game AND split_part(t.number_key, '/', 1) = r.num) s
     WHERE r.product_id IS NULL AND r.game IS NOT NULL AND r.num <> '' AND r.nm <> '' AND s.nm = r.nm
  ), ranked AS (
    SELECT h.*, max(h.set_match::int) OVER (PARTITION BY h.i) AS best FROM hit h
  ), tier AS (
    SELECT i, count(*)::int AS n, (array_agg(id))[1] AS id, min(how) AS how, bool_or(set_match) AS set_match
      FROM ranked WHERE set_match::int = best GROUP BY i
  )
  SELECT coalesce(jsonb_agg(jsonb_build_object(
           'i', r.i, 'candidates', coalesce(t.n, 0), 'how', t.how, 'set_match', coalesce(t.set_match, false),
           'single_id', s.id, 'game', s.game, 'name', s.name, 'set_name', s.group_name, 'card_number', s.card_number,
           'image_url', s.image_url,
           'printing', coalesce(pr.sub_type, only1.sub_type),
           'printing_known', (r.printing IS NULL OR coalesce(pr.sub_type, only1.sub_type) IS NOT NULL)
         ) ORDER BY r.i), '[]'::jsonb)
    FROM r
    LEFT JOIN tier t ON t.i = r.i
    LEFT JOIN public.tcg_singles s ON s.id = t.id AND t.n = 1
    LEFT JOIN LATERAL (
      SELECT p.sub_type FROM public.tcg_single_prices p
       WHERE p.single_id = s.id AND lower(p.sub_type) = lower(r.printing) LIMIT 1) pr ON true
    LEFT JOIN LATERAL (
      SELECT min(p.sub_type) AS sub_type FROM public.tcg_single_prices p
       WHERE p.single_id = s.id HAVING count(*) = 1) only1 ON true
$$;
REVOKE ALL ON FUNCTION public.match_tcg_import(jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.match_tcg_import(jsonb) TO service_role;

-- Every set the collector holds a raw card from. base_* counts NUMBERS (the printed 1..N of "122/191"), so two
-- versions of one number are one slot; NULL where the game prints no set total (One Piece). printings_* counts every
-- TCGplayer printing; unsaid = held cards with more than one printing where the collector has not said which.
-- A claim's price is its own printing's market price; when the printing is not said, the LOWEST of the card's printings,
-- so an unanswered question never raises a total. A card with no price is counted as unpriced, never $0.
-- anon-exec: revoked (get_physical_collection_sets) — SECDEF read of one user's cards; service_role only.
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
REVOKE ALL ON FUNCTION public.get_physical_collection_sets(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_physical_collection_sets(uuid) TO service_role;

-- One set's cards with what the collector holds. jsonb, not rows, so PostgREST's 1,000-row clamp cannot cut a set.
-- NULL when the group has no cards in the catalogue.
-- anon-exec: revoked (get_physical_set_checklist) — SECDEF read of one user's cards; service_role only.
CREATE OR REPLACE FUNCTION public.get_physical_set_checklist(p_user_id uuid, p_group_id int)
RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  WITH c AS (
    SELECT s.*, CASE WHEN s.number_key ~ '^[0-9]{1,4}/[0-9]{1,4}$' THEN split_part(s.number_key, '/', 1)::int END AS num,
           CASE WHEN s.number_key ~ '^[0-9]{1,4}/[0-9]{1,4}$' THEN split_part(s.number_key, '/', 2)::int END AS den
      FROM public.tcg_singles s WHERE s.group_id = p_group_id
  )
  SELECT CASE WHEN count(*) = 0 THEN NULL ELSE jsonb_build_object(
    'game', max(c.game), 'group_id', p_group_id, 'set_name', max(c.group_name), 'released_on', max(c.group_published_on),
    'cards', jsonb_agg(jsonb_build_object(
      'single_id', c.id, 'name', c.name, 'card_number', c.card_number, 'rarity', c.rarity, 'image_url', c.image_url,
      'base_no', CASE WHEN c.num BETWEEN 1 AND c.den THEN c.num END,
      'printings', coalesce(pr.j, '[]'::jsonb), 'owned', coalesce(ow.j, '[]'::jsonb)
    ) ORDER BY (c.num IS NULL), c.num, c.number_key NULLS LAST, c.name, c.id)) END
    FROM c
    LEFT JOIN LATERAL (
      SELECT jsonb_agg(jsonb_build_object('printing', p.sub_type, 'market_usd', p.market_usd, 'priced_on', p.priced_on) ORDER BY p.sub_type) AS j
        FROM public.tcg_single_prices p WHERE p.single_id = c.id) pr ON true
    LEFT JOIN LATERAL (
      SELECT jsonb_agg(jsonb_build_object('id', o.id, 'printing', o.printing, 'quantity', o.quantity) ORDER BY o.printing NULLS LAST) AS j
        FROM public.physical_card_claims o
       WHERE o.user_id = p_user_id AND o.kind = 'raw' AND o.tcg_single_id = c.id) ow ON true
$$;
REVOKE ALL ON FUNCTION public.get_physical_set_checklist(uuid, int) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_physical_set_checklist(uuid, int) TO service_role;
