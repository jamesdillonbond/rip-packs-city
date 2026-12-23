-- Drop the 2026-11-15 Candy edition-split probe scratch table (Trevor approved 2026-12-23 7:26 AM PT).
--   public.zz_scratch_candy_split_probe -- 180 rows of pg_net request ids from a one-off probe
--   (req_id, edition_key, moment_id, serial, circ, which, created_at; all rows created 2026-11-15 8:22 PM PT).
-- Checked before the drop: no function, view, pg_cron command or repo file references it; pg_depend shows
-- no dependents; 80 kB. Left in place by the 11-15 session as undocumented (docs/sessions/2026-11.md).
-- Revert: none needed for the product; the rows were probe output. Recreating the empty table:
--   create table public.zz_scratch_candy_split_probe (req_id bigint, edition_key text, moment_id text,
--     serial integer, circ integer, which text, created_at timestamptz); alter table ... enable row level security;
drop table if exists public.zz_scratch_candy_split_probe;
