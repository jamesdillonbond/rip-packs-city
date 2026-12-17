# Daytime monitor — 12-13 5:30 PM PT tick

Run: rpc-daytime-monitor, Sun 12-13 5:33 PM PT. Read-only sweep; one HIGH item, the rest healthy.

## 1. HIGH — `main` CI red since `56c0725` (/insights/gacha, 5:01 PM PT)

- **Source:** GitHub Actions `CI` on `56c0725` = failure; `7852da5` and HEAD `5161387` (both docs-only) fail `Inherited main status`, so `main` reads red from 5:01 PM PT on. Last green CI: `1f0e916` (sealed fixture `groupId` fix).
- **Two failing jobs on `56c0725`:**
  1. `Unit tests (vitest) — shard 2/4`: `__tests__/api-route-tsx-test-completeness.test.ts` › "every route.tsx is referenced by at least one test" — `app/api/public/insights/gacha/route.ts` has no test referencing it (1 failed / 7,396). `__tests__/gacha-board.test.ts` tests `lib/insights/gacha-board.ts`, not the route.
  2. `Component coverage (vitest jsdom) — merge + coverage ratchet`: all 6,065 component tests pass, but **functions 88.96 % < 89.3 %** and **statements 90.58 % < 90.85 %**. Not yet attributed: the 12-12 case showed `app/` is outside the component coverage include, so do not assume it is `GachaClient.tsx` — diff the per-file coverage of `1f0e916` vs `56c0725` first (and rule out a timing-dependent test, the 12-12 cause).
- **Not affected:** Vercel production for `5161387` is READY; Smoke Tests + E2E DOM Smoke green on HEAD. This is a CI gate, not a live-site break.
- **Risk:** low to fix; until fixed every later push inherits red and real regressions are masked.
- **Suggested action:** add a route test for `app/api/public/insights/gacha/route.ts` (real body + `?machine=` + the failed-read 503 via `boardUnavailable()`), then find the coverage drop by per-file diff and cover it. Do not lower the thresholds.

## 2. Healthy / already filed (no action)

- `rpc_ops_snapshot()`: security all `[]`, `stalled_pipelines` `[]`, trust health 44/44 ok (`ts_uuid_dupes_created_24h` 0), sentinel 0, DB 67,386 MB. Pipeline alerts: `sealed-tcgcsv-ingest` 2/7 failed (Riftbound category name mismatch, medium — the 5:16 PM PT ledger entry works this lane) + Atlas Cloudflare 403 info rows with freshness intact.
- `check_pgcron_recent_failures()`: `rpc-ccm-step2`, `rpc-weekly-wmc-prune`, `rpc-topshot-moment-id-editions`, `maint-vacuum-panini-card-serials` — all already in `2026-12-13T1635Z` / `2026-12-13T1935Z` and the ledger; no new run since.
- Dashboards: 13 live sources, 0 missing DB objects (78 checked); no new `docs/cowork-skills/*.html`.
- Vercel runtime errors (3 h): timeout singletons (wallet-summary, panini_deal_board_all, set activity, pack detail, sniper feed) at the 5 PM band; nothing new in kind.
- Guards not run locally (no node_modules).

## ✅ RESOLVED — read 2026-12-16 4:12 PM PT (Claude Code)

`main` CI is green: no failed CI run in the last 40 runs on main, latest success on `68b852055` (4:08 PM PT 12-16). The gacha route and coverage ratchet were fixed after this filing; the 12-14 ledger records the gacha work.
