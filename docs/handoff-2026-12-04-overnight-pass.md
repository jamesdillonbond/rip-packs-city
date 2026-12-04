# RPC overnight pass — 2026-12-04 (~1:05 AM PT)

**Verdict: GREEN · 0 shipped · idle: no-work (every carried item is closed; nothing clearly-safe AND overnight-eligible; all recent files inside the 24–48 h hot window) · oldest routed: none open (Origins Box/Case recipe is a focus steer, blocked upstream, 2 nights).**

> ⚠ **Scope:** the lock / FREEZE file / stranded-output sweep could not be done because **this cloud session** had no laptop folders connected (`get_device_info.connectedFolders` = []). That is a fact about this session, not about the repo — Trevor's machine and Claude Code are unaffected. Push worked from the cloud clone (repo attached; `git push --dry-run` exit 0).

Genuine overnight run: DB `now()` 09:03Z = **1:03 AM PT**; shell clock and newest sale ingest (09:03Z) agree, no skew. `docs/FREEZE.md` absent on origin/main (the mount copy could not be read). `origin/main` = `ade8cba` for the whole pass.

## What was reviewed
- **Inbox (via INDEX.md):** 4 filings dated 12-03/12-04, every one already carries a ✅/⏸ marker (three Pinnacle-derive filings closed by `20261204071537`; Origins recipe dispositioned to the focus steer; watchlist tuning closed `20261204002537`). Nothing to drain.
- **Ready-queue (`scripts/report-ready-queue.mjs`):** the 3 items carried from the 12-03 overnight handoff are all closed — R118 → `20261203161119` (live check now `0`); `/api/wallet-hold-time` → already fixed `fbe409fc4`; Dependabot #34 (cross-spawn, still open, critical) → deliberate hold, scheduled task `trig_01SfwqMivZ4CGKcSm2stcKLA` bumps it 12-05.
- **Origins steer:** `pack_distributions` (Top Shot, first seen ≥ 12-02) holds 19 dists — Collector Pack 8966, Box 8967, Case 8968, Tip-Off / Overtime / Trade Ticket packs — but **no Box Topper, Case Topper or Premium Pack**. Still un-seedable; no partial recipe written.
- **Dashboards:** none flagged by the monitor; none touched.
- **Stranded-output sweep:** not possible — no mount this run.

## Post-ship watch (last 24–48 h)
- **Pinnacle derive time-bound (`20261204071537`, 11:20 PM PT):** both ticks since are ok — 11:37 PM derived 1,000 (95 s total lane run), 12:37 AM derived 1,003 (65 s). The four 7:37–10:37 PM failures are all before the change point. **PASS so far**; the 9:13 AM PT scheduled task `trig_01QSBUGQupd37eUb4Egy8sBg` reads the full night.
- **UFC Aptos identity-link retry (`1b40997`):** no run since the ship (daily GHA). Watch `pipeline_runs.extra->>'candidates_read_attempts'`.
- **Sweep fixes (`ade8cba`):** deploy `dpl_AYpZWZHRdJNTcuECkLpzCvc1i2F8` READY; every CI check on `ade8cba` success/skipped (0 failures, incl. smoke + dom-smoke). No new runtime error group.

## Health (GREEN)
- **Security:** all 4 arms `[]`. R118 `check_when_others_timeout_blind()` = **0** (was 8).
- **Trust health:** 42/43 ok; 1 breach = `topshot_container_missing_recipe_count` 2 (Origins Box/Case, by design). trust_precompute age 5.3 h, fmv_sanity 0, public_board_empty/slow 0.
- **Pipelines:** `stalled_pipelines` `[]`. fails_24h all upstream=0 and known-class: pinnacle-wmc-render-id 9 (pre-fix), atlas-pack-market 8 (Cloudflare 403 base rate, retried), panini-collector-walk 7 (per-walk cap), refresh_wmc_fmv_changed 6 (3 in the last 6 h, 8:08–9:34 PM PT, 77 ok), drain-fmv-cold-tail 3. Alerts: two `info` by-design rows only.
- **Vercel runtime errors (6 h):** 5 groups, 1 hit each except ipfs-media #265 (4) — all chronic degrade-honestly timeouts (get_set_activity, allday-squeeze, market-cap tile, team squeeze). No new group.
- **Client-error beacon:** 0 in 24 h / 48 h (latest 11-30 1:23 AM PT).
- **FMV accuracy (R125, Top Shot 7 d):** published ALL median_ratio **1.000**, median abs err 12.5 %, within-25 **70.6 %** vs naive last3 67.9 %; HIGH 78.5 % within-25. Estimator on the market.
- **Deltas vs 12-03:** FMV HIGH+MED — nba 7,088 → 6,920, panini 25,966 → 25,901, nfl 1,784 → 1,699, pinnacle 735 → 710, candy MED 122 → 132. Small drift down, within the usual daily range (confidence follows sale recency). Editions: nba +72, panini +738, candy +2. DB 63,633 → 64,887 MB (+2.0 %; second +2 % day running — watch).

