# The BALLERZ trait board reads 9,800 scattered rows from disk on every call: store the board (handoff 12-23 queue item 34)

Found by the daytime monitor at 5:33 PM PT 12-24 (`docs/overnight/inbox/2026-12-25T0136Z-rpc-daytime-monitor-5-33-pm-pt-new-ballerz-trait-board-read-over-its-8s-bound.md`). Measured and built 5:54 to 6:05 PM PT 12-24 (Claude Code cloud, evening-audit thread). **Nothing applied.** It is a database change, so it waits for Trevor's go-ahead in an attended session.

## What is wrong

`get_ballerz_trait_board()` shipped at 7:53 AM PT 12-24 (migration `20261224155321`). The app reads it through `boundedRead` with an 8 s limit and keeps the answer for an hour (`lib/flow-items/ballerz-traits-read.ts`). Nine files use it: the catalog, the Baller page, the trait and team pages, the holdings route, the concierge and **site search** (any all-collections search of three letters or more asks it for team names).

Measured on production at about 6:00 PM PT:

- `EXPLAIN (ANALYZE, BUFFERS)` of the body: 10,950 blocks, 3,589 of them from disk, 2.7 s, of which 1.9 s is disk reads. The holder step is the cost: it fetches each of the 9,793 Baller rows from `flow_items` (305 MB, 475,000 rows of every kind and collection) to read who holds it, 9,913 blocks. The trait and rating steps are about 1,000 blocks and half a second.
- `pg_stat_statements` for the PostgREST call: 20 calls, mean 5,473 ms, max 15,965 ms, 4,004 ms a call spent on disk reads. So the function is slow whenever those rows are not in memory, and nothing else reads them often enough to keep them there.
- Vercel, 12 hours: five reads past 8 s, all five behind a request (`revalidating cache`), so those visitors got the previous board. **A first read that fails is not logged by the pages**, so whether any visitor saw a failed panel is not known.
- The app keeps one copy **per bundle**, not one: the copy's name contains the compiled text of the reading function, and the five log lines show three different texts (the holdings route, the search route, the page bundle). Each copy refreshes by itself every hour and each can be empty by itself. That is where two calls an hour come from.
- Live at 6:03 PM PT: `/ballerz/market` and a Baller page render with their trait links, a `seattle scream` search answers in 1.0 s with the team, a `lebron james` search in 0.4 s. Nothing is failing on screen now.

An index does not fix it reliably: `flow_items` has taken 1.8 million updates, and fewer than half its pages are marked all-visible (18,743 of 39,087), so an index-only read would still visit the table for an unknown share of rows.

## The fix

The board changes twice a day (the holder census at about 3:17 AM PT, the Flow EVM read at about 2:28 PM PT); a Baller's traits never change. So compute it on a schedule and store it. `20261224-ballerz-trait-board-stored.sql`:

1. `compute_ballerz_trait_board()`: the body the function has today, word for word (the file was generated from migration `20261224155321`).
2. `ballerz_trait_board_kept`: one row, the board and when it was computed. Row security on, no access for `anon` or `authenticated`.
3. `refresh_ballerz_trait_board()`: computes and stores. A computed board that is empty, an error and a statement-timeout kill each leave the stored board as it was and record a failed run (pipeline `ballerz-trait-board-refresh`, `ok` false, `rows_written` 0, the reason in `error`).
4. `get_ballerz_trait_board()`: same name and same answer, so **no app change**. It returns the stored board. With nothing stored, or a board more than 26 hours old, it computes live as it does today, so a dead schedule cannot leave an old board on the page for good.
5. pg_cron `rpc-ballerz-trait-board-refresh`, `26 */3 * * *` (eight computations a day; the app asked 20 times in the function's first ten hours). The board is at most 3 hours behind the census, plus the hour the app keeps its copy.
6. A `pipeline_cadence_watchlist` row, and one refresh at the end of the migration so the reader is fast from the first call.

## Tested (scratch Postgres 16, not production)

- `20261224-ballerz-trait-board-stored.pin.sql` passes. **Ten planted defects each fail it:** the reader ignoring the board's age, the reader always computing, the reader computing before it reads the row, a refresh storing an empty board, a handler blind to a timeout kill, `ok` hardcoded true, `rows_written` hardcoded 1, a marketplace address counted as a holder, another collection's rows counted, another kind's rows counted.
- The whole migration applied to a database that already had today's function: the answer after equals the answer before, one stored row, one recorded run (`ok`, 1 written), one cron job with a one-statement command, `anon` and `authenticated` cannot execute any of the three functions or read the table, `service_role` can. Applied a second time: still one row, one job, one watchlist row. The reader costs 11 blocks there.
- With the files placed where they will live and the three functions registered, the 140 migration, pin and cron guard files pass (1,936 tests), and editing the test's copy of the reader fails the pin guard.
- **Not tested:** the cost on production. The reader's one-row read is not in doubt; the refresh will cost what the function costs today (3 to 16 s), eight times a day, with no visitor waiting on it.

## To apply (attended; `rpc-migration` skill)

1. Re-read the live function first: `select prosrc from pg_proc where proname = 'get_ballerz_trait_board'` must still be the body in migration `20261224155321`. If another session changed it since 12-24 6:00 PM PT, rebuild the file from the new body before applying.
2. Apply `20261224-ballerz-trait-board-stored.sql` as migration `audit_20261224_ballerz_trait_board_stored`. It holds no lock on a busy table; the last statement runs the computation once (3 to 16 s).
3. Move the `.sql` to `supabase/migrations/<recorded version>_audit_20261224_ballerz_trait_board_stored.sql` and the `.pin.sql` to `supabase/tests/get_ballerz_trait_board.sql` (replace `__MIGRATION__` with the migration's path). Register `compute_ballerz_trait_board`, `refresh_ballerz_trait_board` and `get_ballerz_trait_board` in `PINS` in `__tests__/db-invariants-drift-guard.test.ts`, all three naming that test and that migration. Delete the three `docs/pending-sql/20261224-ballerz-trait-board-stored.*` files. Ledger entry, then the commit.
4. Check: `select computed_at, board ->> 'total' from ballerz_trait_board_kept` has one row; `select ok, rows_written, error from pipeline_runs where pipeline = 'ballerz-trait-board-refresh'` has one `ok` row; `EXPLAIN (ANALYZE, BUFFERS) select public.get_ballerz_trait_board()` is a handful of blocks; `has_function_privilege('anon', …)` is false for all three.
5. After the next two refreshes (`:26` past 0, 3, 6 … UTC): both recorded `ok`; Vercel shows no new `flow-items/ballerz-trait-board` line; `pg_stat_statements` for the PostgREST call falls from 5.5 s to milliseconds.

**Do not edit `readBoardUncached` in `lib/flow-items/ballerz-traits-read.ts` before this lands.** Its compiled text is the name of the kept copies; an edit empties all of them at the next deploy, and every search would then wait on a 5 s read until one succeeds.

## Revert

`select cron.unschedule('rpc-ballerz-trait-board-refresh');` then `CREATE OR REPLACE` `get_ballerz_trait_board()` from migration `20261224155321` (lines 29 to 78), then drop `refresh_ballerz_trait_board()`, `compute_ballerz_trait_board()` and the table, and delete the watchlist row. The exact statements are in the migration's header.
