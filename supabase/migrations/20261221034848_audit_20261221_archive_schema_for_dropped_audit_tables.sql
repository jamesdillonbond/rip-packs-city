-- audit_20261221_archive_schema_for_dropped_audit_tables
-- 2026-12-20 ~8:00 PM PT (Claude, Trevor's yes in the "Find what's growing RPC's database" task).
-- WHAT: a non-API schema holding compressed copies of audit/backup tables before they are dropped.
-- One row per source table per 20,000-row part: the rows as a jsonb array plus the column list
-- (name + format_type) so any table can be rebuilt with jsonb_populate_recordset.
-- Not exposed to PostgREST; no grants to anon/authenticated; RLS on.
-- Revert: DROP SCHEMA archive CASCADE;  (only before the tables it holds have been dropped)
set local lock_timeout = '3s';

create schema if not exists archive;
revoke all on schema archive from public, anon, authenticated;

create table if not exists archive.dropped_audit_tables (
  source_schema text not null,
  source_table  text not null,
  part          int  not null,
  row_count     int  not null,
  source_bytes  bigint,
  columns       jsonb not null,
  rows          jsonb,
  archived_at   timestamptz not null default now(),
  primary key (source_schema, source_table, part)
);
alter table archive.dropped_audit_tables enable row level security;
revoke all on archive.dropped_audit_tables from public, anon, authenticated;
comment on table archive.dropped_audit_tables is
  'Compressed copies of audit/backup tables dropped 2026-12-21. Restore: CREATE TABLE from columns, then INSERT ... SELECT * FROM jsonb_populate_recordset(null::<t>, rows).';