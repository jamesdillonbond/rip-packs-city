# Ballerz stats and traits: ready to push, waiting for Trevor's go

Code only. Its migration (`20261224155321`) has been live since 7:53 AM PT 12-24, and nothing on the live site calls it yet. What it adds: the 12-24 section of `docs/strategy/collections/ballerz.md`.

**Why it waits:** pacing rule 1 (30 minutes after another session's deploy). Other sessions deployed at 11:32 AM, 12:22, 12:48, 12:59, 1:01, 1:02, 1:04, 1:05, 1:26 and 1:27 PM PT, so its 11:50, 12:30 and 1:36 slots all passed.

**Tested:** `npm run preflight` green end to end at 12:47 PM PT. Replayed on `b5271c828` at 1:30 PM: tsc clean, 997 affected tests and the 6 CI guards pass.

**To ship:**
1. `git am docs/pending-sql/20261224-ballerz-stats-and-traits.patch`. A conflict in `__tests__/sitemap-data.test.ts` is only the segment 0 count: add 2 to whatever `main` says.
2. `npx tsc --noEmit`, `npm run ci:guards`, and the `component-Item*`, `component-Baller*`, `lib-flow-items*`, `sitemap*` tests.
3. Delete both `20261224-ballerz-stats-and-traits.*` files in a docs commit BEFORE the code commit, then push.
4. Run the "Flow items backfill" workflow with `task=evm`. Expect `ballerz-evm-read` ok, 17 Ballerz and 135 Sneakerz on Flow EVM, and cursor `ballerz-evm-logs` past 88,960,000.

**Until it ships** `ballerz-evm-read` stays red every morning at 3:37 AM PT (evm.flowscan.io answers 403). No transfer happened between 12-20 and the morning of 12-24.
