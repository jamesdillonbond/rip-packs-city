-- audit_20261224_drop_ufc_aptos_holdings
--
-- Drops ufc_aptos_holdings (321,189 rows, 135 MB). Nothing reads it since the UFC Aptos change feed (20261224165949)
-- moved its readers to ufc_aptos_census, and its writer left the workflow the same day. Checked before the drop: no
-- function, view, cron command or foreign key names it; every row's Moment is in ufc_aptos_census (0 missing).
-- Also retires the lane's cadence alarm, which would have fired on its silence. Approved by Trevor 2026-12-24 11:57 AM PT.
--
-- Revert: the table is 20261116034644's CREATE TABLE and indexes; its rows are the linked wallets' rows of
-- ufc_aptos_census (JOIN ufc_aptos_wallet_links). UPDATE pipeline_cadence_watchlist SET is_active = true.

SET LOCAL lock_timeout = '500ms';

DO $$
DECLARE
  v_try int := 0;
BEGIN
  IF EXISTS (SELECT 1 FROM pg_proc p WHERE p.prosrc ~ 'ufc_aptos_holdings\M')
     OR EXISTS (SELECT 1 FROM cron.job j WHERE j.command ~ 'ufc_aptos_holdings\M') THEN
    RAISE EXCEPTION 'ufc_aptos_holdings still has a reader in the database';
  END IF;

  -- The foreign key to editions makes this DROP wait for every reader of editions, and every new reader waits behind
  -- it. So: half-second tries with a pause between, never one long wait.
  LOOP
    v_try := v_try + 1;
    BEGIN
      DROP TABLE public.ufc_aptos_holdings;
      EXIT;
    EXCEPTION WHEN lock_not_available THEN
      IF v_try >= 25 THEN
        RAISE EXCEPTION 'editions was busy on all % tries; nothing dropped', v_try;
      END IF;
      PERFORM pg_sleep(1.3);
    END;
  END LOOP;

  UPDATE public.pipeline_cadence_watchlist
     SET is_active = false,
         notes = concat_ws(' ', notes, 'RETIRED 2026-12-24: the lane was replaced by ufc-aptos-feed.')
   WHERE pipeline = 'ufc-aptos-holdings';
END $$;
