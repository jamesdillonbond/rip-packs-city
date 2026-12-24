# Sold-pack opener names: read the work list (queue item 30) and move the All Day naming job off minute 27 (queue item 20)

Built and tested 2026-12-24, 11:10 to 11:25 AM PT (Claude Code cloud, evening-audit thread). **Not applied.** The session's auto-mode check refused the `apply_migration` call at 11:25 AM PT, so nothing reached the database. It needs Trevor's go-ahead in an attended session.

## What it changes

- `sold_pack_work` gains `names_next_at` and an index on it.
- `run_sold_pack_opener_names()` walks at most 6,000 **due** packs a run and re-schedules each one, instead of re-deriving every pack a saved wallet sold (about 44k packs, 49 s warm, killed at the 120 s limit on 3 of 25 runs in the 72 hours to 7:50 AM PT 12-24). Its two sibling lanes were moved to this list on 11-27; this one never was.
- `rpc-allday-pull-sales-naming` (once a day) moves from `27 20 * * *` to `40 20 * * *`. Minute 27 of that hour starts 35 jobs, minute 40 starts 20.

The migration's header has the measurements, the re-schedule table and the revert.

## Files

- `20261224-sold-pack-opener-names-work-list.sql`: the migration text. It asserts the live function is still the 11-27 body (md5 `2d4211a25e9f42b99d58d891be2996c2`) and that the job is still on minute 27, and raises if either moved.
- `20261224-sold-pack-opener-names-work-list.pin.sql`: the SQL test. Passes on a fresh Postgres 16; five planted defects each fail it (a handler blind to a timeout kill, a left-out candidate pushed out unasked, every pack treated as due, no batch cap, a wrong re-schedule interval).

## To apply

1. `apply_migration` with the `.sql` text, name `audit_20261224_sold_pack_opener_names_reads_the_work_list_and_allday_naming_off_minute_27`.
2. Read back: `names_next_at` exists; `has_function_privilege('anon', 'public.run_sold_pack_opener_names()', 'EXECUTE')` is false; the job's schedule is `40 20 * * *`; `check_secdef_anon_execute_violations()` is `[]`; `jsonb_array_length(check_when_others_timeout_blind())` did not rise.
3. Move the `.sql` to `supabase/migrations/<recorded version>_<name>.sql` and the `.pin.sql` to `supabase/tests/run_sold_pack_opener_names.sql` (replace `__MIGRATION__` with the migration's path), and add a `PINS` entry for `run_sold_pack_opener_names` in `__tests__/db-invariants-drift-guard.test.ts`.
4. Watch the next runs of pipeline `sold-pack-opener-names` (every three hours at :17): `extra.packs_examined` should read 6,000 for about eight runs (only on runs where `lane_in_flight` is false) and then fall to what came due; `duration_ms` should stay well under 30 s.
