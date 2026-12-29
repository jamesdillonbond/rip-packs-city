-- RUN 2026-12-29 10:21 AM PT on Trevor's yes, during the first pass: 462 editions, net -$3.66. Safe to run again (an
-- edition already recorded is skipped); a run after about noon PT picks up the rest.
--
-- #233, the All Day half: FMV 1.9.1 (live 1:31 AM PT 2026-12-29) prices the cheapest All Day Moments on their last 3
-- sales instead of 7. This records each re-price so the 7-day change, the movers panels and the weekly email don't
-- publish it as a market move. Same shape as 20261229-fmv-restatements-topshot-1-9-0.sql.
-- Measured 2:10 AM PT 12-29, 30 minutes in: 53 editions changed, 19 by 25 % or more, median change $0.02, net +$2.28.
-- The old price is the last one before 1.9.1, so an edition that 1.9.0 also re-priced is compared with 1.9.0.
--
-- Run it only after the first full pass (about noon PT 12-29), and
-- DEADLINE: before Monday 2027-01-04, 8:35 AM PT, when the weekly email compares each collection with a week earlier.
-- An edition that also SOLD between the two snapshots is left out: that step may be the market.
-- Dry run: replace the INSERT line with SELECT count(*).
-- REVERT: DELETE FROM public.fmv_restatements WHERE source = 'audit_20261229_allday_fmv_1_9_1';
INSERT INTO public.fmv_restatements (source, collection_slug, ext_id, old_fmv_usd, new_fmv_usd, restated_at)
SELECT 'audit_20261229_allday_fmv_1_9_1', 'nfl_all_day', e.external_id, p.fmv_usd, n.fmv_usd, n.computed_at
  FROM (
    SELECT DISTINCT ON (f.edition_id) f.edition_id, f.fmv_usd, f.computed_at
      FROM public.fmv_snapshots f
     WHERE f.collection_id = (SELECT id FROM public.collections WHERE slug = 'nfl_all_day')
       AND f.computed_at >= '2026-12-29 09:31+00' AND f.computed_at < '2026-12-31 08:00+00'
       AND f.algo_version LIKE '1.9.1%'
     ORDER BY f.edition_id, f.computed_at
  ) n
  JOIN public.editions e ON e.id = n.edition_id
  CROSS JOIN LATERAL (
    SELECT f.fmv_usd, f.computed_at FROM public.fmv_snapshots f
     WHERE f.edition_id = n.edition_id AND f.computed_at < n.computed_at AND f.algo_version NOT LIKE '1.9.1%' AND f.computed_at >= '2026-12-25 00:00+00'
     ORDER BY f.computed_at DESC LIMIT 1
  ) p
 WHERE n.fmv_usd IS NOT NULL AND p.fmv_usd IS NOT NULL AND n.fmv_usd <> p.fmv_usd
   AND NOT EXISTS (SELECT 1 FROM public.sales s
                    WHERE s.edition_id = n.edition_id AND s.sold_at > p.computed_at AND s.sold_at <= n.computed_at)
ON CONFLICT (source, collection_slug, ext_id) DO NOTHING;
