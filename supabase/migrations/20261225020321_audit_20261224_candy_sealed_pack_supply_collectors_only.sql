-- Sealed Candy packs per product: count the ones collectors hold (2026-12-24).
--
-- 20261224220511 counted every pack token as sealed. An opened Candy pack is not burnt: its token goes back to Candy's
-- own wallet, beside the packs Candy never sold, and the chain does not say which is which. Read 12-24 6 PM PT: all 216
-- Gold Series pack tokens and all 2,414 All-Star Game ones still exist, 159 and 1,937 of them in jiY25V...hua. So the
-- only count that means "sealed, in someone's hands" leaves Candy's wallets out. Escrow-held packs (listed on Magic
-- Eden) are a collector's and stay in. The view had not answered yet (three-day gate, first answer 12-27).
--
-- Same columns, same gate. Revert: re-run the view from 20261224220511.
CREATE OR REPLACE VIEW public.candy_sealed_pack_supply WITH (security_invoker = on) AS
SELECT s.pack_collection,
       count(*) AS sealed,
       max(s.last_seen_at) AS seen_at
  FROM public.candy_sealed_packs s
  JOIN public.candy_collections c ON c.address = s.pack_collection
 WHERE s.last_seen_at >= COALESCE(c.last_census_at, s.last_seen_at) - interval '4 days'
   AND NOT EXISTS (SELECT 1 FROM public.candy_house_wallets h WHERE h.wallet_address = s.owner)
   AND (SELECT min(first_seen_at) FROM public.candy_sealed_packs) < now() - interval '3 days'
 GROUP BY s.pack_collection;
COMMENT ON VIEW public.candy_sealed_pack_supply IS 'Sealed Candy packs held outside Candy''s own wallets, per product. An opened pack''s token returns to Candy''s wallet, so tokens there are never counted as sealed.';
