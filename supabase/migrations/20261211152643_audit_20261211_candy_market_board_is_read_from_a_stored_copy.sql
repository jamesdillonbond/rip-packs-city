-- 2026-12-11 (Cowork cloud; Trevor: "Keep going and do it all" — the Candy market's slow first read).
--
-- /candy-mlb/market reads the view `candy_market_board` on every request, sorted and cut to 500 rows. The view
-- has to build ALL of its rows before the sort can cut any, and each row is expensive:
--
--   Measured 12-11 7:25 AM PT, EXPLAIN (ANALYZE, BUFFERS) of the route's own read (4,127 rows built, 500 kept):
--     62,991 buffers in total
--       20,636  one index probe into wallet_moments_cache per listing, for the card's serial number
--       15,556  candy_fmv_current: newest snapshot per edition out of 39,256 fmv_snapshots rows
--       12,584  the median sale per edition, from every Candy sale (19,872 rows)
--       10,620  editions, 3,067 look-ups
--        3,585  candy_listings itself
--   Warm, that is under a second. COLD it is not: on 12-10 10 PM PT and again on 12-11 7:24 AM PT the first
--   request after a quiet spell answered 503 at the route's 8 s bound, the second took 7.4 s, the third 0.14 s.
--   Every visitor who arrives after a quiet hour gets "Couldn't load" first.
--
-- This stores the view's rows: `mv_candy_market_board` is `SELECT * FROM candy_market_board`, nothing added and
-- nothing left out, refreshed every 15 minutes. The route reads the stored copy (a 4,127-row table: sort and cut
-- cost a few hundred buffers) and the same property scope through `candy_market_board_stored_for_property`.
--
-- ⚠ A stored copy can go stale without failing. `mv_candy_market_board_stamp` is one row holding the time of
-- the last refresh; `refresh_candy_market_board_stored()` refreshes the board and then the stamp in ONE transaction, so the stamp
-- only moves when the board did. The route reads the stamp first and uses the stored copy only while the stamp
-- is under 45 minutes old; otherwise (stamp missing, unreadable, or old) it reads the live view exactly as it
-- did before this migration. The worst case is therefore yesterday's behaviour, never a stale board.
-- The stamp is its own relation rather than a column on the board because a now() column would differ on every
-- row at every refresh, and REFRESH ... CONCURRENTLY would then rewrite all ~4,000 rows every 15 minutes.
--
-- What does NOT change: the view `candy_market_board` (the concierge's board read and
-- `candy_market_board_for_property` still use it); how fresh a listing is (the book is swept 3-hourly; the route
-- still drops rows not re-seen within 12 h of the book's newest sweep, read live from candy_listings).
-- Up to 15 minutes may pass before a new ask, a retired ask or a new FMV shows on the market board.
--
-- Access: both stored relations and the function are service_role only, as the view is (anon=false).
-- anon-exec: revoked (candy_market_board_stored_for_property) — new SQL reader of the stored board; service_role only, as candy_market_board_for_property is.
-- anon-exec: revoked (refresh_candy_market_board_stored) — new refresher, run by pg_cron as postgres (the owner); no API role may execute it.
--
-- Schedule: minutes 1,16,31,46 (4 / 6 / 4 / 5 other jobs in those minutes on 12-11; :41 has 17 and the :07 /
-- :22 / :37 / :52 ticks belong to the insights cache). One refresh re-runs the view once: ~63k buffers, warm.
--
-- Revert: SELECT cron.unschedule('rpc-candy-market-board-stored');
--         DROP FUNCTION public.refresh_candy_market_board_stored();
--         DROP FUNCTION public.candy_market_board_stored_for_property(text);
--         DROP MATERIALIZED VIEW public.mv_candy_market_board_stamp;
--         DROP MATERIALIZED VIEW public.mv_candy_market_board;
--         (the route falls back to the live view by itself as soon as the stamp is gone or old.)

-- Read back after apply (12-11 7:26 AM PT): 4,127 stored rows = 4,127 live rows; 0 live rows missing from the
-- stored copy on (pda_address, token_mint, edition_id, serial_number, ask_usd, fmv_usd, confidence, discount_pct,
-- median_sale_usd, sales_count, venue, last_seen_at); anon / authenticated cannot read either relation or run
-- either function (has_table_privilege / has_function_privilege, all false); service_role reads both relations
-- and runs the property reader; job 994 scheduled as postgres.

CREATE MATERIALIZED VIEW public.mv_candy_market_board AS
SELECT b.* FROM public.candy_market_board b;

CREATE UNIQUE INDEX mv_candy_market_board_pda_key ON public.mv_candy_market_board (pda_address);
CREATE INDEX mv_candy_market_board_edition_idx ON public.mv_candy_market_board (edition_id);

CREATE MATERIALIZED VIEW public.mv_candy_market_board_stamp AS
SELECT 1 AS id, now() AS refreshed_at;

REVOKE ALL ON public.mv_candy_market_board FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.mv_candy_market_board_stamp FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.mv_candy_market_board TO service_role;
GRANT SELECT ON public.mv_candy_market_board_stamp TO service_role;

CREATE FUNCTION public.candy_market_board_stored_for_property(p_slug text)
RETURNS SETOF public.mv_candy_market_board
LANGUAGE sql
STABLE
SET search_path = public, pg_temp
AS $$
  select b.*
  from public.mv_candy_market_board b
  where b.edition_id in (
    select e.id
    from public.editions e
    join public.candy_collections c on c.set_id = e.set_id
    where c.property_slug = p_slug
      and e.collection_id = '209ade70-32c5-4470-bc7c-4793d660f713'
  )
$$;

REVOKE EXECUTE ON FUNCTION public.candy_market_board_stored_for_property(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.candy_market_board_stored_for_property(text) TO service_role;

-- One call refreshes the board and then the stamp. It is ONE statement on purpose: a multi-statement pg_cron
-- command can freeze the scheduler (docs/reference/database.md, 11-30), and one statement is one transaction, so
-- a failed board refresh also leaves the stamp where it was. No EXCEPTION block: a failure must fail the cron run.
CREATE FUNCTION public.refresh_candy_market_board_stored()
RETURNS void
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  REFRESH MATERIALIZED VIEW CONCURRENTLY public.mv_candy_market_board;
  REFRESH MATERIALIZED VIEW public.mv_candy_market_board_stamp;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.refresh_candy_market_board_stored() FROM PUBLIC, anon, authenticated, service_role;

SELECT cron.schedule(
  'rpc-candy-market-board-stored',
  '1,16,31,46 * * * *',
  $cron$SELECT public.refresh_candy_market_board_stored()$cron$
);
