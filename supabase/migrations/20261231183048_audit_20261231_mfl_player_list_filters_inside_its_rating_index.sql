-- The MFL player list tests position and age inside its rating index.
--
-- WHY. get_mfl_player_catalog passed 8 s on 4 of 5,271 calls in 24 h (12-31, inbox 2026-12-31T1645Z). It walks the rating
-- index, which held neither position nor age, so a filtered search opened the table row of every Player it passed.
-- Trevor, 12-31 10:29 AM PT, asked whether to replace the index: "Do what you think is best".
-- WHAT. (overall DESC, nft_id) INCLUDE (positions, age_at_mint) replaces (overall DESC, nft_id): 33.5 MB, was 18.8 MB. The
-- list is the only reader of the old index; the table is written once a day (mfl_refresh_player_facets, ~5 AM PT).
-- MEASURED through the function, blocks touched, with 20261231183121 (vacuum after each refresh):
--   goalkeepers aged <= 20, page 3:  6,342 -> 2,883 (index) -> 1,950 (index + vacuum)
--   strikers aged <= 18, page 100: 264,641 -> 100,624 -> 6,131
-- Six filter combinations returned identical answers before and after (md5 of the whole jsonb).
-- Revert: CREATE INDEX mfl_player_facets_rating ON public.mfl_player_facets USING btree (overall DESC, nft_id);
--         DROP INDEX public.mfl_player_facets_rating_filters;
SET LOCAL lock_timeout = '3s';
CREATE INDEX mfl_player_facets_rating_filters ON public.mfl_player_facets USING btree (overall DESC, nft_id) INCLUDE (positions, age_at_mint);
DROP INDEX public.mfl_player_facets_rating;
