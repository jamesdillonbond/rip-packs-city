-- DB invariant: public.ingest_pinnacle_releases + public.get_pinnacle_capsule_ev — Disney Pinnacle's official
-- release book and mystery-capsule odds (2026-12-06).
--
-- Pins: (1) the writer upserts releases and odds, removes an odds row the page no longer lists ONLY for a
-- release offered with a non-empty odds table, records units sold change-only, and RAISES on an empty offer;
-- (2) the reader turns weights into chances per release, gates the value figures on >= 98 % of the chance being
-- priced (an unpriced pin is unknown, not $0), prices "one of every design" by the checklist rule (ask within
-- 3x FMV, else FMV, no FMV → unpriced), filters by set name, and returns no confidence field.
--
-- The function DDL below is a VERBATIM copy of the committed migrations (ingest_pinnacle_releases:
-- supabase/migrations/20261206182532_audit_20261206_pinnacle_release_book_and_capsule_odds.sql; get_pinnacle_capsule_ev:
-- supabase/migrations/20261206183051_audit_20261206_pinnacle_capsule_ev_no_value_with_a_packed_pool.sql);
-- __tests__/db-invariants-drift-guard.test.ts fails CI if this copy drifts from it.
--
-- Runs inside a rolled-back transaction so it leaves no residue.

BEGIN;

CREATE TABLE public.pinnacle_catalog (
  render_id text PRIMARY KEY, edition_id text, character_name text, variant text, set_name text,
  fmv_usd numeric, floor_ask numeric, fmv_confidence text);
