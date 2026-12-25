-- 20261225052340 added 'store_purchase' to chk_acquisition_method as NOT VALID, so the change did not scan the table on a busy evening.
-- This reads the 2.07M existing rows once. VALIDATE takes SHARE UPDATE EXCLUSIVE: reads and writes continue during the scan.
-- Revert: none needed (the rule is unchanged; it now also holds for the rows that were there before).
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '55s';
ALTER TABLE public.moment_acquisitions VALIDATE CONSTRAINT chk_acquisition_method;
