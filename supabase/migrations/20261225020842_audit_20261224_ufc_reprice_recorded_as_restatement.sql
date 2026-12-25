-- #233: a re-price by rule is recorded in fmv_restatements, so the market cap's 7-day change and the weekly email net
-- it out instead of publishing it as a market move. Migration 20261225020248 re-priced 388 UFC Strike editions and
-- left this step out (24h Change on /ufc/edition/BELAL-MUHAMMAD-UFC-304-STRIKING-50 read +30,749,900 %).
-- An edition whose old price was withdrawn (NULL) or whose new one is has no pair to record.
-- REVERT: DELETE FROM public.fmv_restatements WHERE source = 'audit_20261224_ufc_reprice_without_wallet_transfers';
INSERT INTO public.fmv_restatements (source, collection_slug, ext_id, old_fmv_usd, new_fmv_usd, restated_at)
SELECT 'audit_20261224_ufc_reprice_without_wallet_transfers', 'ufc_strike', e.external_id, p.fmv_usd, n.fmv_usd, n.computed_at
  FROM public.fmv_snapshots n
  JOIN public.editions e ON e.id = n.edition_id
  CROSS JOIN LATERAL (
    SELECT f.fmv_usd FROM public.fmv_snapshots f
     WHERE f.edition_id = n.edition_id AND f.computed_at < n.computed_at
     ORDER BY f.computed_at DESC LIMIT 1
  ) p
 WHERE n.collection_id = '9b4824a8-736d-4a96-b450-8dcc0c46b023'
   AND n.algo_version LIKE 'cold-tail-1.0-ufc-transfers%'
   AND n.fmv_usd IS NOT NULL AND p.fmv_usd IS NOT NULL AND n.fmv_usd <> p.fmv_usd
ON CONFLICT (source, collection_slug, ext_id) DO NOTHING;
