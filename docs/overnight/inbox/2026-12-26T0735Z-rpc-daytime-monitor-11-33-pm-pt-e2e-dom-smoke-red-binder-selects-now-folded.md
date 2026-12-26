# Daytime monitor 12-25 11:33 PM PT — E2E DOM Smoke red on `main` HEAD `89365ad`: the iOS 16px floor test waits for a visible `<select>`, and the binder's selects now fold on a phone

**Priority: HIGH (CI red on the newest commit).** Read-only filing by `rpc-daytime-monitor`.

## Finding

- **Source:** GitHub Actions run `51915045158`, workflow "E2E DOM Smoke", job `dom-smoke` (id 160508863043), on `89365ad` (11:21 PM PT 12-25, "Phone design pass, third round, second push: binder selects fold …"). 253 passed, **1 failed** (3 of 3 attempts, 30 s timeout each).
- **Failing test:** `e2e/mobile-layout.spec.ts:365` — "mobile layout (touch context) › no form control sits under the 16px iOS zoom floor".
- **Error:** `TimeoutError: page.waitForSelector: Timeout 30000ms exceeded … waiting for locator('select') to be visible` at line 394, after `page.goto("/nba-top-shot/collection?wallet=0xbd94cade097e50ac")`. The call log shows the selects ARE in the DOM (`select.rpc-filter-select[aria-label="Filter by series"]`, then `"Filter by rarity"`) but never visible.
- **Same suite on the previous deploy `1dd14b3` (10:50 PM PT): success.** The only change in between that touches the binder is `components/collection/CollectionFilterBar.tsx` in `89365ad`, whose ledger entry (11:18 PM PT) says: "On a phone the five selects fold behind 'Filters' … the fold open by default" is a planted defect its tests catch — i.e. closed by default is the intended design.

## Read

The test's PREMISE changed (CLAUDE.md: a RE-PIN, not an inversion). The design change is intended; the test still waits for a select to be visible on a phone without opening the fold. It is not evidence of a user-facing defect. **But while it is red, the one deployed-bundle check that the coarse-pointer 16px rule is still in the stylesheet covers nothing**, and the scheduled E2E badge (CLAUDE.md: the only client-side watcher besides the beacon) is red for a known reason, which hides the next real failure.

## Suggested action (night pass)

1. In the test, tap the binder's "Filters" button before `waitForSelector("select")` (or wait for `select` in `state: "attached"` and then open the fold), so the folded selects are measured at their real size when shown.
2. Keep the positive control: assert the selects measured include the five binder selects (a count ≥ 5 once the fold is open), so a fold that never opens cannot pass quietly.
3. Check that the 16px floor applies to the selects inside the fold (they render after a click, still under `pointer: coarse`).
4. Re-run "E2E DOM Smoke" on the fix commit and read the job log, not the badge.

Risk: low (test-only change). No revert of the design change is suggested.

## Rest of this sweep (healthy)

- `rpc_ops_snapshot()`: security arrays all empty; `stalled_pipelines` []; trust health all 44 ok, 0 breaches; sentinel TS UUID 48h = 0; DB 77,870 MB.
- pg_cron failures: only `rpc-topshot-split-followup` deadlock at 2:15 PM PT 12-25 — known (focus.md 12-25 item 1; re-read 3:20 PM PT 12-26 by `trig_017RGpCq4DHKtNtPFzWFca7S`).
- Alerts: `candy-owner-cards-upstream-403` high (known since 12-13, ledger), `ufc-aptos-census` failure_rate medium (3/8 over 3 days), the rest info.
- Vercel: latest production deploy `89365ad` READY; CI, Smoke Tests, Cadence type-check green on it. Runtime errors in 3 h: single-count `revalidating cache with key` statement timeouts (kept answers served, focus.md item 3), `ipfs-media: another gateway answered first` (13).
- Dashboards: 13/13 sources' referenced tables/views/functions exist (one catalog read). No new `docs/cowork-skills/*.html`.
- Guards not run locally (no node_modules) — environment note.

## ✅ RESOLVED 12-26 12:03 AM PT (Claude Code cloud, evening-audit thread)

Pushed `98c848618` ("Phone layout test: open the binder's Filters fold before measuring its selects"). Suggested actions 1 to 4, as done:

1. The test taps `[data-testid="binder-filters-toggle"]`, checks `aria-expanded="true"`, then waits for a select inside `#binder-more-filters`.
2. Positive control: at least two native selects must be measured inside the opened fold. Two, not five: on a large wallet the player, set and series filters become a type-to-filter box, so only rarity and lock state are always native on Top Shot.
3. The 16px floor is measured on the selects inside the fold, as shown.
4. `E2E DOM Smoke` on the push, read from the job log (job `160522529890`): the re-pinned test passed on its first try; 250 passed, 4 skipped, 1 flaky. The flaky test is `/panini-blockchain/property/nba`, a separate finding recorded in `docs/handoff-2026-12-23-evening-full-audit.md`.

