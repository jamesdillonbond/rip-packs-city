-- audit_20261130_unprice_8_emptied_topshot_phantom_parallels
-- 2026-11-30 (~7:12 PM PT; Trevor: "Keep going. Don't stop until ... nothing is left unresolved").
-- Known-issue #264 follow-through. Eight Top Shot parallel editions exist only because June–July 2026
-- queue rows carried the wrong base edition (repairs 20261201022856 + 20261201025329 moved every
-- Moment, sale and moments row that pointed at them to the chain-verified true edition). Each now
-- holds 0 sales, 0 moments rows, 0 queue rows and 0 cache rows (read 7:10 PM PT), yet still
-- publishes a STALE price carried from the sales that were never theirs:
--   124:4905::16 $9 · 171:7020::16 $16 · 171:6496::16 $4 · 26:1241::3, 26:690::2, 51:1862::3,
--   51:1862::4, 51:1789::4 $1 each.
-- WHAT: one NO_DATA fmv_snapshots row per edition (fmv NULL, algo 'repair-20261130-phantom'), then
-- refresh_edition_fmv_current() so the published price clears now rather than at the next weekly
-- stale pass. History is kept; nothing is deleted. The edition rows stay (a phantom with no holder,
-- sale or price renders as an empty edition; deleting needs every FK table checked — not done here).
-- NOT touched: 124:4360::16 and 26:690::3 (one unproven queue row each still points at them) and the
-- 2023-24 Honors Diced /10 (149:53xx::8), which carry live asks and are probably real.
-- Revert: DELETE FROM fmv_snapshots WHERE algo_version = 'repair-20261130-phantom';
--         SELECT public.refresh_edition_fmv_current(true);

SET LOCAL lock_timeout = '3s';

INSERT INTO public.fmv_snapshots (edition_id, collection_id, collection, fmv_usd, confidence, algo_version,
                                  sales_count_7d, sales_count_30d, computed_at)
SELECT e.id, e.collection_id, 'nba_top_shot', NULL, 'NO_DATA', 'repair-20261130-phantom', 0, 0, now()
FROM public.editions e
WHERE e.collection_id = '95f28a17-224a-4025-96ad-adf8a4c63bfd'
  AND e.external_id IN ('124:4905::16','171:7020::16','171:6496::16','26:1241::3','26:690::2',
                        '51:1862::3','51:1862::4','51:1789::4')
  AND NOT EXISTS (SELECT 1 FROM public.sales s WHERE s.edition_id = e.id)
  AND NOT EXISTS (SELECT 1 FROM public.moments m WHERE m.edition_id = e.id)
  AND NOT EXISTS (SELECT 1 FROM public.wallet_moments_cache w
                   WHERE w.collection_id = e.collection_id AND w.edition_key = e.external_id);

DO $$ BEGIN
  IF (SELECT count(*) FROM public.fmv_snapshots WHERE algo_version = 'repair-20261130-phantom') <> 8 THEN
    RAISE EXCEPTION 'expected 8 phantom NO_DATA rows';
  END IF;
END $$;
