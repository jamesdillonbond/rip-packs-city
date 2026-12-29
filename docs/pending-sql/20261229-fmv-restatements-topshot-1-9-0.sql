-- RUN 2026-12-29 10:17 AM PT on Trevor's yes: 1,267 editions, net +$230.07. Safe to run again (an edition already
-- recorded is skipped); a second run picks up editions first priced since.
-- Corrected before the run: LIKE '1.9.%', not '1.9.0%'. A later 1.9.1 pass replaces the day's 1.9.0 row.
--
-- #233: a re-price by rule is recorded in fmv_restatements, so the market cap's 7-day change, the edition page's 24h
-- change, the movers panels and the weekly email don't publish it as a market move. FMV 1.9.0 (Top Shot, live ~6:48 PM
-- PT 2026-12-28) left this step out.
-- Measured 11:30 PM PT 12-28: 5,130 editions re-priced so far, 1,087 changed, 153 by 25 % or more, median change $0.02,
-- net -$40 across the catalog. The market-cap figure barely moves; the movers and 24h changes are where it shows.
--
-- Run it only after every edition has a 1.9.0 snapshot (the first full pass; about 7 AM PT 12-29).
-- DEADLINE: before Monday 2027-01-04, 8:35 AM PT, when the weekly email compares each collection with a week earlier.
-- An edition that also SOLD between the two snapshots is left out: that step may be the market.
-- 1.9.1 (All Day) has its own file: 20261229-fmv-restatements-allday-1-9-1.sql.
-- Dry run: replace the INSERT line with SELECT count(*).
-- REVERT: DELETE FROM public.fmv_restatements WHERE source = 'audit_20261229_topshot_fmv_1_9_0';
INSERT INTO public.fmv_restatements (source, collection_slug, ext_id, old_fmv_usd, new_fmv_usd, restated_at)
SELECT 'audit_20261229_topshot_fmv_1_9_0', 'nba_top_shot', e.external_id, p.fmv_usd, n.fmv_usd, n.computed_at
  FROM (
    SELECT DISTINCT ON (f.edition_id) f.edition_id, f.fmv_usd, f.computed_at
      FROM public.fmv_snapshots f
     WHERE f.collection_id = (SELECT id FROM public.collections WHERE slug = 'nba_top_shot')
       AND f.computed_at >= '2026-12-29 02:40+00' AND f.computed_at < '2026-12-31 00:00+00'
       AND f.algo_version LIKE '1.9.%'
     ORDER BY f.edition_id, f.computed_at
  ) n
  JOIN public.editions e ON e.id = n.edition_id
  CROSS JOIN LATERAL (
    SELECT f.fmv_usd, f.computed_at FROM public.fmv_snapshots f
     WHERE f.edition_id = n.edition_id AND f.computed_at < '2026-12-29 02:40+00' AND f.computed_at >= '2026-12-25 00:00+00'
     ORDER BY f.computed_at DESC LIMIT 1
  ) p
 WHERE n.fmv_usd IS NOT NULL AND p.fmv_usd IS NOT NULL AND n.fmv_usd <> p.fmv_usd
   AND NOT EXISTS (SELECT 1 FROM public.sales s
                    WHERE s.edition_id = n.edition_id AND s.sold_at > p.computed_at AND s.sold_at <= n.computed_at)
ON CONFLICT (source, collection_slug, ext_id) DO NOTHING;
