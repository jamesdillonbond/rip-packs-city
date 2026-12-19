-- 2026-12-18 ~7:05 PM PT (Claude Code cloud, attended; Trevor: "work autonomously… Fix any issues you encounter").
--
-- Trust arm topshot_container_missing_recipe_count = 1 since the Origins Premium Box (9058) was first
-- seen 10:25 AM PT 12-18. The automated seeder (/api/cron/topshot-container-recipe-seed) skipped it
-- every hour with "description not in the 'holds N packs and M Moments:' shape", because Dapper wrote
-- this one in prose:
--   9058 "5 Origins Premium Packs and a Box Topper. Every box holds at least one Origins from a top
--         rookie and at least one Origins Hexwave /25 or Animated /10 across its five packs. ..."
-- Hand fallback per docs/runbooks/topshot-box-case-drop-day.md (template 20261112144751).
--
-- Inner packs, all first seen in the SAME minute as the box (10:25:16 AM PT 12-18):
--   9060 "Origins Premium Pack" (6 slots) — "6 Moments, with 3 Rares in every pack. Slot one is an
--        Origins from a top rookie, and about 1 in 3 is a Hexwave /25 or Animated /10" (matches the
--        box's "at least one Origins from a top rookie … across its five packs").
--        NOT 8980, the 12-07 single-Moment "Origins Premium Pack" of the Origins Case.
--   9062 "Origins Premium Box Topper" (1 slot) — "1 Moment, one in every Origins Premium Box".
-- 5 x 9060 + 1 x 9062 = 6 packs = 9058's number_of_pack_slots; 31 Moments (the text states none).
--
-- An observed recipe replaces this the first time a box is opened (refresh_container_pack_ev step 1).
-- Data only, no function change.
-- Revert: DELETE FROM public.pack_container_recipes WHERE collection_id = '95f28a17-224a-4025-96ad-adf8a4c63bfd'
--           AND container_dist_id = '9058' AND source = 'description';

INSERT INTO public.pack_container_recipes (collection_id, container_dist_id, inner_dist_id, inner_count, source)
VALUES
  ('95f28a17-224a-4025-96ad-adf8a4c63bfd', '9058', '9060', 5, 'description'),  -- 5 Origins Premium Packs (6 Moments each)
  ('95f28a17-224a-4025-96ad-adf8a4c63bfd', '9058', '9062', 1, 'description')   -- + Origins Premium Box Topper
ON CONFLICT (collection_id, container_dist_id, inner_dist_id) DO NOTHING;

DO $$
DECLARE
  r record;
BEGIN
  SELECT sum(cr.inner_count) AS packs,
         max(NULLIF(pd.metadata->>'number_of_pack_slots', '')::int) AS slots,
         sum(cr.inner_count * COALESCE(NULLIF(ip.metadata->>'number_of_pack_slots', '')::int, 0)) AS moments,
         bool_and(ip.title IN ('Origins Premium Pack', 'Origins Premium Box Topper')) AS titles_ok,
         count(*) AS lines
  INTO r
  FROM public.pack_container_recipes cr
  JOIN public.pack_distributions pd ON pd.collection_id = cr.collection_id AND pd.dist_id = cr.container_dist_id
  JOIN public.pack_distributions ip ON ip.collection_id = cr.collection_id AND ip.dist_id = cr.inner_dist_id
  WHERE cr.collection_id = '95f28a17-224a-4025-96ad-adf8a4c63bfd'
    AND cr.container_dist_id = '9058';

  IF r.lines <> 2 OR NOT r.titles_ok THEN
    RAISE EXCEPTION 'Origins Premium Box 9058 recipe has % lines (titles ok: %), expected the two seeded', r.lines, r.titles_ok;
  END IF;
  IF r.packs IS DISTINCT FROM r.slots OR r.packs <> 6 THEN
    RAISE EXCEPTION 'Box 9058 recipe holds % packs but its number_of_pack_slots is %', r.packs, r.slots;
  END IF;
  IF r.moments <> 31 THEN
    RAISE EXCEPTION 'Box 9058 recipe yields % Moments, expected 5 x 6 + 1 = 31', r.moments;
  END IF;
END $$;
