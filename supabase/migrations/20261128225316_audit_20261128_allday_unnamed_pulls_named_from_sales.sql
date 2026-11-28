-- audit_20261128_allday_unnamed_pulls_named_from_sales
-- 2,998 All Day pack_open_pulls rows had no edition (11-28 2:55 PM PT): Atlas was asked 5 times
-- and answered nothing, and the sales leg of collect_wallet_pack_pulls is Top Shot only. 543 of
-- them have a recorded sale of the same NFT id with an edition. Control: on the 15,082 All Day
-- pulls that ARE named and have a sale, the sale's edition agrees on 15,082 (0 ambiguous ids).
-- Names only NULL rows, only where every sale of that id agrees on one edition, and only an
-- edition that exists in All Day's editions. A named row is never overwritten.
-- No All Day row carried resolved_via = 'sales' before this (only Top Shot), so the revert is exact:
--   UPDATE public.pack_open_pulls SET edition_id = NULL, resolved_via = NULL, resolved_at = NULL
--    WHERE collection_id = 'dee28451-5d62-409e-a1ad-a83f763ac070' AND resolved_via = 'sales';
DO $mig$
DECLARE
  v_ad constant uuid := 'dee28451-5d62-409e-a1ad-a83f763ac070';
  v_pre integer;
  v_n integer;
BEGIN
  SELECT count(*) INTO v_pre FROM public.pack_open_pulls
   WHERE collection_id = v_ad AND resolved_via = 'sales';
  IF v_pre <> 0 THEN
    RAISE EXCEPTION 'All Day already has % resolved_via=sales rows; revert would not be exact', v_pre;
  END IF;

  WITH named AS (
    SELECT o.pack_nft_id, o.nft_id, s.edition_id
      FROM public.pack_open_pulls o
      JOIN LATERAL (
        SELECT count(DISTINCT x.edition_id) AS n_ed, min(x.edition_id::text)::uuid AS edition_id
          FROM public.sales x
         WHERE x.collection_id = v_ad AND x.nft_id = o.nft_id AND x.edition_id IS NOT NULL
      ) s ON s.n_ed = 1
      JOIN public.editions e ON e.id = s.edition_id AND e.collection_id = v_ad
     WHERE o.collection_id = v_ad AND o.edition_id IS NULL
  )
  UPDATE public.pack_open_pulls o
     SET edition_id = n.edition_id, resolved_via = 'sales', resolved_at = now()
    FROM named n
   WHERE o.collection_id = v_ad AND o.pack_nft_id = n.pack_nft_id AND o.nft_id = n.nft_id
     AND o.edition_id IS NULL;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  RAISE NOTICE 'named % All Day pulls from sales', v_n;
  IF v_n < 400 OR v_n > 700 THEN
    RAISE EXCEPTION 'named % rows; expected ~543 (2:55 PM PT measure) — stopping', v_n;
  END IF;
END
$mig$;
