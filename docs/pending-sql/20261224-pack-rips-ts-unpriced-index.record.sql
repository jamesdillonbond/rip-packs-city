-- audit_20261224: RECORD-ONLY. idx_pack_rips_ts_unpriced_sealed is built with CREATE INDEX CONCURRENTLY from a
-- one-statement pg_cron job (docs/reference/database.md, "CREATE INDEX CONCURRENTLY IS REACHABLE"); in production
-- this file creates nothing and asserts the index is valid. On a fresh database it builds the index in place.
--
-- Why: run_price_recent_topshot_rips() (pg_cron 599, every 10 minutes) looks three times a run for Top Shot rips
-- sealed in the last 14 days with no pull value. The only fitting index, idx_pack_rips_collection_time_pv, makes
-- two of those statements fetch every rip of the 14 days from the table before dropping the priced ones: measured
-- 12:35 PM PT 12-24 on the first statement, 114 rows returned, 29,526 fetched and discarded, 27,555 blocks
-- (14,562 from disk), 14.5 s. pg_stat_statements for the whole job: 13,193 calls, 15.2 s mean, 60,152 blocks a
-- call; 13 statement-timeout kills in the 72 hours to 12:10 PM PT 12-24.
--
-- The function is not changed: with the collection id in a plpgsql variable the planner still uses the partial
-- index (checked on a scratch Postgres 16 with the same shape, seven calls in one session).
--
-- Revert: DROP INDEX CONCURRENTLY public.idx_pack_rips_ts_unpriced_sealed;

CREATE INDEX IF NOT EXISTS idx_pack_rips_ts_unpriced_sealed
  ON public.pack_rips USING btree (sealed_at DESC)
  WHERE collection_id = '95f28a17-224a-4025-96ad-adf8a4c63bfd'::uuid AND pull_value_usd IS NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_index i
     WHERE i.indexrelid = 'public.idx_pack_rips_ts_unpriced_sealed'::regclass
       AND i.indisvalid AND i.indisready
  ) THEN
    RAISE EXCEPTION 'idx_pack_rips_ts_unpriced_sealed is not valid';
  END IF;
END $$;
