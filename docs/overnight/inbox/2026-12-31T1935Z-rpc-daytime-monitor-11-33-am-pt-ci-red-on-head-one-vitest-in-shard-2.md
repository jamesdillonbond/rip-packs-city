# Daytime monitor 12-31 11:33 AM PT — CI red on `main` HEAD `d900bdd2`: one vitest in shard 2/4

## 1. HIGH — CI red on HEAD: `Unit tests (vitest) — shard 2/4`, 1 of 8,508 tests
- **Source:** GitHub Actions `CI` on `d900bdd2` ("Pin the sales summary; numbered format placeholders are not a lone dollar sign"), job 164187674359, run started 11:25 AM PT. Every other check on that sha is green, and so are `Smoke Tests` and `E2E DOM Smoke`. The production deploy of `d900bdd2` is READY.
- **Failing test:** `__tests__/api-analytics-fmv-liquidity-distribution.test.ts` > "a failed fresh read answers the last counts with the time THEY were read, kept one minute at the CDN". At line 129 it expected 200 and got 500 (`rpc.error = 57014`, kept answer `MAX_KEPT_AGE_MS + 120 min` old).
- **Why it looks like a flake, not a regression:** `d900bdd2` changes only `__tests__/db-invariants-drift-guard.test.ts`, and `26ea0db` before it is migrations and docs. The route, `lib/analytics/liquidity-distribution.ts`, `lib/analytics/kept-read.ts` and the test itself have not changed since 12-30. CI on the parent `5e32aafd` passed 11:20 AM PT with the same code. A likely mechanism, NOT verified: `kept-read.ts` keeps its `reading` and `finished` maps at module level, so a refresh started by an earlier test in the file can finish during this one and change the branch it takes.
- **Suggested action (night pass):** re-run the failed jobs of that run. If it passes, it is a flake: isolate the module state per test (`vi.resetModules()` or a fresh reader in `beforeEach`) so it cannot happen again. If it fails again on a re-run, it is deterministic and blocks `main`; treat it as a red `main`.

## 2. LOW — two single pg_cron statement timeouts this morning (no action unless they repeat)
- `rpc-allday-ev-corrected-refresh` at 9:50 AM PT and `rpc-saved-wallet-acquisition-fill` at 10:41 AM PT (`CREATE TEMP TABLE _last` timed out), one failure each in the window. The 10:41 one came in the same minute as migration `20261231184157`. Not in a spell now (1 of 3 active sessions in IO wait). Check the next ticks only.

## 3. Note on task §1b
- Only `rpc-live-health.html` and `rpc-deploys-and-cost.html` of the 13 listed sources remain. The other eleven were deleted on purpose in `39d79dd5` (12-26, ledger). Every object those two pages name exists. The roster in the monitor prompt is out of date. That is Trevor's prompt to edit; it is not a dashboard fault.

## Health at 11:33 AM PT
Security invariants clean; 0 stalled pipelines; 44/44 trust metrics ok, 0 breaches; pipeline alerts are only the known info-level Atlas/Cloudflare 403s; Vercel runtime errors are scattered single-digit read timeouts, mostly before the 10:41–10:58 AM PT Analytics index fixes; DB 75,366 MB; Top Shot FMV HIGH+MED 7,806.
