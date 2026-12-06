-- 2026-12-06 ~11:35 AM PT (Cowork cloud, Panini audit pass) — correction to this morning's `20261206175927`.
--
-- That migration lets a Panini price above $10,000 publish at the median of the card's last 3 recorded sales.
-- It counted every sale. docs/operations/big-spender-watch.md already records that Panini's six-figure prints
-- are largely circular: a handful of accounts trade the same cards with each other at $100k-$210k, and
-- big_spender_wallets.reciprocal_flag marks them (a top-sale counterparty also bought a top sale from the
-- wallet). Measured before any price published (0 rows over $10,000 written since the morning apply): of the
-- 31 editions that rule would publish, 28 have a flagged account on at least one of their last 3 sales and 10
-- on all three; five accounts are 38 % of all sides of the 154 sales at $10,000+.
--
-- Rule now: a sale backs a price only when NEITHER its buyer nor its seller is a reciprocal-flagged wallet.
-- Still 3 such sales, still the median of the last 3. Effect on the same editions: 26 keep 3+ clean sales;
-- LeBron James Kaboom Gold /10 no longer reads $160,000, Victor Wembanyama Base Prizms Gold /10 reads $20,000
-- instead of $115,000, Lionel Messi Kaboom /49 is unchanged at $14,000.
-- Not caught: a ring of three or more accounts with no two-way pair. The flag is pairwise.
--
-- Only the helper changes; both triggers call it by name.
-- anon-exec: unchanged (panini_sales_backed_price) — CREATE OR REPLACE of an existing fn; ACL preserved, verified anon=false.
--
-- Revert: re-apply the helper body from 20261206175927.

CREATE OR REPLACE FUNCTION public.panini_sales_backed_price(p_external_id text)
 RETURNS numeric
 LANGUAGE sql
 STABLE
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT CASE WHEN count(*) >= 3
              THEN (percentile_cont(0.5) WITHIN GROUP (ORDER BY q.amount_usd::float8))::numeric
         END
    FROM (SELECT s.amount_usd
            FROM panini_sales s
           WHERE s.edition_external_id = p_external_id
             AND s.amount_usd > 0
             AND NOT EXISTS (SELECT 1 FROM big_spender_wallets b
                              WHERE b.reciprocal_flag
                                AND lower(b.wallet_key) IN (lower(s.buyer), lower(s.seller)))
           ORDER BY s.sold_at DESC
           LIMIT 3) q
$function$;

COMMENT ON FUNCTION public.panini_sales_backed_price(text) IS
  'Median of a Panini edition''s last 3 recorded sales (panini_sales, amount > 0) in which neither party is a reciprocal-flagged big_spender_wallets account; NULL with fewer than 3. The ceiling a Panini price above $10,000 may publish at (2026-12-06); read by panini_fmv_snapshots_withhold_over_cap and fmv_snapshots_block_phantoms.';
