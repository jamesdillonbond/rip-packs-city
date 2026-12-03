-- audit_20261203_moment_acquisitions_placeholder_twins
--
-- 2026-12-02 (Trevor, 9:20 PM PT: "Yes do everything needed"). One purchase sat in
-- moment_acquisitions twice: /api/wallet-search upserts a `ws:<flowId>` placeholder and the
-- April local backfills a `smm:<flowId>` one, and the unique key (nft_id, wallet,
-- transaction_hash) never sees a placeholder as the twin of the real row. 20 rows on 3 wallets
-- repeated a row with the SAME wallet, Moment, collection, date and price (18 `ws:`, 2 `smm:`),
-- and /api/wallet-cost-basis summed both (fixed in the reader, ef4c5a6).
--
-- This migration:
--   1. copies the 20 rows to public.moment_acquisitions_placeholder_twins_20261203 (revert source);
--   2. deletes them, keeping per group a real hash first, then a blank hash, then smm:, then ws:;
--   3. adds a BEFORE INSERT guard that drops a NEW `ws:` / `smm:` placeholder when an identical
--      row (wallet, Moment, collection, date, price) already exists. It fires only on placeholder
--      rows (WHEN clause), so ordinary inserts pay nothing.
--
-- Revert:
--   DROP TRIGGER moment_acquisitions_skip_placeholder_twin_trg ON public.moment_acquisitions;
--   DROP FUNCTION public.moment_acquisitions_skip_placeholder_twin();
--   INSERT INTO public.moment_acquisitions SELECT * FROM public.moment_acquisitions_placeholder_twins_20261203;
--
-- anon-exec: revoked (moment_acquisitions_skip_placeholder_twin) — new trigger fn; REVOKE FROM PUBLIC, anon, authenticated below.

CREATE TABLE public.moment_acquisitions_placeholder_twins_20261203 AS
WITH r AS (
  SELECT a.id,
         row_number() OVER (
           PARTITION BY a.wallet, a.nft_id, a.collection_id, a.acquired_date, a.buy_price
           ORDER BY CASE
                      WHEN a.transaction_hash LIKE 'ws:%' THEN 4
                      WHEN a.transaction_hash LIKE 'smm:%' THEN 3
                      WHEN coalesce(a.transaction_hash, '') = '' THEN 2
                      ELSE 1
                    END,
                    a.created_at, a.id
         ) AS rn,
         count(*) OVER (PARTITION BY a.wallet, a.nft_id, a.collection_id, a.acquired_date, a.buy_price) AS n
  FROM public.moment_acquisitions a
  WHERE a.buy_price > 0
)
SELECT m.*
FROM public.moment_acquisitions m
JOIN r ON r.id = m.id
WHERE r.n > 1 AND r.rn > 1;

ALTER TABLE public.moment_acquisitions_placeholder_twins_20261203 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.moment_acquisitions_placeholder_twins_20261203 FROM PUBLIC, anon, authenticated;

DO $$
DECLARE
  v_backup int;
  v_deleted int;
BEGIN
  SELECT count(*) INTO v_backup FROM public.moment_acquisitions_placeholder_twins_20261203;
  IF v_backup <> 20 THEN
    RAISE EXCEPTION 'expected 20 placeholder twins, found %', v_backup;
  END IF;
  DELETE FROM public.moment_acquisitions m
  USING public.moment_acquisitions_placeholder_twins_20261203 b
  WHERE m.id = b.id;
  GET DIAGNOSTICS v_deleted = ROW_COUNT;
  IF v_deleted <> v_backup THEN
    RAISE EXCEPTION 'deleted % rows, backed up %', v_deleted, v_backup;
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.moment_acquisitions_skip_placeholder_twin()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  -- A `ws:` / `smm:` placeholder for a purchase that is already recorded (same wallet, Moment,
  -- collection, date and price) is a second copy of that purchase: skip it.
  IF EXISTS (
    SELECT 1 FROM public.moment_acquisitions m
    WHERE m.nft_id = NEW.nft_id
      AND m.wallet = NEW.wallet
      AND m.collection_id IS NOT DISTINCT FROM NEW.collection_id
      AND m.acquired_date = NEW.acquired_date
      AND m.buy_price = NEW.buy_price
  ) THEN
    RETURN NULL;
  END IF;
  RETURN NEW;
END;
$function$;

REVOKE EXECUTE ON FUNCTION public.moment_acquisitions_skip_placeholder_twin() FROM PUBLIC, anon, authenticated;

-- CREATE TRIGGER takes a table lock on moment_acquisitions: give up in seconds rather than queue
-- readers (docs/reference/database.md, "lock-taking DDL"). The 12-02 apply ran without this line;
-- the trigger was already the last statement, and it completed at once.
SET LOCAL lock_timeout = '3s';

CREATE TRIGGER moment_acquisitions_skip_placeholder_twin_trg
  BEFORE INSERT ON public.moment_acquisitions
  FOR EACH ROW
  WHEN (NEW.transaction_hash LIKE 'ws:%' OR NEW.transaction_hash LIKE 'smm:%')
  EXECUTE FUNCTION public.moment_acquisitions_skip_placeholder_twin();
