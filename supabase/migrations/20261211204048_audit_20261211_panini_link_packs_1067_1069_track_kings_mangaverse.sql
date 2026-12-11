-- 2026-12-11 PT (Cowork; Trevor: "Keep going" after the Mangaverse drop check).
-- Link the two newest Panini pack rows to their card products so pack EV can be modeled once the
-- cards are walked and priced:
--   1067 "2026 Panini NFT Track Kings Racing" (drop 12-04) -> set 2462 (named 12-11 from its marketplace
--        card page title; insert lines 2411 / 2408 / 2336 are the same drop, admitted, unnamed)
--   1069 "2026 Panini NFT Mangaverse Football" (drop 12-11 8 AM PT) -> set 2465
-- The ingest route sets product_set_id by product name on the next pack write; this links them now.
-- Names are also set here so a fresh environment matches production.
-- REVERT: update public.panini_pack_state set product_set_id = null where id in ('1067','1069');
--         update public.panini_products set name = null where set_id = 2462;
update public.panini_products
   set name = '2026 Panini NFT Track Kings Racing'
 where set_id = 2462 and name is null;

update public.panini_pack_state s
   set product_set_id = p.set_id
  from public.panini_products p
 where s.id in ('1067', '1069')
   and s.product_set_id is null
   and lower(p.name) = lower(s.product_name);
