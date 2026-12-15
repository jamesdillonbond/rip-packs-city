# Daytime monitor — 12-14 5:30 PM PT run

**Source:** rpc-daytime-monitor (scheduled, cloud clone), run started 5:33 PM PT 12-14.
**State at sweep:** IN A SATURATION SPELL. Positive control at ~5:36 PM PT: 27 of 42 active sessions in IO wait; `rpc_ops_snapshot()` timed out (57014 inside `board_mv_refresh_max_stale_hours`). Everything below observed under saturation is a SYMPTOM — re-measure in a quiet window before acting.

## 1. board-census red on the production deploy of `06fa774` (gacha board live) — HIGH (ladder rule)

- **Source:** check run `board-census` (Smoke Tests, job 152183131702) on `06fa77406e61`, deploy READY ~5:29 PM PT. All 30 other CI checks on that sha green (dom-smoke still in progress at read).
- **What:** `insights-degraded-census — 54 boards asked, 52 ok, 2 degraded`:
  - `/insights/allday-scarcity` — PRERENDER age=0s, "1 of 1 section could not be loaded (Scarcity board)"
  - `/insights/set-squeeze` — PRERENDER age=0s, "1 of 1 section could not be loaded (Set squeeze leaderboard)"
- **Risk read:** honest degraded rendering (the notice, not a fabricated zero), baked into the prerender during the 5:2x PM spell. The Scarcity board was also the one named on `ca29d9d` (4:32 PM PT 12-12, inbox `2026-12-13T0135Z`) — second time, same evening band. The gacha ship itself is not implicated (neither board reads the gacha tables).
- **Suggested action:** standing rule — a board the census names goes on the snapshot ladder (scripts/qa/README.md). Before laddering, re-run `node scripts/qa/insights-degraded-census.mjs` in a quiet window; if both read ok, it was a transient bake (as on 12-08/12-09) and the decision is whether a second Scarcity hit in the 4:30–5:30 PM band is enough to ladder it anyway. Do not attribute a cause from this run.

## 2. SYMPTOM — statement-timeout cluster 4:47–5:35 PM PT across pg_cron and lanes

- pg_cron (`check_pgcron_recent_failures`): `rpc-allday-ev-corrected-refresh` (4:47 PM, statement timeout), `rpc-edition-offer-seen-stamp` (5:08 PM, 1/48), `rpc-refresh-panini-squeeze` (5:18 PM, job startup timeout, 1/24). Older in window: `maint-vacuum-panini-card-serials` 11:04 AM (already filed 11:30 AM), `rpc-candy-wmc-ghost-purge` 1:10 AM (filed 8:30 AM).
- `pipeline_runs` ok=false last 6h with statement timeouts: lock-check-batch ×3, ownership-onchain-walk ×3, price-snapshots ×2, pinnacle-metadata-backfill ×2, sold-pack-pull-seed ×2, pack-metrics-snapshot, populate-pinnacle-wmc-fmv, refresh_wmc_fmv_changed, ts-sold-floor-clear, check-alerts, topshot-active-listings-ingest (targets 500 from a timeout).
- Lands inside/just after the 4:45–5:30 PM seeded-wallet pass. `detect_stalled_pipelines()` = `[]` (nothing stopped firing).
- **Suggested action:** quiet-window RE-MEASURE only. No causal claim; saturation collateral, not N bugs.

## 3. `atlas-pack-market` failure rate up: 13 fails in 6 h ("3 page(s) failed") vs 8/24 h on 12-13/12-14

- Plus `member-wallet-usernames-atlas` ×4 "atlas status 403" (last 3:48 PM PT) and `ingest-topshot-challenges` one Cloudflare "Just a moment..." 403 (12:44 PM PT).
- **Risk read:** low; upstream refusal (403/challenge), not our DB. Could be Atlas tightening bot protection.
- **Suggested action:** night pass reads the last 24 h of `atlas-pack-market` + `member-wallet-usernames-atlas` errors; if the 403 share is rising, file as an upstream-access item. Re-measure; do not change cadence from this read.

## Known / not re-filed
- `stage-topshot-acquisitions-dune-reveals-execute` HTTP 403 "query is archived or an unsaved query" (3:07 PM PT) — the temp-Dune-query block already in the ledger (3:17 PM PT entry).
- `apply-fmv-haircut` 3/9 legs upstream timeout at 2:35 PM PT — the known leg-order watch.

## Clean
- RLS-off public tables: 0. Stalled pipelines: none. Production deploy for HEAD `06fa774`: READY. CI on HEAD: 30 green, board-census red (item 1). Artifact payload validation skipped this run (spell; re-validate in a quiet window). Guards not run locally (no node_modules).

## ↪ ITEM 1 DONE 12-14 ~10:25 PM PT (Claude Code cloud, autonomous pass) — both boards on the snapshot ladder

- Laddered rather than re-measured first: Scarcity was named twice in the same band (12-12, 12-14), and both reads are among the heaviest left on a render path (pgss at ~10 PM PT: set squeeze ~98.7k buffers/read, 30.0 s worst; scarcity ~28.6k, 29.9 s worst). New board keys `allday-scarcity` and `set-squeeze`, warmed every 15 min by `/api/cron/refresh-insights-cache`; each page reads fresh snapshot → live → last good (under its own read time) → only then the notice. Pinned in `__tests__/insights-scarcity-and-set-squeeze-on-the-snapshot-ladder.test.tsx`.
- Falsifier: the next production deploys' `board-census` naming either board again, or a `refresh-insights-cache` row whose `error` names `allday-scarcity` / `set-squeeze` on most ticks.
- Items 2–3 untouched (symptoms; the Atlas 403 share is read in the 12-15 overnight pass).
