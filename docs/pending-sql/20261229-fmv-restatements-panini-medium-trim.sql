-- #233, the Panini record. Trevor approved the price change and its record on 2026-12-29 ("Keep going").
-- panini-1.5.0 (live 2026-12-29 evening PT) cuts a MEDIUM Panini price of $5 or more by a quarter as the walk reaches each
-- card, about 1,050 cards a day and 5,570 in all. This records each cut, so the 7-day change, the movers panels and
-- the weekly email don't publish it as a market move.
--
-- RUN IT ONCE A DAY until a run adds 0 rows, and once before Monday 2027-01-04, 8:35 AM PT (the weekly email). A second
-- run only adds cards not recorded yet.
-- OLD PRICE = what the same row would have been without the cut (new / 0.75), held to the previous price when a live
-- ask was holding that one. A new sale between the two snapshots is therefore not counted as ours. A cut card whose
-- live ask is lower still (`_thintrim_askcap`) shows the ask either way, so it is left out.
-- Dry run: replace the INSERT line with SELECT count(*), sum(x.new_usd - x.old_usd) FROM ( ... ) x.
-- REVERT: DELETE FROM public.fmv_restatements WHERE source = 'audit_20261229_panini_medium_trim';
INSERT INTO public.fmv_restatements (source, collection_slug, ext_id, old_fmv_usd, new_fmv_usd, restated_at)
SELECT 'audit_20261229_panini_medium_trim', 'panini_blockchain', e.external_id,
       CASE WHEN p.algo_version LIKE '%\_askcap%' THEN least(round(n.fmv_usd / 0.75, 2), p.fmv_usd)
            ELSE round(n.fmv_usd / 0.75, 2) END,
       n.fmv_usd, n.computed_at
  FROM (
    SELECT DISTINCT ON (f.edition_id) f.edition_id, f.fmv_usd, f.algo_version, f.computed_at
      FROM public.fmv_snapshots f
     WHERE f.collection_id = (SELECT id FROM public.collections WHERE slug = 'panini_blockchain')
       AND f.computed_at >= '2026-12-30 02:00+00' AND f.computed_at < '2027-01-08 08:00+00'
       AND f.algo_version LIKE 'panini-1.5.0\_thintrim%'
     ORDER BY f.edition_id, f.computed_at
  ) n
  JOIN public.editions e ON e.id = n.edition_id
  CROSS JOIN LATERAL (
    SELECT f.fmv_usd, f.algo_version FROM public.fmv_snapshots f
     WHERE f.edition_id = n.edition_id AND f.computed_at < n.computed_at AND f.computed_at >= '2026-11-01 00:00+00'
     ORDER BY f.computed_at DESC LIMIT 1
  ) p
 WHERE n.algo_version = 'panini-1.5.0_thintrim'
   AND (p.algo_version NOT LIKE '%\_askcap%' OR p.fmv_usd > n.fmv_usd)
ON CONFLICT (source, collection_slug, ext_id) DO NOTHING;
