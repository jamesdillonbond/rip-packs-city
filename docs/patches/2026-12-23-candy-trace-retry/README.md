# Parked patch: one more try for a transaction no node served (Candy wallet trace)

Written and tested 2026-12-23 ~12:40 PM PT (Cowork cloud, Trevor: "Yes do it all"). **Not on `main`.** It changes `scripts/`, so pushing it builds a production deploy, and the session that wrote it was stopped from pushing code by pacing rule 5 after the 12:10–12:35 PM PT IO spell (ledger 12:50 PM PT 12-23). That session cannot schedule its own return, so the change is parked here.

## What it does

`scripts/candy-wallet-origin-trace.mjs`: a sampled transaction that no public node served is tried once more after a pause. A second miss still counts as a fetch error and is never dropped from the sample. New output field `fetch_retried`. The default sample (24) and the command line are unchanged.

## Why

`scripts/candy-wallet-auto-review.mjs` leaves a wallet for a person when any sampled transaction cannot be read. On the two control runs of 12-23 (19 wallets, 48 transactions each) 3 wallets came back with exactly one unreadable transaction of 48. Without this patch such a wallet is retried by the next scheduled run (12 hours later), so nothing is wrong today; with it, most of them clear on the first run.

## Apply (any session that is about to push code anyway)

```
git apply --check docs/patches/2026-12-23-candy-trace-retry/repo.patch
git apply docs/patches/2026-12-23-candy-trace-retry/repo.patch
npx vitest run __tests__/scripts-candy-wallet-origin-trace.test.ts __tests__/scripts-candy-wallet-auto-review.test.ts
npm run preflight
```

Expected: 4 + 33 tests pass. Planted defects that fail the new file: removing the retry; replacing a second miss with another row; retrying every row; changing the default sample. Ledger entry first, then the code commit. Then delete this folder in the same push.

If the patch no longer applies, the trace script changed: re-derive the change from the "What it does" paragraph rather than forcing it.

## Revert

Not applied anywhere, so there is nothing to revert. To drop the idea, delete this folder.
