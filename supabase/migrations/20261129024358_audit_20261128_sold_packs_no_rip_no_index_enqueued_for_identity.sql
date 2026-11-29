-- audit_20261128_sold_packs_no_rip_no_index_enqueued_for_identity
-- 599 packs a saved wallet sold (490 Top Shot, 109 All Day; top-level, depth 0) have no rip and no
-- pack_nft_identity row, so get_wallet_sold_pack_outcomes cannot tell opened from sealed (opened
-- is NULL). They were never queued: the identity lane's top-up reads only the last day of
-- pack_purchases / pack_rips, and its targeted path needs a rip or purchase row (8 of the 599 have
-- one). The lane's queue was empty at 6:45 PM PT 11-28 (30 reads per 5 min, 287/288 runs ok in 24 h),
-- so these drain in ~2 h. Data only: one queue row per (collection, pack) the sold-pack work list
-- proves; ON CONFLICT DO NOTHING.
-- Revert: DELETE FROM public.pack_nft_identity_queue q USING public.sold_pack_work w
--          WHERE q.collection_id = w.collection_id AND q.pack_nft_id = w.pack_nft_id
--            AND q.enqueued_at >= '2026-11-29 02:43+00' AND q.attempts = 0;
DO $mig$
DECLARE
  v_n integer;
BEGIN
  INSERT INTO public.pack_nft_identity_queue (collection_id, pack_nft_id, last_seen_at)
  SELECT w.collection_id, w.pack_nft_id, now()
    FROM public.sold_pack_work w
   WHERE w.depth = 0
     AND w.collection_id IN ('95f28a17-224a-4025-96ad-adf8a4c63bfd', 'dee28451-5d62-409e-a1ad-a83f763ac070')
     AND w.pack_nft_id ~ '^[0-9]+$'
     AND NOT EXISTS (SELECT 1 FROM public.pack_rips r
                      WHERE r.collection_id = w.collection_id AND r.pack_nft_id = w.pack_nft_id)
     AND NOT EXISTS (SELECT 1 FROM public.pack_nft_identity i
                      WHERE i.collection_id = w.collection_id AND i.pack_nft_id = w.pack_nft_id)
  ON CONFLICT (collection_id, pack_nft_id) DO NOTHING;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  RAISE NOTICE 'enqueued %', v_n;
  IF v_n > 800 THEN
    RAISE EXCEPTION 'enqueued % rows; expected ~599 — stopping', v_n;
  END IF;
END
$mig$;
