-- 2026-12-25 (PT) sealed board: three cuts to what one call reads. QUEUED, NOT APPLIED (handoff 12-23 queue item 36).
-- Built and measured by the evening-audit thread, 5:17 to 5:34 AM PT 12-25. Apply it as a migration named
-- audit_20261225_sealed_board_reads_by_date and commit this file under the version apply_migration records.
--
-- Why: the board read past its 10 s bound is the largest user-facing error group on the estate (31 events,
-- 25 users in the 24 h to the 12-25 overnight pass). Warm, the function is fast (0.3 s). Its cost is the
-- NUMBER OF PAGES it needs in memory: 43,378 for the Pokemon board, and a quiet hour leaves many of them out.
--
--   1. `latest` read each product's own page of the (product_id, snapshot_date) index: one visit per product,
--      3,006 for Pokemon, 3,860 for Magic. It now reads the last 14 days BY DATE, once, and joins. A night's
--      reads sit together in the table, so that is the same ~1,500 pages for every game, set and search.
--   2. `newest` walked the game's 14 days to find its newest read (3,287 pages). It now asks for the newest
--      date any game was read (one index probe) and keeps it when this game has a priced read on that date.
--      No date is later, so that date is the game's own newest. A game with no priced read on it takes the
--      old walk, unchanged.
--   3. The 7-day and 30-day changes were read for every priced product of the game (about 1,900 x 2 index
--      probes) and then all but 100 rows were dropped. Only the view that filters and sorts on a change
--      ('change7' / 'change30') still reads that one for every row. Everything else reads them for the rows
--      it returns.
--
-- Measured on production THROUGH the function (its real, generic plan), warm, blocks touched:
--   Pokemon board as the page calls it ('spread', the 7 public types, 200 rows)   36,291 -> 4,647
--   Magic board, same call                                                        36,586 -> 4,386
--   Pokemon board, no type filter, 100 rows                                       43,378 -> 4,487
--   one Pokemon set page (group 23821)                                            23,008 -> 3,625
--   Magic 'change7', no type filter                                               58,907 -> 13,185
-- Warm time for the Pokemon page call 204 ms -> 88 ms. The cold cost is not measured: it cannot be
-- produced on demand, and the number that decides it is the page count above.
--
-- Same answers: the live function against this body, on production, 102 calls (6 games x 5 views with the
-- page's own arguments; 6 games x 6 views unfiltered; then type filters, searches with padding, limits
-- 0 / 1 / 500, two set pages, an unknown game): 7,855 rows, 0 differing, row order and total_count included. On a local Postgres with six synthetic games built to reach every
-- branch (a game whose newest read is 3 days behind the others, one read on the newest date with no price,
-- one with nothing in 14 days, one product, unpriced days, a second sub_type): 11,025 calls, 32,947 rows,
-- 0 differing. Seven planted defects in this body were each reported by that comparison.
--
-- One thing the comparison cannot settle: where a product has two priced rows on one date and neither is
-- 'Normal', the old body and this one each pick one of the two and nothing fixes which. Production has no
-- such day (every row of the last 60 days is 'Normal', 97,325 of them), so today both pick the same row.
--
-- Guard: refuses to run unless the live body is the 20261223051915 one (md5 ad47717c...).
-- Revert: re-apply the CREATE OR REPLACE in 20261223051915_audit_20261222_sealed_board_single_join.sql.

SET LOCAL lock_timeout = '3s';

DO $g$
BEGIN
  IF (SELECT md5(prosrc) FROM pg_proc WHERE oid = 'public.get_sealed_board_view(text, text, text[], integer, text, bigint)'::regprocedure)
     IS DISTINCT FROM 'ad47717cd0361b53b3ef38ec40ca77a2' THEN
    RAISE EXCEPTION 'get_sealed_board_view changed since 20261223051915; re-read the live body before replacing it';
  END IF;
END
$g$;

