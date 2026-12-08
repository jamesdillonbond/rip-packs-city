-- 2026-12-07 (Claude cloud session; Trevor: "Keep going" on /insights/drops — Box/Case values).
--
-- The Origins Box (8967) and Origins Case (8968) have NO recipe, so refresh_container_pack_ev
-- (:28 hourly) can never price them, and the drop-day runbook step
-- (docs/runbooks/topshot-box-case-drop-day.md) had not been run: their inner packs — Premium Pack
-- 8980, Box Topper 8981, Case Topper 8982 — were first seen only today (2:47–4:25 PM PT).
--
-- Seeded from Dapper's own distribution descriptions (pack_distributions.metadata.description):
--   8967 "Every Origins Box holds 6 packs and 26 Moments: a Box Topper and 5 Origins Collector Packs."
--        → 8981 x1 (1 Moment) + 8966 x5 (5 each)                 = 6 packs, 26 Moments
--   8968 "Every Origins Case holds 19 packs and 59 Moments: a Case Topper, 8 Premium Packs and
--         10 Origins Collector Packs."
--        → 8982 x1 (1) + 8980 x8 (1 each) + 8966 x10 (5 each)     = 19 packs, 59 Moments
-- Supply agrees (topshot_atlas_dists.total_pack_count, 5:30 PM PT): 1,750 boxes / 1,750 Box Toppers;
-- 60 cases / 60 Case Toppers / 480 Premium Packs (= 60 x 8).
--
-- On apply none of the inner packs has an EV row yet (pre-orders open; their pools are loaded but
-- the Moments are unpriced), so the containers stay unpriced until EVERY inner pack prices — the
-- writer's own rule. This seed only removes the reason they could never price.
--
-- An observed recipe REPLACES these the first time a box or case is opened (step 1 of the writer).
-- No function, view or lock-taking DDL. Data only.
-- Revert: DELETE FROM public.pack_container_recipes WHERE collection_id = '95f28a17-224a-4025-96ad-adf8a4c63bfd'
--           AND container_dist_id IN ('8967','8968') AND source = 'description';

INSERT INTO public.pack_container_recipes (collection_id, container_dist_id, inner_dist_id, inner_count, source)
VALUES
  ('95f28a17-224a-4025-96ad-adf8a4c63bfd', '8967', '8981',  1, 'description'),  -- Origins Box: Box Topper
  ('95f28a17-224a-4025-96ad-adf8a4c63bfd', '8967', '8966',  5, 'description'),  --   + 5 Collector Packs
  ('95f28a17-224a-4025-96ad-adf8a4c63bfd', '8968', '8982',  1, 'description'),  -- Origins Case: Case Topper
  ('95f28a17-224a-4025-96ad-adf8a4c63bfd', '8968', '8980',  8, 'description'),  --   + 8 Premium Packs
  ('95f28a17-224a-4025-96ad-adf8a4c63bfd', '8968', '8966', 10, 'description')   --   + 10 Collector Packs
ON CONFLICT (collection_id, container_dist_id, inner_dist_id) DO NOTHING;

DO $$
DECLARE
  r record;
BEGIN
  FOR r IN
    SELECT cr.container_dist_id,
           sum(cr.inner_count) AS packs,
           max(NULLIF(pd.metadata->>'number_of_pack_slots', '')::int) AS slots,
           sum(cr.inner_count * COALESCE(NULLIF(ip.metadata->>'number_of_pack_slots', '')::int, 0)) AS moments
    FROM public.pack_container_recipes cr
    JOIN public.pack_distributions pd ON pd.collection_id = cr.collection_id AND pd.dist_id = cr.container_dist_id
    JOIN public.pack_distributions ip ON ip.collection_id = cr.collection_id AND ip.dist_id = cr.inner_dist_id
    WHERE cr.collection_id = '95f28a17-224a-4025-96ad-adf8a4c63bfd'
      AND cr.container_dist_id IN ('8967', '8968')
    GROUP BY 1
  LOOP
    IF r.packs IS DISTINCT FROM r.slots THEN
      RAISE EXCEPTION 'container % recipe holds % packs but its number_of_pack_slots is %', r.container_dist_id, r.packs, r.slots;
    END IF;
    IF r.container_dist_id = '8967' AND r.moments <> 26 THEN
      RAISE EXCEPTION 'Box 8967 recipe yields % Moments, its description says 26', r.moments;
    END IF;
    IF r.container_dist_id = '8968' AND r.moments <> 59 THEN
      RAISE EXCEPTION 'Case 8968 recipe yields % Moments, its description says 59', r.moments;
    END IF;
  END LOOP;
  IF (SELECT count(DISTINCT container_dist_id) FROM public.pack_container_recipes
      WHERE collection_id = '95f28a17-224a-4025-96ad-adf8a4c63bfd' AND container_dist_id IN ('8967', '8968')) <> 2 THEN
    RAISE EXCEPTION 'expected recipes for both 8967 and 8968';
  END IF;
END $$;
