-- audit_20261224_r118_check_classifies_the_ufc_aptos_feed
--
-- check_when_others_timeout_blind() read 1 after the UFC Aptos change feed shipped (20261224165949): ufc_aptos_feed_tick,
-- 2 handlers. Both are meant to let a statement_timeout kill end the tick (reasons in the list below), which the
-- migration file said in a comment this check does not read. The function joins the exclusion list; nothing else changes.
-- anon-exec: unchanged (check_when_others_timeout_blind) -- CREATE OR REPLACE of an existing fn; ACL preserved, anon=false.
-- Revert: re-run 20261215060209.

SET LOCAL lock_timeout = '3s';

DO $mig$
DECLARE
  v_def text;
  c_old constant text := $q$      'match_saved_wallet_reconstructed_rips', 'refresh_heavy_wallet_pack_history_cache'
    );$q$;
  c_new constant text := $q$      'match_saved_wallet_reconstructed_rips', 'refresh_heavy_wallet_pack_history_cache',
      -- 2026-12-24: ufc_aptos_feed_tick (20261224165949) — one WHEN OTHERS sits in the per-transaction LOOP (limit 10)
      -- and marks that row for retry; the other records a bad indexer answer and leaves the cursor where it was, with
      -- the loop, the price read and two dispatches still to run. Catching a 57014 in either would run the rest with
      -- the timer disarmed. A kill rolls the tick back: same window, same rows, asked again by the next tick, and
      -- pipeline_cadence_watchlist (ufc-aptos-feed, 180 min) reports a feed that stops logging.
      'ufc_aptos_feed_tick'
    );$q$;
BEGIN
  SELECT pg_get_functiondef(p.oid) INTO v_def FROM pg_proc p
   WHERE p.proname = 'check_when_others_timeout_blind' AND p.pronamespace = 'public'::regnamespace;
  IF v_def IS NULL OR (length(v_def) - length(replace(v_def, c_old, ''))) <> length(c_old) THEN
    RAISE EXCEPTION 'check_when_others_timeout_blind: the exclusion list does not end where 20261215060209 left it';
  END IF;
  EXECUTE replace(v_def, c_old, c_new);
END $mig$;
