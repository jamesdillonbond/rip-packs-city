# Sealed board read past its 10 s bound: the function needs a tenth of the pages (handoff 12-23 queue item 36)

Found, built and measured 2026-12-25, 5:17 to 5:34 AM PT (Claude Code cloud, evening-audit thread). **Nothing applied.** It is a database change, and auto mode refused this thread's migration applies on 12-24, so it waits for Trevor's go-ahead in an attended session.

## What is wrong

`/sealed` and the set pages read one function, `get_sealed_board_view`, under a 10-second bound (`lib/sealed/public-board.ts`, label `sealed_board`). The overnight pass counted 31 reads past that bound from 25 users in 24 hours, the largest user-facing error group on the estate, and 9 the night before.

Warm, the function answers in 0.2 s. What it costs is pages: **36,291 for the Pokémon board as the page calls it**. After a quiet hour or a busy job, many of those are no longer in memory, and the same call takes 10 to 27 s.

Three steps account for nearly all of it:

1. **The latest price per product** visits each product's own page of the price index: 3,006 visits for Pokémon, 3,860 for Magic.
2. **The game's newest read date** walks the game's last 14 days of prices (3,287 pages) to return one date.
3. **The 7-day and 30-day changes** are read for every priced product of the game (about 1,900 products, two index probes each), and then all but the top 100 or 200 rows are dropped.

## The fix

One `CREATE OR REPLACE` of the same function, same signature, same answers:

1. The last 14 days of prices are read **by date, once**, and joined to the products asked for. A night's reads sit together in the table, so every game, set page and search reads the same ~1,500 pages, and each call keeps them warm for the next.
2. The newest date is asked in two steps: the newest date any game was read (one index probe), kept when this game has a priced read on that date. No date is later, so it is the game's own newest. A game with no priced read on that date takes the old walk, unchanged.
3. Only the view that filters and sorts on a change ("Moved this week", "30 days") reads that change for every row. Every other view reads both changes for the rows it returns.

## Measured on production, through the function itself (warm, blocks touched)

| call | live | this body |
|---|---|---|
| Pokémon board as the page calls it (`spread`, 7 public types, 200 rows) | 36,291 | 4,647 |
| Magic board, same call | 36,586 | 4,386 |
| Pokémon board, no type filter, 100 rows | 43,378 | 4,487 |
| one Pokémon set page (group 23821) | 23,008 | 3,625 |
| Magic "Moved this week", no type filter | 58,907 | 13,185 |

Warm time for the Pokémon page call: 204 ms to 88 ms. **Not measured: the cold time.** A cold cache cannot be produced on demand; the page count is the number that decides it. The proof is the error group after the apply (see "After the apply").

The new body was run on production as a session-only temporary function (`pg_temp`), which leaves nothing behind.

## Same answers

- **Production:** the live function against this body over 102 calls (6 games × 5 views with the page's own arguments; 6 games × 6 views unfiltered, an unknown view included; type filters; searches with padding; limits 0, 1 and 500; two set pages; an unknown game). 7,855 rows, 0 differing, row order and `total_count` included.
- **Local Postgres, six synthetic games built to reach every branch** (a game whose newest read is 3 days behind the others, a game read on the newest date with no price that day, a game with nothing in 14 days, a game of one product, unpriced days, a second sub-type): 11,025 calls, 32,947 rows, 0 differing.
- **The comparison can fail:** seven defects planted in the new body (no fallback walk; the newest date taken without checking the game was priced on it; a narrower 7-day window for late-read rows; the early 7-day read keyed to the wrong view; the late 30-day read dropped; rows returned in price order; the count taken after the limit) were each reported, between 80 and 7,727 differing rows.
- **The file was rehearsed locally:** with the live body installed, the file applies; applied a second time, its guard refuses.

One thing no comparison settles: where a product has two priced rows on one date and neither is `Normal`, the live body and this one each pick one of the two, and nothing fixes which. Production has no such day (all 97,325 rows of the last 60 days are `Normal`).

## Steps

1. Read the live body's md5 and confirm it is still `ad47717cd0361b53b3ef38ec40ca77a2` (the file's guard also checks):
   `select md5(prosrc) from pg_proc where oid = 'public.get_sealed_board_view(text, text, text[], integer, text, bigint)'::regprocedure`
2. `apply_migration`, name `audit_20261225_sealed_board_reads_by_date`, with `docs/pending-sql/20261225-sealed-board-reads-by-date.sql`.
3. Read back: `has_function_privilege('anon', …, 'EXECUTE')` false, `authenticated` false, `service_role` true.
4. Copy the file to `supabase/migrations/<recorded version>_audit_20261225_sealed_board_reads_by_date.sql`, remove both files from `docs/pending-sql/`, add the ledger entry, push.

The function has no pin in `supabase/tests/` and no drift-guard entry, so nothing else moves. No route or page changes: the signature and the answers are the same.

## After the apply

- `/sealed`, `/sealed?game=magic&view=change7` and one set page render rows (read the DOM, not the status).
- Vercel logs for `[sealed] board read` and the `sealed_board` bound over the next 24 hours, against 31 the day before. If the count does not fall, this was not the cause and the revert is one statement.

## Revert

Re-apply the `CREATE OR REPLACE` in `supabase/migrations/20261223051915_audit_20261222_sealed_board_single_join.sql`.
