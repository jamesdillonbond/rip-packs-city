-- get_top_sales picks the dearest sales from an index alone, then opens only those rows.
--
-- WHY. The Analytics tab's "top sales" for "this year" hit its 30 s limit at 11:00 and 11:31 AM PT 12-31 (and 9:37 PM 12-30).
-- It opened the sales row of every $100+ sale of the period to compare prices: 18,862 this year (all collections), scattered;
-- 24,037 blocks and 7.3 s for Top Shot with 10,850 read from disk.
-- WHAT.
--   1. idx_sales_2026_top_sales_board also holds collection, edition and price (1.2 MB, was 0.6 MB), so the pick needs no row.
--      Its condition is now the price alone. edition_id is NOT NULL on sales_2026, so Postgres drops an "edition_id IS NOT
--      NULL" from the query and then cannot use an index whose condition names it, unless a join on edition_id proves it again
--      (docs/reference/database.md). sales_2027 (empty until 4 PM PT) gets the same index.
--   2. The function reads the dearest p_limit keys from the index, then looks up each. LATERAL ... OFFSET 0 is what makes it a
--      lookup: the planner cannot see that the list is short.
--   The full read for a short list is unchanged.
-- Two drafts gave the same answers at 20 times the cost (365,628 blocks for the year) and were never applied: one met the
-- condition trap above.
-- MEASURED, warm, limit 10, old -> new: this year 18,030 -> 4,343 blocks; 90 days 2,517 -> 471; 30 days 933 -> 338. 60 calls
-- (five collections, four periods, limits 5, 10, 25): same prices in the same order, same rows above the lowest price shown.
--
-- The 2026 index was built first, without blocking, by a one-time pg_cron job at 11:41 AM PT (removed here):
--   CREATE INDEX CONCURRENTLY idx_sales_2026_top_sales_v2 ON public.sales_2026 USING btree (sold_at DESC)
--     INCLUDE (collection_id, edition_id, price_usd) WHERE (price_usd >= (100)::numeric);
-- idx_sales_2026_top_sales_cover was the first attempt, with the old condition; dropped here. A database built from these
-- files has neither, hence IF [NOT] EXISTS.
--
-- anon-exec: unchanged (get_top_sales) — CREATE OR REPLACE of an existing function, same signature; ACL preserved: anon=true, authenticated=true, service_role=true (SECURITY INVOKER read, as before).
--
-- REVERT. Function: the block in 20261224063600_audit_20261223_get_top_sales_gates_the_original_read_through_its_limit.sql.
-- It works with the new index; to restore the old one too, build it on (sold_at DESC) WHERE price_usd >= 100 AND edition_id IS
-- NOT NULL, CONCURRENTLY from a one-time pg_cron job, and swap the names.

SET LOCAL lock_timeout = '3s';
CREATE INDEX IF NOT EXISTS idx_sales_2026_top_sales_v2 ON public.sales_2026 USING btree (sold_at DESC) INCLUDE (collection_id, edition_id, price_usd) WHERE (price_usd >= (100)::numeric);
DROP INDEX IF EXISTS public.idx_sales_2026_top_sales_cover;
DROP INDEX IF EXISTS public.idx_sales_2026_top_sales_board;
ALTER INDEX public.idx_sales_2026_top_sales_v2 RENAME TO idx_sales_2026_top_sales_board;
DROP INDEX public.idx_sales_2027_top_sales_board;
CREATE INDEX idx_sales_2027_top_sales_board ON public.sales_2027 USING btree (sold_at DESC) INCLUDE (collection_id, edition_id, price_usd) WHERE (price_usd >= (100)::numeric);