CREATE TABLE public.pinnacle_releases (
  release_id uuid PRIMARY KEY, title text NOT NULL, render_id text, set_key text,
  price_usd numeric(10,2) NOT NULL, max_per_purchase integer, is_purchasable boolean,
  purchase_start timestamptz, purchase_end timestamptz, total_purchase_count bigint, max_total bigint,
  dist_ids text[] NOT NULL DEFAULT '{}', first_seen_at timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE public.pinnacle_release_capsule_odds (
  release_id uuid NOT NULL REFERENCES public.pinnacle_releases(release_id) ON DELETE CASCADE,
  edition_id text NOT NULL, odds_weight bigint NOT NULL CHECK (odds_weight > 0), sort_order integer,
  PRIMARY KEY (release_id, edition_id));
CREATE TABLE public.pinnacle_release_purchase_counts (
  release_id uuid NOT NULL REFERENCES public.pinnacle_releases(release_id) ON DELETE CASCADE,
  observed_at timestamptz NOT NULL DEFAULT now(), total_purchase_count bigint NOT NULL,
  PRIMARY KEY (release_id, observed_at));

-- Set A: 2 designs x 2 finishes. Standard 80 % of the chance, Golden 20 %.
--   e1 Standard $1 (ask $2 → within 3x, bought at the ask)   e2 Standard $2 (ask $50 → over 3x, bought at FMV)
--   e3 Golden $10 (no ask → FMV)                              e4 Golden $40 (ask $45 → ask)
-- Set B: one priced pin (50 %) and one UNPRICED pin (50 %) — under the 98 % gate.
INSERT INTO public.pinnacle_catalog (render_id, edition_id, character_name, variant, set_name, fmv_usd, floor_ask, fmv_confidence) VALUES
  ('A-ONE-S2', '1', 'One', 'Standard', 'Set A', 1, 2, 'HIGH'),
  ('A-TWO-S2', '2', 'Two', 'Standard', 'Set A', 2, 50, 'LOW'),
  ('A-ONE-S4', '3', 'One', 'Golden', 'Set A', 10, NULL, 'MEDIUM'),
  ('A-TWO-S4', '4', 'Two', 'Golden', 'Set A', 40, 45, 'ASK_ONLY'),
  ('B-ONE-S2', '5', 'Bee', 'Standard', 'Set B', 3, 3, 'HIGH'),
  ('B-TWO-S2', '6', 'Hive', 'Standard', 'Set B', NULL, 9, 'NO_DATA');

-- >>> BEGIN verbatim ingest_pinnacle_releases (keep byte-identical to the migration) >>>
CREATE OR REPLACE FUNCTION public.ingest_pinnacle_releases(p_releases jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_releases integer := 0;
  v_odds integer := 0;
  v_odds_removed integer := 0;
  v_counts integer := 0;
BEGIN
  IF p_releases IS NULL OR jsonb_typeof(p_releases) <> 'array' OR jsonb_array_length(p_releases) = 0 THEN
    RAISE EXCEPTION 'ingest_pinnacle_releases: no releases offered' USING ERRCODE = '22023';
  END IF;

  INSERT INTO pinnacle_releases AS pr (
    release_id, title, render_id, set_key, price_usd, max_per_purchase, is_purchasable,
    purchase_start, purchase_end, total_purchase_count, max_total, dist_ids, last_seen_at)
  SELECT (x->>'releaseId')::uuid, x->>'title', x->>'renderId', x->>'setKey', (x->>'priceUsd')::numeric,
         (x->>'maxPerPurchase')::integer, (x->>'isPurchasable')::boolean,
         (x->>'purchaseStart')::timestamptz, (x->>'purchaseEnd')::timestamptz,
         (x->>'totalPurchaseCount')::bigint, (x->>'maxTotal')::bigint,
         COALESCE(ARRAY(SELECT jsonb_array_elements_text(CASE WHEN jsonb_typeof(x->'distIds') = 'array' THEN x->'distIds' ELSE '[]'::jsonb END)), '{}'::text[]),
         now()
  FROM jsonb_array_elements(p_releases) x
  ON CONFLICT (release_id) DO UPDATE SET
    title = EXCLUDED.title,
    render_id = EXCLUDED.render_id,
    set_key = EXCLUDED.set_key,
    price_usd = EXCLUDED.price_usd,
    max_per_purchase = EXCLUDED.max_per_purchase,
    is_purchasable = EXCLUDED.is_purchasable,
    purchase_start = EXCLUDED.purchase_start,
    purchase_end = EXCLUDED.purchase_end,
    total_purchase_count = COALESCE(EXCLUDED.total_purchase_count, pr.total_purchase_count),
    max_total = COALESCE(EXCLUDED.max_total, pr.max_total),
    dist_ids = EXCLUDED.dist_ids,
    last_seen_at = now();
  GET DIAGNOSTICS v_releases = ROW_COUNT;

  -- Odds: write first …
  INSERT INTO pinnacle_release_capsule_odds (release_id, edition_id, odds_weight, sort_order)
  SELECT (x->>'releaseId')::uuid, c->>'editionId', (c->>'odds')::bigint, (c->>'sortOrder')::integer
  FROM jsonb_array_elements(p_releases) x
  CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(x->'capsuleEditions') = 'array' THEN x->'capsuleEditions' ELSE '[]'::jsonb END) c
  ON CONFLICT (release_id, edition_id) DO UPDATE SET
    odds_weight = EXCLUDED.odds_weight,
    sort_order = EXCLUDED.sort_order;
  GET DIAGNOSTICS v_odds = ROW_COUNT;

  -- … then remove only what this read no longer lists, and only for a release offered WITH a non-empty odds table.
  DELETE FROM pinnacle_release_capsule_odds o
  USING jsonb_array_elements(p_releases) x
  WHERE o.release_id = (x->>'releaseId')::uuid
    AND jsonb_typeof(x->'capsuleEditions') = 'array'
    AND jsonb_array_length(x->'capsuleEditions') > 0
    AND NOT EXISTS (
      SELECT 1 FROM jsonb_array_elements(x->'capsuleEditions') c WHERE c->>'editionId' = o.edition_id);
  GET DIAGNOSTICS v_odds_removed = ROW_COUNT;

  INSERT INTO pinnacle_release_purchase_counts (release_id, observed_at, total_purchase_count)
  SELECT n.rid, clock_timestamp(), n.cnt
  FROM (SELECT (x->>'releaseId')::uuid AS rid, (x->>'totalPurchaseCount')::bigint AS cnt
        FROM jsonb_array_elements(p_releases) x) n
  WHERE n.cnt IS NOT NULL
    AND n.cnt IS DISTINCT FROM (
      SELECT p.total_purchase_count FROM pinnacle_release_purchase_counts p
      WHERE p.release_id = n.rid ORDER BY p.observed_at DESC LIMIT 1);
  GET DIAGNOSTICS v_counts = ROW_COUNT;

  RETURN jsonb_build_object(
    'releases', v_releases, 'odds_rows', v_odds, 'odds_removed', v_odds_removed, 'purchase_counts', v_counts);
END;
$function$;
-- <<< END verbatim ingest_pinnacle_releases <<<

-- >>> BEGIN verbatim get_pinnacle_capsule_ev (keep byte-identical to the migration) >>>
CREATE OR REPLACE FUNCTION public.get_pinnacle_capsule_ev(p_set_name text DEFAULT NULL)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
  WITH o AS (
    SELECT r.release_id, r.title, r.set_key, r.price_usd, r.purchase_start, r.purchase_end, r.is_purchasable,
           r.total_purchase_count, r.last_seen_at,
           co.edition_id, co.sort_order,
           co.odds_weight::numeric / sum(co.odds_weight) OVER (PARTITION BY r.release_id) AS p,
           c.render_id, c.character_name, c.variant, c.set_name, c.fmv_usd,
           -- the checklist rule: a live ask within 3x FMV, else FMV; no FMV → unpriced
           CASE WHEN c.fmv_usd IS NULL THEN NULL
                WHEN c.floor_ask IS NOT NULL AND c.floor_ask <= 3 * c.fmv_usd THEN c.floor_ask
                ELSE c.fmv_usd END AS buy_usd,
           (c.fmv_usd IS NOT NULL AND c.floor_ask IS NOT NULL AND c.floor_ask <= 3 * c.fmv_usd) AS buy_at_ask
    FROM pinnacle_releases r
    JOIN pinnacle_release_capsule_odds co ON co.release_id = r.release_id
    LEFT JOIN pinnacle_catalog c ON c.edition_id = co.edition_id
  ),
  wanted AS (
    SELECT DISTINCT release_id FROM o WHERE p_set_name IS NULL OR set_name = p_set_name
  ),
  rel AS (
    SELECT o.release_id,
           count(*) AS n_pins,
           count(o.render_id) AS n_matched,
           count(o.fmv_usd) AS n_priced,
           COALESCE(sum(o.p) FILTER (WHERE o.fmv_usd IS NOT NULL), 0) AS priced_p,
           sum(o.p * o.fmv_usd) AS ev_raw,
           COALESCE(sum(o.p) FILTER (WHERE o.fmv_usd >= o.price_usd), 0) AS ge_p
    FROM o JOIN wanted w USING (release_id)
    GROUP BY o.release_id
  ),
  fin AS (
    SELECT o.release_id, COALESCE(o.variant, 'Unknown') AS variant,
           count(*) AS n_pins,
           sum(o.p) AS p,
           avg(o.fmv_usd) AS avg_fmv,
           sum(o.buy_usd) AS cost_usd,
           count(*) FILTER (WHERE o.buy_at_ask) AS n_at_ask,
           count(*) FILTER (WHERE o.buy_usd IS NOT NULL AND NOT o.buy_at_ask) AS n_at_fmv,
           count(*) FILTER (WHERE o.buy_usd IS NULL) AS n_unpriced
    FROM o JOIN wanted w USING (release_id)
    GROUP BY o.release_id, COALESCE(o.variant, 'Unknown')
  )
  SELECT COALESCE(jsonb_agg(x.obj ORDER BY x.purchase_start DESC NULLS LAST, x.title), '[]'::jsonb)
  FROM (
    SELECT r.purchase_start, r.title,
      jsonb_build_object(
        'release_id', r.release_id,
        'title', r.title,
        'set_key', r.set_key,
        'price_usd', r.price_usd,
        'purchase_start', r.purchase_start,
        'purchase_end', r.purchase_end,
        'is_purchasable', r.is_purchasable,
        'total_purchase_count', r.total_purchase_count,
        'odds_seen_at', r.last_seen_at,
        'n_pins', rel.n_pins,
        'n_matched', rel.n_matched,
        'n_priced', rel.n_priced,
        'priced_chance_pct', round(rel.priced_p * 100, 2),
        'packed_pool_dist_ids', to_jsonb(r.dist_ids),
        'ev_usd', CASE WHEN rel.priced_p >= 0.98 AND cardinality(r.dist_ids) = 0 THEN round(rel.ev_raw / rel.priced_p, 2) END,
        'pct_worth_price', CASE WHEN rel.priced_p >= 0.98 AND cardinality(r.dist_ids) = 0 THEN round(rel.ge_p / rel.priced_p * 100, 1) END,
        'finishes', (
          SELECT jsonb_agg(jsonb_build_object(
                   'variant', f.variant,
                   'n_pins', f.n_pins,
                   'chance_pct', round(f.p * 100, 2),
                   'avg_fmv_usd', round(f.avg_fmv, 2),
                   'cost_usd', round(f.cost_usd, 2),
                   'n_at_ask', f.n_at_ask,
                   'n_at_fmv', f.n_at_fmv,
                   'n_unpriced', f.n_unpriced) ORDER BY f.p DESC, f.variant)
          FROM fin f WHERE f.release_id = r.release_id),
        'pins', (
          SELECT jsonb_agg(jsonb_build_object(
                   'edition_id', o.edition_id,
                   'render_id', o.render_id,
                   'name', o.character_name,
                   'variant', o.variant,
                   'chance_pct', round(o.p * 100, 3),
                   'fmv_usd', o.fmv_usd) ORDER BY o.sort_order NULLS LAST, o.edition_id)
          FROM o WHERE o.release_id = r.release_id)
      ) AS obj
    FROM pinnacle_releases r
    JOIN rel ON rel.release_id = r.release_id
  ) x;
$function$;
-- <<< END verbatim get_pinnacle_capsule_ev <<<

DO $$
DECLARE
  a uuid := '00000000-0000-0000-0000-00000000000a';
  b uuid := '00000000-0000-0000-0000-00000000000b';
  le uuid := '00000000-0000-0000-0000-00000000000c';
  r jsonb; ev jsonb; rel jsonb; fin jsonb;
  offer jsonb;
BEGIN
  -- 1. An empty offer raises; nothing is written.
  BEGIN
    PERFORM public.ingest_pinnacle_releases('[]'::jsonb);
    RAISE EXCEPTION 'FAIL: an empty offer was accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL;
  END;
  BEGIN
    PERFORM public.ingest_pinnacle_releases(NULL);
    RAISE EXCEPTION 'FAIL: a NULL offer was accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL;
  END;

  -- 2. First read: two capsule releases and one Limited Edition release (no odds).
  offer := jsonb_build_array(
    jsonb_build_object('releaseId', a, 'title', 'Capsule A', 'renderId', 'OEV1-AAAA-R1', 'setKey', 'OEV1-AAAA', 'priceUsd', 5,
      'isPurchasable', true, 'purchaseStart', '2026-12-01T17:00:00Z', 'purchaseEnd', '2027-01-05T17:00:00Z',
      'totalPurchaseCount', 100, 'distIds', '[]'::jsonb,
      'capsuleEditions', '[{"editionId":"1","odds":40,"sortOrder":0},{"editionId":"2","odds":40,"sortOrder":1},{"editionId":"3","odds":10,"sortOrder":2},{"editionId":"4","odds":10,"sortOrder":3},{"editionId":"99","odds":1,"sortOrder":4}]'::jsonb),
    jsonb_build_object('releaseId', b, 'title', 'Capsule B', 'setKey', 'OEV1-BBBB', 'priceUsd', 2,
      'purchaseStart', '2026-11-01T17:00:00Z', 'totalPurchaseCount', 7,
      'capsuleEditions', '[{"editionId":"5","odds":1},{"editionId":"6","odds":1}]'::jsonb),
    jsonb_build_object('releaseId', le, 'title', 'Limited C', 'priceUsd', 49.95, 'maxTotal', 577,
      'totalPurchaseCount', 371, 'distIds', '["8948"]'::jsonb, 'capsuleEditions', '[]'::jsonb));
  r := public.ingest_pinnacle_releases(offer);
  IF (r->>'releases')::int <> 3 OR (r->>'odds_rows')::int <> 7 OR (r->>'odds_removed')::int <> 0 OR (r->>'purchase_counts')::int <> 3 THEN
    RAISE EXCEPTION 'FAIL: first ingest reported %', r;
  END IF;
  IF (SELECT dist_ids FROM public.pinnacle_releases WHERE release_id = le) <> ARRAY['8948'] THEN
    RAISE EXCEPTION 'FAIL: dist ids not stored';
  END IF;

  -- 3. Second read: edition 99 left Capsule A's table; Capsule B arrives with NO odds this time (a short read);
  --    units sold moved on A only.
  offer := jsonb_build_array(
    jsonb_build_object('releaseId', a, 'title', 'Capsule A', 'renderId', 'OEV1-AAAA-R1', 'setKey', 'OEV1-AAAA', 'priceUsd', 5,
      'isPurchasable', true, 'purchaseStart', '2026-12-01T17:00:00Z', 'purchaseEnd', '2027-01-05T17:00:00Z',
      'totalPurchaseCount', 150,
      'capsuleEditions', '[{"editionId":"1","odds":40,"sortOrder":0},{"editionId":"2","odds":40,"sortOrder":1},{"editionId":"3","odds":10,"sortOrder":2},{"editionId":"4","odds":10,"sortOrder":3}]'::jsonb),
    jsonb_build_object('releaseId', b, 'title', 'Capsule B', 'setKey', 'OEV1-BBBB', 'priceUsd', 2,
      'purchaseStart', '2026-11-01T17:00:00Z', 'totalPurchaseCount', 7, 'capsuleEditions', '[]'::jsonb));
  r := public.ingest_pinnacle_releases(offer);
  IF (r->>'odds_removed')::int <> 1 THEN RAISE EXCEPTION 'FAIL: the delisted edition was not removed: %', r; END IF;
  IF (SELECT count(*) FROM public.pinnacle_release_capsule_odds WHERE release_id = b) <> 2 THEN
    RAISE EXCEPTION 'FAIL: a read without odds emptied a release''s odds table';
  END IF;
  IF (r->>'purchase_counts')::int <> 1 OR (SELECT count(*) FROM public.pinnacle_release_purchase_counts WHERE release_id = b) <> 1 THEN
    RAISE EXCEPTION 'FAIL: units sold are not change-only: %', r;
  END IF;
  IF (SELECT count(*) FROM public.pinnacle_releases) <> 3 THEN
    RAISE EXCEPTION 'FAIL: a release that left the page was dropped';
  END IF;

  -- 4. The reader. Capsule A: chances 40/40/10/10 %; EV = .4*1 + .4*2 + .1*10 + .1*40 = 6.20;
  --    capsules worth >= $5: the two Golden pins = 20 %.
  ev := public.get_pinnacle_capsule_ev(NULL);
  IF jsonb_array_length(ev) <> 2 THEN RAISE EXCEPTION 'FAIL: expected 2 capsule releases (the LE has no odds), got %', jsonb_array_length(ev); END IF;
  IF ev->0->>'title' <> 'Capsule A' THEN RAISE EXCEPTION 'FAIL: newest sale should be first: %', ev->0->>'title'; END IF;
  rel := ev->0;
  IF (rel->>'ev_usd')::numeric <> 6.20 OR (rel->>'pct_worth_price')::numeric <> 20.0 OR (rel->>'n_pins')::int <> 4
     OR (rel->>'priced_chance_pct')::numeric <> 100 THEN
    RAISE EXCEPTION 'FAIL: Capsule A read % / % / % / %', rel->>'ev_usd', rel->>'pct_worth_price', rel->>'n_pins', rel->>'priced_chance_pct';
  END IF;
  IF (rel->'pins'->0->>'chance_pct')::numeric <> 40 OR rel->'pins'->0->>'render_id' <> 'A-ONE-S2' THEN
    RAISE EXCEPTION 'FAIL: pin chance / order: %', rel->'pins'->0;
  END IF;
  -- Finishes, most likely first. Standard: 80 %, cost = ask $2 + FMV $2 (the $50 ask is over 3x) = $4.
  fin := rel->'finishes'->0;
  IF fin->>'variant' <> 'Standard' OR (fin->>'chance_pct')::numeric <> 80 OR (fin->>'cost_usd')::numeric <> 4
     OR (fin->>'n_at_ask')::int <> 1 OR (fin->>'n_at_fmv')::int <> 1 OR (fin->>'n_unpriced')::int <> 0 THEN
    RAISE EXCEPTION 'FAIL: Standard finish read %', fin;
  END IF;
  -- Golden: 20 %, cost = FMV $10 (no ask) + ask $45 = $55.
  fin := rel->'finishes'->1;
  IF fin->>'variant' <> 'Golden' OR (fin->>'cost_usd')::numeric <> 55 OR (fin->>'avg_fmv_usd')::numeric <> 25 THEN
    RAISE EXCEPTION 'FAIL: Golden finish read %', fin;
  END IF;

  -- 5. Capsule B: half the chance is an unpriced pin → no value figure at all (never an EV with $0 inside it).
  rel := ev->1;
  IF rel->>'ev_usd' IS NOT NULL OR rel->>'pct_worth_price' IS NOT NULL OR (rel->>'priced_chance_pct')::numeric <> 50
     OR (rel->'finishes'->0->>'n_unpriced')::int <> 1 THEN
    RAISE EXCEPTION 'FAIL: Capsule B should carry no value figure: %', rel;
  END IF;

  -- 5b. A release that ALSO sells pins from a PackNFT pool: its odds table leaves that pool out, so no capsule
  --     value is computed from it (it would read low); the per-pin chances still come back.
  PERFORM public.ingest_pinnacle_releases(jsonb_build_array(
    jsonb_build_object('releaseId', le, 'title', 'Limited C', 'priceUsd', 9.99, 'distIds', '["8922"]'::jsonb,
      'purchaseStart', '2026-10-01T17:00:00Z',
      'capsuleEditions', '[{"editionId":"1","odds":1},{"editionId":"3","odds":1}]'::jsonb)));
  rel := public.get_pinnacle_capsule_ev(NULL)->2;
  IF rel->>'title' <> 'Limited C' OR rel->>'ev_usd' IS NOT NULL OR rel->>'pct_worth_price' IS NOT NULL
     OR rel->'packed_pool_dist_ids' <> '["8922"]'::jsonb OR (rel->'pins'->0->>'chance_pct')::numeric <> 50 THEN
    RAISE EXCEPTION 'FAIL: a release with a packed pool should carry odds but no capsule value: %', rel;
  END IF;
  IF public.get_pinnacle_capsule_ev(NULL)->0->'packed_pool_dist_ids' <> '[]'::jsonb THEN
    RAISE EXCEPTION 'FAIL: a capsule-only release should name no packed pool';
  END IF;

  -- 6. Set filter, and no confidence anywhere.
  IF jsonb_array_length(public.get_pinnacle_capsule_ev('Set B')) <> 1
     OR public.get_pinnacle_capsule_ev('Set B')->0->>'title' <> 'Capsule B'
     OR jsonb_array_length(public.get_pinnacle_capsule_ev('No such set')) <> 0 THEN
    RAISE EXCEPTION 'FAIL: set filter';
  END IF;
  IF ev::text ~* 'confidence|ASK_ONLY|NO_DATA' THEN RAISE EXCEPTION 'FAIL: the reader returns a confidence value'; END IF;

  RAISE NOTICE 'ok: pinnacle release book + capsule odds';
END $$;

ROLLBACK;
