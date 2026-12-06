-- audit_20261206_ufc_series_3_registered
--
-- 2026-12-06 ~10:38 AM PT (Cowork cloud; Trevor: "Do a full audit and QA on everything related to UFC Strike ... Fix
-- anything you encounter").
--
-- The 8 Aptos-only UFC Strike editions added 2026-11-15 (20261115233737: Pereira UFC 300, Makhachev UFC 311, Chimaev
-- UFC 319, Nickal + Prates UFC 322, Dern vs Ribas 2, Garcia vs Onama, Coleman UFC 10) carry series = 3, which is the
-- chain's own trait: the IPFS metadata of "ALEX PEREIRA | UFC 300" reads {"trait_type":"Series","value":"3"} (read
-- 2026-12-06). collection_series held only 0, 1, 2 for UFC, so /ufc/series/series-3 answered 404, the catalog rail
-- listed three series, and UFC's newest Moments had no series page or series label.
-- Season '2025': all eight were minted on Aptos between 2025-08 and 2025-11 (Series 2 is recorded as 2023-2025).
--
-- Revert: DELETE FROM public.collection_series WHERE collection_id = '9b4824a8-736d-4a96-b450-8dcc0c46b023' AND series_number = 3;

INSERT INTO public.collection_series (collection_id, series_number, display_label, season)
VALUES ('9b4824a8-736d-4a96-b450-8dcc0c46b023', 3, 'Series 3', '2025')
ON CONFLICT (collection_id, series_number) DO NOTHING;
