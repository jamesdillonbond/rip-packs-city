-- 2026-12-11 8:13 AM PT (Cowork cloud, night audit continued; Trevor: "Work through anything still open").
-- Two unrelated changes in one migration, because every apply costs ~10-20 s of PGRST002 on user-facing reads.
--
-- 1. THE CANDY MARKET'S "# LISTED" COUNT GETS A STORED COPY.
--    After 20261211152643 the market route read its board from mv_candy_market_board, and an uncached request
--    still took 3 to 4 s. Measured 12-11 8:00 AM PT: the route's next read, candy_listing_floor for <= 500
--    editions, costs 31,660 buffers however few editions are asked for (the view rebuilds the newest snapshot of
--    every Candy edition before it can filter). mv_candy_listing_floor = SELECT * FROM candy_listing_floor
--    (3,067 rows), refreshed by the same function, in the same transaction, as the board and its stamp, so the
--    route's existing stamp check covers it. Only the market route reads the copy; the edition page's floor, the
--    FMV ceiling and set progress still read the view.
--    anon-exec: unchanged (refresh_candy_market_board_stored) — CREATE OR REPLACE of an existing fn; ACL preserved, verified anon=false after apply.
--
-- 2. THE WMC METADATA RECONCILE NO LONGER DEADLOCKS WITH THE PER-WALLET METADATA FILL.
--    pg_cron job 456 (`reconcile_wmc_metadata_from_editions(1200, 45)`, :15 and :45) failed with
--    `deadlock detected` 4 times in 72 h (12-09 12:15 AM and 2:15 AM, 12-10 8:45 AM and 2:15 PM PT). The Postgres
--    log names the other side each time (read for 12-10 2:15 PM): `backfill_wmc_metadata_from_editions(wallet,
--    collection)`, called through PostgREST by the wallet backfill. Both update many wallet_moments_cache rows in
--    one statement; the reconcile walks them by edition, the backfill by wallet, so they take the same row locks
--    in different orders.
--    The reconcile now takes its row locks FIRST, in id order, with FOR UPDATE ... SKIP LOCKED, and updates (and
--    audit-logs) only the rows it locked. A statement that never waits for a row lock cannot be part of a row-lock
--    cycle, so neither side is picked as a deadlock victim on this pair again. A skipped row is, by construction,
--    being written at that moment by the per-wallet fill from the same catalog; the reconcile sees it again on its
--    next lap of the catalog.
--    The body is patched in place with a GUARDED replace (each of four anchors must occur exactly once in the live
--    function or the migration raises), not re-typed: the function is 5.9 kB and carries the cursor rule.
--    SECURITY DEFINER, its search_path / statement_timeout settings and its ACL are preserved by
--    pg_get_functiondef + CREATE OR REPLACE.
--    anon-exec: unchanged (reconcile_wmc_metadata_from_editions) — body-only replace of an existing fn; ACL preserved, verified anon=false after apply.
--
-- Read back after apply (8:13 AM PT): mv_candy_listing_floor 3,067 rows = the view's 3,067, 0 rows differing on
-- (edition_id, confirmed_listing_count, confirmed_floor_usd, listing_count); anon cannot read it, service_role
-- can; the refresh function names all three relations. The reconcile function: prosecdef true, proconfig
-- unchanged, anon EXECUTE false, service_role true, `FOR UPDATE OF w SKIP LOCKED` present, three `FROM locked`
-- (the two audit inserts and the update) and one `FROM changed` (inside the new CTE).
--
-- Revert 1: restore the two-refresh body of refresh_candy_market_board_stored() from 20261211152643, then
--           DROP MATERIALIZED VIEW public.mv_candy_listing_floor; (the route falls back to the view when the
--           stamp is old or missing, but reads the stored copy while the stamp is fresh, so revert the route's
--           listedCountTable first or drop only after the code revert).
-- Revert 2: re-run the DO block with the replaces inverted, or CREATE OR REPLACE the function from the body in
--           supabase/migrations/20260907155956_audit_20260907_wmc_metadata_reconcile_logs_a_heartbeat_on_a_noop_tick.sql
--           (the newest earlier migration that defines it; check prosrc against it first).

CREATE MATERIALIZED VIEW public.mv_candy_listing_floor AS
SELECT f.* FROM public.candy_listing_floor f;

CREATE UNIQUE INDEX mv_candy_listing_floor_edition_key ON public.mv_candy_listing_floor (edition_id);

REVOKE ALL ON public.mv_candy_listing_floor FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.mv_candy_listing_floor TO service_role;

CREATE OR REPLACE FUNCTION public.refresh_candy_market_board_stored()
RETURNS void
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  REFRESH MATERIALIZED VIEW CONCURRENTLY public.mv_candy_market_board;
  REFRESH MATERIALIZED VIEW CONCURRENTLY public.mv_candy_listing_floor;
  REFRESH MATERIALIZED VIEW public.mv_candy_market_board_stamp;
END;
$$;

DO $mig$
DECLARE
  def text := pg_get_functiondef('public.reconcile_wmc_metadata_from_editions(integer, integer)'::regprocedure);
  a text;
  anchors constant text[] := ARRAY[
    'FROM changed c',
    'logged AS (',
    'old_tier, old_set_name, old_player_name, old_team_name FROM changed',
    'old_mint_count, new_mint_count FROM changed'
  ];
BEGIN
  IF position('SKIP LOCKED' in def) > 0 THEN
    RAISE EXCEPTION 'reconcile_wmc_metadata_from_editions already locks with SKIP LOCKED; nothing to patch';
  END IF;
  FOREACH a IN ARRAY anchors LOOP
    IF (length(def) - length(replace(def, a, ''))) / length(a) <> 1 THEN
      RAISE EXCEPTION 'anchor % must occur exactly once in the live function; it does not', quote_literal(a);
    END IF;
  END LOOP;
  def := replace(def, 'FROM changed c', 'FROM locked c');
  def := replace(def, 'old_tier, old_set_name, old_player_name, old_team_name FROM changed',
                      'old_tier, old_set_name, old_player_name, old_team_name FROM locked');
  def := replace(def, 'old_mint_count, new_mint_count FROM changed',
                      'old_mint_count, new_mint_count FROM locked');
  def := replace(def, 'logged AS (',
    'locked AS (' || E'\n' ||
    '      -- 2026-12-11: take the row locks FIRST, in id order, and SKIP rows another writer holds.' || E'\n' ||
    '      -- This statement used to wait for them inside its UPDATE and deadlocked with the per-wallet' || E'\n' ||
    '      -- backfill_wmc_metadata_from_editions (4 times in 72 h). A statement that never waits for a' || E'\n' ||
    '      -- row lock cannot be in a row-lock cycle. A skipped row is being written by that very' || E'\n' ||
    '      -- backfill, from the same catalog, and is seen again on the next lap.' || E'\n' ||
    '      SELECT c.*' || E'\n' ||
    '        FROM changed c' || E'\n' ||
    '        JOIN public.wallet_moments_cache w ON w.id = c.id' || E'\n' ||
    '       ORDER BY w.id' || E'\n' ||
    '         FOR UPDATE OF w SKIP LOCKED' || E'\n' ||
    '    ),' || E'\n' ||
    '    logged AS (');
  EXECUTE def;
END
$mig$;