## Shipped
Nothing. Production unchanged by this pass.

## Queued for Trevor / Claude Code
None new. Standing, not night-pass items:
1. **[P3, Claude Code / attended, 1 night] Apply the staged player Top Sales prune** (`docs/proposals/player-top-sales-threshold-prune-STAGED-MIGRATION.sql`, runbook in its header; drops `scratch_gpts_20261204`). Not auto-shipped: it replaces a live RPC and its apply needs operator confirmation.
2. **[watch] DB size +2 %/day two days running** (62.1 → 63.6 → 64.9 GB). No disk arm fired; worth one attended look at which relations grew if it continues.
   ✅ Traced 12-04 ~1:45 AM PT by the autonomous session: two sawteeth (the daily `net._http_response` rebuild at 1:16 AM PT and the weekly wallet-index rebuild), net growth ~0.2–0.5 GB/day. Written into `docs/reference/database.md`. Closed.

Added 12-04 5:15 AM PT by the autonomous Claude Code session that ran alongside this pass. Its full queue (12 items) is in `docs/handoff-2026-12-04-autonomous-session.md`; the ones that need a person:
3. **[decision, Trevor, 0 nights] Disney Pinnacle has had no deals anywhere since the 12-02 ask cap.** Copy is fixed; whether to add a labelled "under recent sales" comparison is yours. Sizing in that handoff, item 1.
4. **[P2, Claude Code / attended, 0 nights] Apply the staged `wmc-fmv-stuck-resync` fix** (`docs/proposals/wmc-fmv-stuck-resync-per-collection-STAGED-MIGRATION.sql`, runbook in its header). The daily run was killed at 600 s on 12-04 4:33 AM PT and kept nothing; read the 12-05 run first.
5. **[P2, Claude Code / attended, 0 nights] Apply the staged Pinnacle derive fix** (`docs/proposals/derive-pinnacle-wmc-drift-arm-kill-STAGED-MIGRATION.sql`, runbook in its header). A kill inside the drift arm rolled back the whole call at 1:37 AM PT; the staged function keeps the rows already named and records the miss. Proven on local Postgres; not applied (the session could not answer the operator confirmation). The caller's re-send carries the lane meanwhile (4:37 AM PT took 2 attempts, 5:37 AM PT took 1).
6. **[P3, Trevor, 0 nights] Panini packs: 219 of 390 show "stats last refreshed more than 24 h ago", by construction** (60 pack pages a run, ~56 h for a full pass, 24 h threshold). Raise the per-run cap or the threshold.
7. **[P2, Trevor, 0 nights] Decide how an unattended session should pace its own load.** The 12-04 autonomous session saw 7 statement-timeout kills in its window against 0 and 1 on the two nights before; three overlap one of its 12 production builds and two its one heavy read. Over six nights that is not unusual (the night starting 11-28 had 27 failed pg_cron runs with no build); only its 3 and 4 AM hours stand out. Sized afterwards: a build's own prerender is about 49 database-reading pages inside 14 s, which is small, so the page sweeps run against minutes-old deployments are the first thing to pace. Numbers and the proposed rules: `docs/handoff-2026-12-04-autonomous-session.md` (first bullet under "Failed / blocked", queue item 13).
8. **[P3, Trevor / Claude Code, 0 nights] `/analytics/sets/[set_id]` prerenders 0 set pages though its comment says the top 100** (Next passes `{ params }` into the re-exported function's `db` parameter; its `catch` returns `[]`). Readers are unaffected. Fix or delete: that handoff's item 15.

## Failed / blocked / reverted
- Lock / FREEZE (mount copy) / stranded-output sweep skipped: no laptop folders connected to this session. No reverts.
