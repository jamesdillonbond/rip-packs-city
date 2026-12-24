-- audit_20261224_ufc_aptos_feed_narrow_windows
--
-- The UFC Aptos change feed reads at most 2,000,000 chain versions per request (was 12,000,000). The keyless indexer
-- limit is 40,000 compute units per 5 minutes and is charged by scan, not by rows returned. Measured 2026-12-24 with
-- the feed's own query from one address: 2 requests of 12M versions before the limit, against 36 requests of 2M
-- (66M versions) before it. At the head a tick covers ~100k versions, so this only changes catching up.
--
-- One constant in ufc_aptos_feed_tick changes; the body is otherwise the one 20261224165949 created (asserted below).
-- anon-exec: unchanged (ufc_aptos_feed_tick) -- CREATE OR REPLACE of an existing fn; ACL preserved, anon=false.
-- Revert: the same block with the two numbers exchanged.

-- lock_timeout was added to this file after it was applied (the guard asks for it; the table has one row and one writer).
SET LOCAL lock_timeout = '3s';

DO $$
DECLARE
  v_def text;
BEGIN
  SELECT pg_get_functiondef(p.oid) INTO v_def
    FROM pg_proc p WHERE p.proname = 'ufc_aptos_feed_tick' AND p.pronamespace = 'public'::regnamespace
     AND md5(p.prosrc) = 'b60aa3e43427d372a24d358a14086f5c';
  IF v_def IS NULL OR v_def NOT LIKE '%c_max_win  constant bigint := 12000000;%' THEN
    RAISE EXCEPTION 'ufc_aptos_feed_tick is not the body 20261224165949 created';
  END IF;
  EXECUTE replace(v_def, 'c_max_win  constant bigint := 12000000;', 'c_max_win  constant bigint := 2000000;');
END $$;

ALTER TABLE public.ufc_aptos_feed_state ALTER COLUMN window_size SET DEFAULT 2000000;
UPDATE public.ufc_aptos_feed_state SET window_size = 2000000 WHERE id = 1 AND window_size > 2000000;