CREATE OR REPLACE FUNCTION public.get_sealed_board_view(p_game text, p_view text, p_types text[], p_limit integer, p_query text, p_group_id bigint DEFAULT NULL)
RETURNS TABLE(product_id uuid, game text, group_name text, name text, product_type text, tcgplayer_url text,
              image_url text, msrp_usd numeric, msrp_source text, released_on date, market_usd numeric,
              priced_on date, spread_pct numeric, change_7d_pct numeric, change_30d_pct numeric, total_count bigint)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  WITH prods AS (
    SELECT p.* FROM public.sealed_products p
     WHERE p.game = p_game AND (p_types IS NULL OR p.product_type = ANY (p_types))
       AND (p_group_id IS NULL OR p.group_id = p_group_id)
       AND (NULLIF(btrim(p_query), '') IS NULL
            OR p.name ILIKE '%' || btrim(p_query) || '%' OR p.group_name ILIKE '%' || btrim(p_query) || '%')
  ), latest AS (
    -- 2026-12-25: the 14 days are read BY DATE, once, and joined to the products asked for. Before, each product's
    -- own index page was visited (3,006 of the index's 6,298 pages for Pokemon, the rest for Magic), and those pages
    -- are what a quiet hour leaves out of memory. A night's reads sit together, so 14 days are about 1,500 pages for
    -- every game, set and search alike, and every call reads the same ones. OFFSET 0 keeps the planner from turning
    -- this back into one visit per product.
    SELECT DISTINCT ON (s.product_id) p.*, s.market_usd, s.low_usd, s.snapshot_date
      FROM (SELECT r.product_id, r.snapshot_date, r.sub_type, r.market_usd, r.low_usd
              FROM public.sealed_price_snapshots r
             WHERE r.market_usd IS NOT NULL AND r.snapshot_date >= current_date - 14
            OFFSET 0) s
      JOIN prods p ON p.id = s.product_id
     ORDER BY s.product_id, s.snapshot_date DESC, (s.sub_type = 'Normal') DESC
  ), newest AS (
    -- the GAME's newest read, not the filtered set's: a search or type filter must not move the stale cut-off.
    -- 2026-12-25: asked in two steps. First the newest date ANY game was read (one index probe), kept when this
    -- game has a priced read on that date (a few probes). No date is later than that one, so a game priced on it
    -- has it as its own newest. Only a game with no priced read on it takes the 14-day walk this step used to be.
    SELECT COALESCE(
      (SELECT g.d
         FROM (SELECT max(x.snapshot_date) AS d FROM public.sealed_price_snapshots x WHERE x.snapshot_date >= current_date - 14) g
        WHERE EXISTS (SELECT 1
                        FROM public.sealed_products p JOIN public.sealed_price_snapshots s ON s.product_id = p.id AND s.snapshot_date = g.d
                       WHERE p.game = p_game AND s.market_usd IS NOT NULL)),
      (SELECT max(s.snapshot_date)
         FROM public.sealed_price_snapshots s JOIN public.sealed_products p ON p.id = s.product_id
        WHERE p.game = p_game AND s.snapshot_date >= current_date - 14 AND s.market_usd IS NOT NULL)) AS d
  ), base AS (
    SELECT p.id, p.game, p.group_name, p.name, p.product_type, p.tcgplayer_url, p.image_url,
           CASE WHEN p.msrp_source ~* '^verified' AND p.msrp_usd > 0 THEN p.msrp_usd END AS msrp,
           p.msrp_source, p.group_published_on, p.market_usd, p.low_usd, p.snapshot_date,
           COALESCE(p.group_published_on > (now() AT TIME ZONE 'America/Los_Angeles')::date, false) AS preorder
      FROM latest p
     WHERE p.market_usd >= 5 AND p.snapshot_date >= (SELECT d FROM newest) - 3
  ), scored AS (
    SELECT b.*,
           CASE WHEN b.msrp IS NOT NULL AND NOT b.preorder THEN round((b.market_usd / b.msrp - 1) * 100, 1) END AS spread,
           -- 2026-12-25: the two changes are read here, for every priced product, only by the view that filters and
           -- sorts on them. Every other view reads them below, for the rows it returns (100, not about 1,900).
           CASE WHEN p_view = 'change7' THEN (SELECT round((b.market_usd / NULLIF(o.market_usd, 0) - 1) * 100, 1)
              FROM public.sealed_price_snapshots o
             WHERE o.product_id = b.id AND o.market_usd IS NOT NULL AND o.snapshot_date BETWEEN b.snapshot_date - 10 AND b.snapshot_date - 7
             ORDER BY o.snapshot_date DESC, (o.sub_type = 'Normal') DESC LIMIT 1) END AS c7,
           CASE WHEN p_view = 'change30' THEN (SELECT round((b.market_usd / NULLIF(o.market_usd, 0) - 1) * 100, 1)
              FROM public.sealed_price_snapshots o
             WHERE o.product_id = b.id AND o.market_usd IS NOT NULL AND o.snapshot_date BETWEEN b.snapshot_date - 37 AND b.snapshot_date - 30
             ORDER BY o.snapshot_date DESC, (o.sub_type = 'Normal') DESC LIMIT 1) END AS c30
      FROM base b
  ), filtered AS (
    SELECT * FROM scored
     WHERE (p_view IS DISTINCT FROM 'below' OR spread < 0)
       -- 'change7' (Moved this week): a move of 5%+ against a read 7-10 days back, and a listing within 1.5x the market
       -- price, so a single sale far from any listing (an XY box at $10,500 with the cheapest at $30,000) cannot top it.
       AND (p_view IS DISTINCT FROM 'change7' OR (abs(c7) >= 5 AND low_usd IS NOT NULL AND low_usd <= 1.5 * market_usd))
       -- 'change30' takes the same listing rule (2026-12-21): its top rows were one-sale jumps with no listing near them.
       AND (p_view IS DISTINCT FROM 'change30' OR (c30 IS NOT NULL AND low_usd IS NOT NULL AND low_usd <= 1.5 * market_usd))
  ), page AS (
    -- the rows this call returns, numbered in the board's order; the count is of every row that passed the filters
    SELECT f.*, count(*) OVER () AS total_count,
           row_number() OVER (ORDER BY
             CASE WHEN p_view = 'below' THEN f.spread END ASC NULLS LAST,
             CASE WHEN p_view = 'market' THEN f.market_usd END DESC NULLS LAST,
             CASE WHEN p_view = 'change30' THEN f.c30 END DESC NULLS LAST,
             CASE WHEN p_view = 'change7' THEN abs(f.c7) END DESC NULLS LAST,
             CASE WHEN p_view IS NULL OR p_view NOT IN ('below', 'market', 'change30', 'change7') THEN f.spread END DESC NULLS LAST,
             f.market_usd DESC, f.id) AS rn
      FROM filtered f
     ORDER BY rn
     LIMIT LEAST(GREATEST(COALESCE(p_limit, 100), 1), 500)
  )
  SELECT b.id, b.game, b.group_name, b.name, b.product_type, b.tcgplayer_url, b.image_url, b.msrp, b.msrp_source,
         b.group_published_on, b.market_usd, b.snapshot_date, b.spread,
         CASE WHEN p_view = 'change7' THEN b.c7 ELSE (SELECT round((b.market_usd / NULLIF(o.market_usd, 0) - 1) * 100, 1)
              FROM public.sealed_price_snapshots o
             WHERE o.product_id = b.id AND o.market_usd IS NOT NULL AND o.snapshot_date BETWEEN b.snapshot_date - 10 AND b.snapshot_date - 7
             ORDER BY o.snapshot_date DESC, (o.sub_type = 'Normal') DESC LIMIT 1) END,
         CASE WHEN p_view = 'change30' THEN b.c30 ELSE (SELECT round((b.market_usd / NULLIF(o.market_usd, 0) - 1) * 100, 1)
              FROM public.sealed_price_snapshots o
             WHERE o.product_id = b.id AND o.market_usd IS NOT NULL AND o.snapshot_date BETWEEN b.snapshot_date - 37 AND b.snapshot_date - 30
             ORDER BY o.snapshot_date DESC, (o.sub_type = 'Normal') DESC LIMIT 1) END,
         b.total_count
    FROM page b
   ORDER BY b.rn;
$$;

-- anon-exec: revoked (get_sealed_board_view) — CREATE OR REPLACE keeps the ACL; read 12-25 5:20 AM PT with has_function_privilege: anon false, authenticated false, service_role true. Read it back after the apply.
