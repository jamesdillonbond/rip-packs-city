-- 2026-12-21 evening: the app calls the 5-arg get_sealed_board_view (with p_query) since commit 2c7a5eb, verified
-- live (search on /sealed). The 4-arg overload has no caller left. Revert: re-run 20261222014352.
SET LOCAL lock_timeout = '3s';
DROP FUNCTION IF EXISTS public.get_sealed_board_view(text, text, text[], integer);
