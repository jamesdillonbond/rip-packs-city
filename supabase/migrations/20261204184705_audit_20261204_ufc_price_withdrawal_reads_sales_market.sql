-- audit_20261204_ufc_price_withdrawal_reads_sales_market
--
-- 2026-12-04 ~10:47 AM PT (Claude Code cloud). Follow-up to 20261204184349, four minutes later. That migration's new
-- arm asked "was there a sale of this edition in 365 days" of public.sales. Every FMV function reads
-- public.sales_market instead (sales minus issuer buy-backs, #169): a buy-back is the issuer buying at its own offer,
-- not a market sale, and must not be what keeps a price published. The pre-push guard
-- __tests__/fmv-writers-read-sales-market-not-sales.test.ts caught it before the first file reached main.
-- Same body, one table name. No row changes: counted before the write, 0 priced UFC editions with no live ask have a
-- sale in `sales` inside 365 days but none in `sales_market`, so the 29 rows 20261204184349 wrote are the same 29.
-- Function body md5 d2631063… -> 5aafe656…, verified equal to this file.
--
-- anon-exec: unchanged (fmv_snapshots_cap_ufc_to_aptos_ask) — CREATE OR REPLACE of an existing fn; ACL preserved, verified has_function_privilege anon=false, authenticated=false.
--
-- Revert: re-apply the function body in 20261204184349 (reads public.sales), or see that file for the full revert.

CREATE OR REPLACE FUNCTION public.fmv_snapshots_cap_ufc_to_aptos_ask()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  -- UFC Strike (collections.id). Scoped by measurement (2026-11-26, claude/ufc-aptos-status-2026-11-25.md).
  c_ufc constant uuid := '9b4824a8-736d-4a96-b450-8dcc0c46b023';
  v_ask_apt numeric;
  v_apt_usd numeric;
  v_ask numeric;
BEGIN
  IF NEW.collection_id = c_ufc
     AND NEW.confidence IS DISTINCT FROM 'NO_DATA'
     AND NEW.fmv_usd IS NOT NULL
     AND NEW.edition_id IS NOT NULL
  THEN
    SELECT min(l.price_apt)
      INTO v_ask_apt
      FROM public.ufc_aptos_listings l
     WHERE l.edition_id = NEW.edition_id
       AND l.kind = 'single'
       AND l.price_apt > 0
       AND l.last_checked_at > now() - interval '3 days';
    IF v_ask_apt IS NOT NULL THEN
      SELECT d.usd INTO v_apt_usd FROM public.apt_usd_daily d WHERE d.usd > 0 ORDER BY d.day DESC LIMIT 1;
      v_ask := round(v_ask_apt * v_apt_usd, 2);
      IF v_ask IS NOT NULL AND v_ask > 0 AND NEW.fmv_usd > v_ask THEN
        NEW.fmv_usd := v_ask;
        NEW.algo_version := COALESCE(NEW.algo_version, '') || '_aptoscap';
      END IF;
    ELSIF EXISTS (SELECT 1 FROM public.ufc_aptos_listings k WHERE k.last_checked_at > now() - interval '3 days')
      AND NOT EXISTS (SELECT 1 FROM public.sales_market s
                       WHERE s.edition_id = NEW.edition_id
                         AND s.sold_at > now() - interval '365 days')
    THEN
      -- 2026-12-04: no live single ask on the one venue UFC trades on (and the listings lane IS reporting, so
      -- "no ask" is a reading, not a dark lane), and no market sale of this edition in a year (sales_market:
      -- sales minus issuer buy-backs, #169). Nothing current stands
      -- behind a price, so none is published: the row is written as a withdrawn price (NULL / NO_DATA), the
      -- shape the cold-tail writer already uses and every wallet reader already treats as "last price, stale".
      NEW.fmv_usd := NULL;
      NEW.confidence := 'NO_DATA';
      NEW.algo_version := COALESCE(NEW.algo_version, '') || '_silent';
    END IF;
  END IF;
  RETURN NEW;
END;
$function$;
