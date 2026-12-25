# Analytics pack summary: a stored copy, so a page view never starts the walk (queue item 35)

Built and tested 2026-12-24, 9:05 to 9:15 PM PT (Claude Code cloud, evening-audit thread). **Not applied.** This session's auto-mode check refused an `apply_migration` call at 11:25 AM PT, so this one was not attempted; it waits for Trevor's go-ahead in an attended session.

## Why

`analytics_packs_summary(NULL)` reads 54,000 blocks a call (pg_stat_statements since 08-11: 14,111 calls, mean 4.1 s, max 30.0 s). The route keeps one answer and lets one read run at a time, but both of those are per server instance. After a deploy the five collection Analytics pages are answered by different instances seconds apart, each finds the kept answer past its ten minutes, and each starts its own walk. In Vercel's runtime logs from 12:02 PM to 9:02 PM PT on 12-24: ten bursts of two to five overlapping walks, 22 of them killed at the 30 s statement timeout. No visitor was shown an error (the kept answer was served each time). The cost is database work at the moment after a deploy, which is when cold reads elsewhere time out.

**Who asks (added 9:15 PM PT, after the first version of this file was pushed at 9:13 PM): our own check, not collectors.** `E2E DOM Smoke` runs after every successful production deploy and opens `/nba-top-shot/analytics`, `/nfl-all-day/analytics`, `/laliga-golazos/analytics`, `/disney-pinnacle/analytics` and `/ufc-strike/analytics` in that order (`e2e/smoke.spec.ts`). The six most recent bursts (6:45, 7:01, 7:25, 8:00, 8:41 and 9:05 PM PT) each sit inside one of its runs, in that page order. So the "users" Vercel counts on this error group are test runners, and the walks are ones the check starts on each deploy. A collector who opens an Analytics page more than ten minutes after the last one starts the same walk, one at a time; with today's traffic that is the rarer case.

**What the stored copy does and does not save.** It runs 96 walks a day. The route ran about 104 a day on average (14,111 calls over 135 days), so the total is about the same. What changes: no two walks run together, none is started by a page view or by the check, and none lands in the minute after a deploy. A 30-minute schedule (`10,40 * * * *`, with the reader's limit raised to 60 minutes) would halve the work at the price of numbers up to about 32 minutes behind; that is a one-line change to the migration if preferred.

## What it changes

Database, new objects only (`analytics_packs_summary` and its pin are not touched):

- `analytics_packs_summary_store`: one row, the walk's answer and when it was read. RLS on, no grants to the browser roles.
- `refresh_analytics_packs_summary_store()`: runs the walk once and stores the answer. A failed, killed or empty walk leaves the stored row as it was and reports `ok = false` with the error.
- `analytics_packs_summary_stored()`: what the route reads. The stored row when it is at most 30 minutes old (one block), otherwise the walk as today. The answer says which (`source`: `stored` or `walk`).
- pg_cron `rpc-analytics-packs-summary-store` at minutes 10, 25, 40, 55 (22 job starts a minute on average, the quietest four a quarter hour apart of 403 active jobs). 96 walks a day, never two at once.
- A `pipeline_cadence_watchlist` row, so a refresher that stops is reported. Without it the reader's fall back to the walk would hide the stop.

Route (`.route.patch`): `lib/analytics/packs-summary.ts` calls `analytics_packs_summary_stored()` instead of the walk, keeps the answer two minutes instead of ten, and logs `source=`. `as_of` is still when the walk ran, so the existing age checks measure the data's own age.

What a visitor sees: the same numbers, at most about 17 minutes behind the pack-EV writers instead of at most about 10. "Updated N min ago" is still worked out when the answer is served.

## Files

- `20261224-analytics-packs-summary-store.sql`: the migration text. Header has the measurements and the revert.
- `20261224-analytics-packs-summary-store.pin.sql`: the SQL test. Passes on a fresh Postgres 16. Twelve planted defects each fail it (a stored row served at any age; a handler blind to a timeout kill; an empty answer stored; an answer with no collections object stored; a reader that always walks; a reader that does not say its source; either revoke left out; the table readable by `anon`; a failed walk that clears the stored row; a failed walk reported as ok; a refresh that never replaces the first row).
- `20261224-analytics-packs-summary-store.route.patch`: the route change and its test (17 tests pass with it applied; `git apply --check` is clean on `8d47cd952`). One planted defect (the route calling the walk again) fails the test.

The equivalence of the stored answer with the walk needs no separate proof: the stored payload is the walk's own return value, unchanged.

## To apply

1. `apply_migration` with the `.sql` text, name `audit_20261224_analytics_packs_summary_store`. It creates only new objects and takes no lock on an existing table.
2. Read back: `has_function_privilege('anon', 'public.analytics_packs_summary_stored()', 'EXECUTE')` is false, and the same for `refresh_analytics_packs_summary_store()`; `check_secdef_anon_execute_violations()` is `[]`; the job exists on `10,25,40,55 * * * *`.
3. Wait for the first tick, then: `select computed_at, compute_ms from analytics_packs_summary_store` has one row; `pipeline_runs where pipeline = 'analytics-packs-summary-store'` has an `ok = true` row; `select analytics_packs_summary_stored()->>'source'` is `stored`.
4. Move the `.sql` to `supabase/migrations/<recorded version>_audit_20261224_analytics_packs_summary_store.sql` and the `.pin.sql` to `supabase/tests/analytics_packs_summary_store.sql` (replace `__MIGRATION__` with the migration's path). Add `PINS` entries in `__tests__/db-invariants-drift-guard.test.ts` for the two functions if the guard asks for them.
5. Only after step 3: `git apply docs/pending-sql/20261224-analytics-packs-summary-store.route.patch`, run `npx vitest run __tests__/api-analytics-packs-summary.test.ts`, and push it in a code slot. The route calls a function that does not exist before step 1, so the patch must not ship first.
6. After the push: the runtime log line `[analytics/packs/summary] shared read ok … source=stored` should show an elapsed time in tens of milliseconds, and the `analytics_packs_summary failed (57014)` error group should stop growing. `source=walk` in that line means the refresher has missed two ticks.

## Not covered

- The liquidity panel (`analytics_liquidity_distribution`) is read in the same runs of the check: Top Shot and All Day took 4 to 28 s inside a burst and 0.1 to 0.4 s alone (2:31 PM), with 3 timeouts in the same 3 hours, one of them answered as an error to the check at 8:41 PM. Not built, on the numbers: it is read per collection (mean 29,274 blocks a call), about 112 calls a day now, and a stored copy on the same schedule would run about 580 (six collections, 96 times a day). Its slow reads are mostly waiting on the five pack walks, so re-measure it after this item is applied before building anything.
- If the refresher stops, the route behaves exactly as it does today (every instance walks). The watchlist row reports it; nothing repairs it.

## Revert

In the migration's header. Revert the route commit first if it has shipped.
