-- audit_20261221_drop_archived_audit_tables_and_record_wmc_lock_index_drop
-- 2026-12-20 ~7:55 PM PT (Claude, Trevor's yes in the "Find what's growing RPC's database" task).
--
-- 1. Drops the 269 audit/backup tables older than 30 days that no function, view, pg_cron job or
--    foreign key references, AFTER each was copied into archive.dropped_audit_tables
--    (20261221 archive-schema migration). Each table's archived row count is re-checked against
--    count(*) here; any mismatch raises and the whole drop rolls back. 217 MB of tables -> 88 MB
--    archive. Tables still referenced (42, ~812 MB) were left in place.
--    Restore one table:
--      CREATE TABLE <schema>.<t> (<columns from archive.dropped_audit_tables.columns>);
--      INSERT INTO <schema>.<t> SELECT * FROM archive.dropped_audit_tables a,
--        jsonb_populate_recordset(null::<schema>.<t>, a.rows) WHERE a.source_table = '<t>';
--
-- 2. RECORD of public.idx_wmc_lock_wallet_coll, DROPPED CONCURRENTLY 2026-12-21 03:52Z by a
--    one-statement pg_cron job (1059, unscheduled afterwards; 12 s, no INVALID index left).
--    Same key columns as idx_wmc_lock_wallet_coll_cover (which INCLUDEs moment_id, edition_key),
--    so every read it served is served by the cover. 204 MB. No function or job named it.
--    Revert (one statement, via a one-off pg_cron job):
--      CREATE INDEX CONCURRENTLY idx_wmc_lock_wallet_coll ON public.wallet_moments_cache
--        USING btree (wallet_address, collection_id, lock_checked_at NULLS FIRST);
--    idx_wmc_cohort_cover was deliberately NOT dropped: rpc-ccm-step1 (job 60, ~182 s against a
--    180 s timeout) reads it as an index-only scan.
set local lock_timeout = '3s';

drop index if exists public.idx_wmc_lock_wallet_coll;

do $$
declare r record; v_n bigint; v_dropped int := 0;
begin
  for r in select source_schema, source_table, sum(row_count) n
             from archive.dropped_audit_tables group by 1, 2
  loop
    if to_regclass(format('%I.%I', r.source_schema, r.source_table)) is null then
      continue;
    end if;
    execute format('select count(*) from %I.%I', r.source_schema, r.source_table) into v_n;
    if v_n <> r.n then
      raise exception 'archive count mismatch for %.%: table % rows, archive % rows',
        r.source_schema, r.source_table, v_n, r.n;
    end if;
    execute format('drop table %I.%I', r.source_schema, r.source_table);
    v_dropped := v_dropped + 1;
  end loop;
  raise notice 'dropped % archived audit tables', v_dropped;
end $$;