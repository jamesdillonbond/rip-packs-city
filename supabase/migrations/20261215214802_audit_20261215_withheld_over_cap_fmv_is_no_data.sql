-- 2026-12-15 (PT): a withheld over-cap FMV is written as NO_DATA, not as a confidence with no price.
-- Deep-audit C-3 (docs/handoff-2026-12-15-deep-audit.md), write half. 110 edition_fmv_current rows
-- carried a non-NO_DATA confidence with a NULL fmv_usd (Panini LOW 47 / ASK_ONLY 30 / MEDIUM 5;
-- Top Shot ASK_ONLY 18 / SALES_ONLY 3 / STALE 2 / MEDIUM 1; All Day SALES_ONLY 3; UFC 1). 87 of
-- them are editions fmv_snapshots_block_phantoms has intercepted (fmv_phantom_attempts): the
-- trigger NULLs fmv/asp/floor and left the label as written, so a confidence count (the concierge
-- HIGH/MEDIUM headline, fixed on the read side in ede9f7f77) read them as priced. Its Panini twin,
-- panini_fmv_snapshots_withhold_over_cap, does the same (587 panini_fmv_snapshots rows).
-- Now both set confidence = 'NO_DATA' on the WITHHELD branch only; a price kept at the sales-backed
-- ceiling (LEAST(price, last-3 median)) keeps its label. Same withdrawn shape as
-- fmv_snapshots_cap_ufc_to_aptos_ask and the cold-tail writer.
-- Triggers after block_phantoms (alphabetical): none tests `fmv_usd IS NULL`, none restores a price
-- with GREATEST/COALESCE, and the one negated confidence gate (cap_ufc: IS DISTINCT FROM 'NO_DATA')
-- now skips a row it previously skipped anyway on `fmv_usd IS NOT NULL` (checked 2026-12-15).
-- Forward-only: existing rows are relabelled when their edition is next written (no data UPDATE here).
-- Base: both bodies = 20261206175927 (prosrc md5 96e0b119acf61ce5aa73db7d84a0d510 /
-- dd8310c1c0860caafc6169dd1c4d1c30), re-read right before.
-- The remaining 23 rows (Top Shot ultimate-v1 ASK_ONLY with an ask_proxy_fmv, etc.) are another
-- writer and are not addressed here.
-- Pinned: supabase/tests/fmv_block_phantoms.sql, supabase/tests/panini_fmv_snapshots_withhold_over_cap.sql.
--
-- anon-exec: unchanged (fmv_snapshots_block_phantoms, panini_fmv_snapshots_withhold_over_cap) — trigger functions, CREATE OR REPLACE; ACL preserved.
--
-- Revert: re-apply both functions from 20261206175927_audit_20261206_panini_over_cap_price_published_when_sales_backed.sql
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
      -- 2026-12-15 (deep-audit C-3): a withheld price is NO_DATA, never a confidence with no price.
      NEW.confidence := 'NO_DATA';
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
    -- 2026-12-15 (deep-audit C-3): the label goes with the price. Leaving it as written published
    -- LOW / ASK_ONLY / MEDIUM rows with no FMV (87 of the 110 such edition_fmv_current rows on
    -- 2026-12-15); a confidence count read them as priced. Same withdrawn shape as
    -- fmv_snapshots_cap_ufc_to_aptos_ask and the cold-tail writer (NULL / NO_DATA).
    NEW.confidence := 'NO_DATA';
  END IF;
  RETURN NEW;
END;
$function$;
