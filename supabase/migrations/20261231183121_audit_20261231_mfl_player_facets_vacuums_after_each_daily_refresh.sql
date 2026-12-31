-- mfl_player_facets is vacuumed after each daily refresh, so the player list's reads stay inside the index.
--
-- WHY. The refresh rewrites a few thousand of 423,919 rows (27% of pages were not all-visible on 12-31). An index-only scan
-- must open the table for every row on such a page, and the default threshold (20% of rows) lets that build up for weeks.
-- WHAT. Vacuum once 500 rows are dead. Setting it started one at 10:31 AM PT: 4,798 of 4,798 pages all-visible after.
-- Revert: ALTER TABLE public.mfl_player_facets RESET (autovacuum_vacuum_scale_factor, autovacuum_vacuum_threshold);
SET LOCAL lock_timeout = '3s';
ALTER TABLE public.mfl_player_facets SET (autovacuum_vacuum_scale_factor = 0, autovacuum_vacuum_threshold = 500);
