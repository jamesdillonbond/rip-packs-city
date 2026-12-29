-- The Golazos half of #233: ask-based prices moved from 90 % to 75 % of the lowest ask on 2026-12-29 at 10:16 AM PT
-- (migration 20261229181604, on Trevor's yes). This records each re-price so the 7-day change, the movers panels and
-- the weekly email don't publish it as a market move.
--
-- Safe to run again: an edition already recorded is skipped. The listings lane re-prices at :55 of every second hour and
-- the general sweep reaches the rest within about 10 hours, so the last run belongs after 9 PM PT 12-29 and
-- before Monday 2027-01-04, 8:35 AM PT.
-- An edition that also SOLD between the two snapshots, or whose lowest ask moved, is left out: that step may be the market.
-- REVERT: DELETE FROM public.fmv_restatements WHERE source = 'audit_20261229_golazos_ask75';
INSERT INTO public.fmv_restatements (source, collection_slug, ext_id, old_fmv_usd, new_fmv_usd, restated_at)
SELECT 'audit_20261229_golazos_ask75', 'laliga_golazos', e.external_id, p.fmv_usd, n.fmv_usd, n.computed_at
  FROM (
    SELECT DISTINCT ON (f.edition_id) f.edition_id, f.fmv_usd, f.floor_price_usd, f.computed_at
      FROM public.fmv_snapshots f
     WHERE f.collection_id = '06248cc4-b85f-47cd-af67-1855d14acd75'
       AND f.computed_at >= '2026-12-29 18:16+00' AND f.computed_at < '2027-01-04 08:00+00'
       AND f.confidence = 'ASK_ONLY'
     ORDER BY f.edition_id, f.computed_at
  ) n
  JOIN public.editions e ON e.id = n.edition_id
  CROSS JOIN LATERAL (
    SELECT f.fmv_usd, f.floor_price_usd, f.confidence, f.computed_at FROM public.fmv_snapshots f
     WHERE f.edition_id = n.edition_id AND f.computed_at < '2026-12-29 18:16+00' AND f.computed_at >= '2026-12-25 00:00+00'
     ORDER BY f.computed_at DESC LIMIT 1
  ) p
 WHERE n.fmv_usd IS NOT NULL AND p.fmv_usd IS NOT NULL AND n.fmv_usd < p.fmv_usd
   AND p.confidence = 'ASK_ONLY' AND p.floor_price_usd = n.floor_price_usd
   AND NOT EXISTS (SELECT 1 FROM public.sales s
                    WHERE s.edition_id = n.edition_id AND s.sold_at > p.computed_at AND s.sold_at <= n.computed_at)
ON CONFLICT (source, collection_slug, ext_id) DO NOTHING;
