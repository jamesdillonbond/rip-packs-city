-- PART 1 RUN 2026-12-29 8:01 AM PT with Trevor's yes (423 rows). PART 2 NOT APPLIED, still needs a yes.
--
-- WHY. refresh_atlas_pack_ev multiplies a pool's value by metadata->>'number_of_pack_slots', default 1.
-- fill_topshot_pack_slots_from_atlas (hourly) fills the count only when the KEY IS ABSENT. 425 Top Shot
-- packs carry the key with a JSON null (written by the distribution seeder), so it never fills them and a
-- 5-7 Moment pack is priced as one Moment: 215 of them have a live EV row. Of the 23 with 10+ opens that
-- gave more than one Moment, the median pack pulled 5.50x our estimate; with the count applied, 1.22x.
-- Examples (ask, our EV, average real pull): WNBA Rookie Debut Premium $86, $3.93, $42.20;
-- 2026 NBA Finals Standard $18.70, $1.42, $10.47.
--
-- SOURCES, in order: opened packs where every one of 3+ opens gave the same number of Moments, then
-- Atlas's own counts (Moments / packs, rounded). Where both exist they agree on 109 of 111; the two
-- that differ (8600 reads 2.70, 8597 reads 3.33, both opened as 5) are right in the opened packs.
--
-- PART 2 changes the hourly function so a null is filled the same way. Re-read the live body first.
--
-- REVERT part 1: UPDATE pack_distributions SET metadata = metadata - 'slots_source' - 'slots_filled_on'
--   || '{"number_of_pack_slots": null}'::jsonb WHERE metadata->>'slots_filled_on' = '2026-12-28';
-- REVERT part 2: re-apply the function from 20261220163246.

-- PART 1 -------------------------------------------------------------------------------------------
WITH o AS (
  SELECT dist_id, count(*) n, min(moments_pulled) mn, max(moments_pulled) mx
    FROM public.mv_topshot_pack_rip_values GROUP BY 1
), s AS (
  SELECT pd.dist_id,
         CASE WHEN o.n >= 3 AND o.mn = o.mx AND o.mn >= 1 THEN o.mn::int END AS from_opens,
         round((SELECT sum(v::numeric) FROM jsonb_each_text(a.original_by_tier) t(k, v))
               / NULLIF(a.total_pack_count, 0))::int AS from_atlas
    FROM public.pack_distributions pd
    LEFT JOIN public.topshot_atlas_dists a ON a.dist_id = pd.dist_id AND a.summary_fetched_at IS NOT NULL
    LEFT JOIN o ON o.dist_id = pd.dist_id
   WHERE pd.collection_id = '95f28a17-224a-4025-96ad-adf8a4c63bfd'
     AND pd.metadata ? 'number_of_pack_slots' AND pd.metadata->>'number_of_pack_slots' IS NULL
), f AS (
  SELECT dist_id, COALESCE(from_opens, from_atlas) AS slots,
         CASE WHEN from_opens IS NOT NULL THEN 'opened_packs' ELSE 'atlas_counts' END AS src
    FROM s WHERE COALESCE(from_opens, from_atlas) >= 1
)
UPDATE public.pack_distributions pd
   SET metadata = pd.metadata || jsonb_build_object(
         'number_of_pack_slots', f.slots, 'slots_source', f.src, 'slots_filled_on', '2026-12-28'),
       updated_at = now()
  FROM f
 WHERE pd.collection_id = '95f28a17-224a-4025-96ad-adf8a4c63bfd' AND pd.dist_id = f.dist_id;

-- PART 2 -------------------------------------------------------------------------------------------
-- In fill_topshot_pack_slots_from_atlas(), replace
--   AND (pd.metadata IS NULL OR NOT (pd.metadata ? 'number_of_pack_slots'))
-- with
--   AND pd.metadata->>'number_of_pack_slots' IS NULL
-- (true for no metadata, no key and a null value alike).

-- CHECK after the next :25 EV tick: pack_ev_latest.gross_ev for dist 8548 is about $8.5 (was $1.42).
