-- 2026-12-06 (Cowork cloud, Panini audit pass) — a Panini price above $10,000 is published when the card's
-- own sales support it, instead of being withheld outright.
--
-- Since 2026-11-04 (`20261105000529`) BOTH Panini FMV tables withhold every fmv_usd > $10,000:
-- panini_fmv_snapshots by its own trigger, fmv_snapshots by fmv_snapshots_block_phantoms (the bridge carries
-- no sales count, so the "HIGH with >= 3 sales in 30 d" exemption can never be met). That was right for the
-- case it was written for (a $500,000 price off a $1,000,000 ask with 0 sales) and wrong for Panini's real
-- top cards. Measured 12-06 ~10 AM PT: 102 editions' latest price is NULL under a LOW / MEDIUM / ASK_ONLY
-- label; 31 of them have >= 3 recorded sales and a last-3 median at or above $10,000 (Lionel Messi Kaboom /49:
-- 24 sales; Kaboom Gold /10: 11 sales; Mbappe Base Prizms Gold /10: 11 sales). Their card pages, the product
-- market caps, collection values and every board show no price for the most valuable cards in the catalogue.
--
-- Rule (both triggers, one helper): a Panini fmv_usd above $10,000 is kept only when the edition has at least
-- 3 recorded sales (panini_sales, amount > 0), and then at no more than the MEDIAN OF ITS LAST 3 SALES. An
-- ask, a lifetime average or one large sale can therefore never publish above what the card last traded for.
-- With fewer than 3 sales the price is withheld exactly as before (26 never-sold ASK_ONLY, 44 with 1-2 sales,
-- 41 of those 1/1s). Other collections' phantom rule is unchanged, and so is the audit row for a withheld price.
-- The live-ask cap (fmv_snapshots_cap_panini_low_to_live_ask) still fires after this on fmv_snapshots.
--
-- No backfill here: the walk re-prices every edition within ~7 days and the bridge carries it across.
--
-- anon-exec: revoked (panini_sales_backed_price) — new fn; REVOKE FROM PUBLIC, anon, authenticated below, service_role granted.
-- anon-exec: unchanged (panini_fmv_snapshots_withhold_over_cap) — CREATE OR REPLACE of an existing fn; ACL preserved, verified anon=false.
-- anon-exec: unchanged (fmv_snapshots_block_phantoms) — CREATE OR REPLACE of an existing fn; ACL preserved, verified anon=false.
--
-- Revert: re-apply the two function bodies from 20261105000529 (withhold_over_cap) and 20260711185416
-- (block_phantoms), then DROP FUNCTION public.panini_sales_backed_price(text). Prices above $10,000 written
-- meanwhile stay as history rows; the next walk writes NULL over them.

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
           ORDER BY s.sold_at DESC
           LIMIT 3) q
$function$;

REVOKE EXECUTE ON FUNCTION public.panini_sales_backed_price(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.panini_sales_backed_price(text) TO postgres, service_role, cron_heavy;

COMMENT ON FUNCTION public.panini_sales_backed_price(text) IS
  'Median of a Panini edition''s last 3 recorded sales (panini_sales, amount > 0), NULL with fewer than 3. The ceiling a Panini price above $10,000 may publish at (2026-12-06); read by panini_fmv_snapshots_withhold_over_cap and fmv_snapshots_block_phantoms.';

CREATE OR REPLACE FUNCTION public.panini_fmv_snapshots_withhold_over_cap()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_backed numeric;
BEGIN
  -- Same ceiling as fmv_snapshots_block_phantoms. Above it a Panini price is kept only when the card has
  -- at least 3 recorded sales, and then at no more than the median of its last 3 (2026-12-06); otherwise
  -- it is withheld. One number per edition across the site.
  IF NEW.fmv_usd > 10000 THEN
    SELECT public.panini_sales_backed_price(pe.external_id) INTO v_backed
      FROM panini_editions pe WHERE pe.id = NEW.edition_id;
    IF v_backed IS NULL THEN
      NEW.fmv_usd := NULL;
    ELSE
      NEW.fmv_usd := LEAST(NEW.fmv_usd, v_backed);
    END IF;
  END IF;
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.fmv_snapshots_block_phantoms()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_collection_id uuid;
  v_external_id text;
  v_backed numeric;
BEGIN
  IF NEW.fmv_usd > 10000
     AND NOT (NEW.confidence::text = 'HIGH' AND COALESCE(NEW.sales_count_30d, 0) >= 3) THEN
    -- Look up collection_id from edition for the audit row
    SELECT collection_id, external_id INTO v_collection_id, v_external_id FROM editions WHERE id = NEW.edition_id;

    -- Panini (2026-12-06): its bridge carries no sales count, so the HIGH + 3 exemption can never be met.
    -- A Panini price is kept when the card has >= 3 recorded sales, at no more than the median of its last 3.
    IF v_collection_id = 'd1a0a7f5-609a-49f4-a1a7-4eaac55b020b'::uuid THEN
      v_backed := public.panini_sales_backed_price(v_external_id);
      IF v_backed IS NOT NULL THEN
        NEW.fmv_usd := LEAST(NEW.fmv_usd, v_backed);
        RETURN NEW;
      END IF;
    END IF;

    -- Audit-log what would have been written
    INSERT INTO fmv_phantom_attempts (
      edition_id, collection_id, attempted_fmv, attempted_wap, attempted_floor,
      confidence, sales_count_30d, source_route
    )
    VALUES (
      NEW.edition_id, v_collection_id, NEW.fmv_usd, NEW.asp_usd, NEW.floor_price_usd,
      NEW.confidence::text, NEW.sales_count_30d, 'trigger_intercept'
    );

    -- Null the phantom values, preserving the audit row
    NEW.fmv_usd := NULL;
    NEW.asp_usd := NULL;
    NEW.floor_price_usd := NULL;
  END IF;
  RETURN NEW;
END;
$function$;
