-- Pokémon Center-exclusive ETB MSRPs read from the publisher's own store (pokemoncenter.com ETB search, page 1),
-- 2026-12-21 ~7:20 AM PT in Trevor's Chrome. Each listing showed $59.99. Page 2 was refused by the site, so the other
-- Pokémon Center ETBs (Prismatic Evolutions, Journey Together, Destined Rivals, Mega Lucario, Phantasmal Flames,
-- Ascended Heroes, 30th Celebration, Delta Reign) stay unverified.
-- Revert: UPDATE public.sealed_products SET msrp_usd = NULL, msrp_source = NULL WHERE id IN (...the ids below...);
-- (Flowing Fists' previous msrp_source was 'UNVERIFIED 2026-12-20: no publisher or distributor price found; was an assumed $59.99'.)
SET LOCAL lock_timeout = '3s';
UPDATE public.sealed_products
   SET msrp_usd = 59.99,
       msrp_source = 'verified 2026-12-21: Pokémon Center store price, $59.99 (pokemoncenter.com/search/elite-trainer-box, page 1)'
 WHERE game = 'pokemon'
   AND id IN (
     'a759d28f-609f-4cc5-a39c-b7254b2bc6e1',  -- Flowing Fists PC ETB
     '26c9a6f1-840b-48b9-aff6-c732c330524c',  -- Pitch Black PC ETB
     '64bc7104-983e-4f1d-a994-e641eba28ece',  -- Perfect Order PC ETB
     'bb6e8285-ce16-44a0-ad00-e6c8284afdf3',  -- Chaos Rising PC ETB
     '8bf31b4b-03d7-40fa-b942-3e6ad51c3c02',  -- Mega Evolution PC ETB (Mega Gardevoir)
     '11a3122a-e4ad-4f49-9c9d-4e8cf4f62a7f',  -- Black Bolt PC ETB
     '7027b845-8a4d-4b1d-afa2-5047d1d33448'   -- White Flare PC ETB
   );