CREATE OR REPLACE FUNCTION public.get_top_sales(p_collection_id uuid DEFAULT '95f28a17-224a-4025-96ad-adf8a4c63bfd'::uuid, p_since timestamp with time zone DEFAULT (now() - '30 days'::interval), p_limit integer DEFAULT 10)
 RETURNS json
 LANGUAGE sql
 STABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$
  -- 2026-12-23: the Analytics tab's "top sales" sorted every sale in the period to keep the dearest
  -- few (Top Shot, 30 days: 116,503 rows fetched from the table, 75,003 pages, to return 10).
  -- `hi` asks the small partial indexes first (idx_sales_YYYY_top_sales_board: sales of $100 and
  -- up, by sold_at). EXACT, never approximate: if the period holds at least p_limit
  -- such sales in this collection, the dearest p_limit of them ARE the dearest p_limit of all, since
  -- every sale left out is under $100. With fewer, `hi` proves nothing and the original read runs,
  -- unchanged. Rows that tie on price are unordered here, as they were before.
  -- The original read is switched off THROUGH ITS LIMIT (0 when `hi` filled the list), never
  -- through a WHERE: a constant filter above its join made the planner hash every edition
  -- (10,266 pages for LaLiga, 30 days, against 119) for the first fifteen minutes this was live.
  -- A Limit of 0 returns before it asks its input for a row, so that read is never started.
  -- 2026-12-31: `hi` opened the sales row of every $100+ sale in the period to compare prices (this
  -- year, all collections: 18,862 rows across the table; it ran past the 30 s limit on a cold cache). `top`
  -- now picks the dearest p_limit from the index alone, which carries the price, collection and
  -- edition, and `hi` opens the rows of those. Sales that share an edition, a time and a price are one
  -- key in `top` and all of them come back in `hi`, whose own LIMIT cuts the list to p_limit.
  -- A key whose edition has no row leaves `hi` short, and a short `hi` proves nothing, as above.
  WITH top AS MATERIALIZED (
    SELECT s.edition_id, s.sold_at, s.price_usd
    FROM sales s
    WHERE s.collection_id = p_collection_id
      AND s.sold_at >= p_since
      AND s.price_usd >= 100
    ORDER BY s.price_usd DESC
    LIMIT p_limit
  ), hi AS MATERIALIZED (
    -- LATERAL with OFFSET 0: a lookup per key. A plain join cannot see how few keys there are.
    SELECT r.price_usd, r.sold_at, r.serial_number, r.marketplace, r.player_name, r.set_name, r.tier, r.circulation_count
    FROM (SELECT DISTINCT top.edition_id, top.sold_at, top.price_usd FROM top) k
    CROSS JOIN LATERAL (
      SELECT
        s.price_usd,
        s.sold_at,
        s.serial_number,
        s.marketplace,
        e.player_name,
        e.set_name,
        e.tier::text AS tier,
        e.circulation_count
      FROM sales s
      JOIN editions e ON e.id = s.edition_id
      WHERE s.edition_id = k.edition_id
        AND s.sold_at = k.sold_at
        AND s.price_usd = k.price_usd
        AND s.collection_id = p_collection_id
      OFFSET 0
    ) r
    ORDER BY r.price_usd DESC
    LIMIT p_limit
  ), filled AS MATERIALIZED (
    SELECT (p_limit IS NOT NULL AND (SELECT count(*) FROM hi) >= p_limit) AS ok
  )
  SELECT json_agg(row_to_json(t)) FROM (
    SELECT u.price_usd, u.sold_at, u.serial_number, u.marketplace,
           u.player_name, u.set_name, u.tier, u.circulation_count
    FROM (
      SELECT hi.* FROM hi WHERE (SELECT f.ok FROM filled f)
      UNION ALL
      SELECT lo.* FROM (
        SELECT
          s.price_usd,
          s.sold_at,
          s.serial_number,
          s.marketplace,
          e.player_name,
          e.set_name,
          e.tier::text AS tier,
          e.circulation_count
        FROM sales s
        JOIN editions e ON e.id = s.edition_id
        WHERE s.collection_id = p_collection_id
          AND s.sold_at >= p_since
          AND s.price_usd > 0
        ORDER BY s.price_usd DESC
        LIMIT CASE WHEN (SELECT f.ok FROM filled f) THEN 0 ELSE p_limit END
      ) lo
    ) u
    ORDER BY u.price_usd DESC
  ) t;
$function$;
