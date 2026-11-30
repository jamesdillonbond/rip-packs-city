-- audit_20261130_panini_serials_raw_sale_flags
--
-- 2026-11-30 ~6:30 AM PT (Claude Code, laptop; Trevor: "Do what you think is best long term").
-- Inbox 2026-11-29T0130Z: `thp-leg-panini` (pg_cron 330, 4x/day) reads the whole 8.7 GB panini_card_serials heap
-- every run (avg ~103 s, peak 188 s; 1.15M blocks read in 3 calls) because v_panini_serial_sale_field_supply
-- evaluates raw ->> 'brought_at_price' / 'brought_at_time' per row and no index can answer a jsonb expression.
--
-- PHASE 1 (this file): two narrow booleans, maintained by a BEFORE INSERT OR UPDATE trigger from NEW.raw, so EVERY
-- writer (the panini-ingest upsert, its sale-patch UPDATE, any future one) fills them with no code change. No backfill
-- and no table rewrite: ADD COLUMN without a default is catalog-only, and every capture re-upserts raw + captured_at,
-- so every row inside the view's 30-day captured_at window carries the flags within 30 days (sooner if FULL runs
-- recapture everything). The view and the leg are NOT changed here, so the two trust metrics are byte-identical.
--
-- PHASE 2 (separate migration, when SELECT count(*) ... WHERE captured_at > now()-30d AND raw_has_sale_price IS NULL
-- reads 0): covering index (captured_at) INCLUDE (raw_has_sale_price, raw_has_sale_time, last_sale_usd,
-- last_sale_preserved_at) built CONCURRENTLY; view reads the flags; leg writes 999 if any in-window flag is NULL
-- (fail closed, never a fabricated 0). Staged at docs/proposals/panini-serials-raw-sale-flags-phase2.sql.
--
-- Semantics are copied verbatim from the view: price = NULLIF(NULLIF(raw->>'brought_at_price',''),'0') IS NOT NULL;
-- time = NULLIF(raw->>'brought_at_time','') IS NOT NULL. raw NULL -> false/false (the view counts neither).
-- Recomputed on EVERY update (not UPDATE OF raw) so a sale-patch UPDATE also fills an old row. Unindexed in phase 1,
-- so HOT eligibility is unchanged.
--
-- anon-exec: revoked — panini_serial_raw_sale_flags() is a trigger function; nothing calls it directly.
--
-- REVERT: DROP TRIGGER trg_panini_serial_raw_sale_flags ON public.panini_card_serials;
--         DROP FUNCTION public.panini_serial_raw_sale_flags();
--         ALTER TABLE public.panini_card_serials DROP COLUMN raw_has_sale_price, DROP COLUMN raw_has_sale_time;

SET LOCAL lock_timeout = '5s';

ALTER TABLE public.panini_card_serials
  ADD COLUMN IF NOT EXISTS raw_has_sale_price boolean,
  ADD COLUMN IF NOT EXISTS raw_has_sale_time  boolean;

COMMENT ON COLUMN public.panini_card_serials.raw_has_sale_price IS
  'Trigger-maintained (trg_panini_serial_raw_sale_flags): NULLIF(NULLIF(raw->>''brought_at_price'',''''),''0'') IS NOT NULL. NULL = row not written since 2026-11-30 (unknown, not false).';
COMMENT ON COLUMN public.panini_card_serials.raw_has_sale_time IS
  'Trigger-maintained (trg_panini_serial_raw_sale_flags): NULLIF(raw->>''brought_at_time'','''') IS NOT NULL. NULL = row not written since 2026-11-30 (unknown, not false).';

CREATE OR REPLACE FUNCTION public.panini_serial_raw_sale_flags()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $fn$
BEGIN
  NEW.raw_has_sale_price := NULLIF(NULLIF(NEW.raw ->> 'brought_at_price', ''), '0') IS NOT NULL;
  NEW.raw_has_sale_time  := NULLIF(NEW.raw ->> 'brought_at_time', '') IS NOT NULL;
  RETURN NEW;
END;
$fn$;

REVOKE EXECUTE ON FUNCTION public.panini_serial_raw_sale_flags() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_panini_serial_raw_sale_flags ON public.panini_card_serials;
CREATE TRIGGER trg_panini_serial_raw_sale_flags
  BEFORE INSERT OR UPDATE ON public.panini_card_serials
  FOR EACH ROW EXECUTE FUNCTION public.panini_serial_raw_sale_flags();
