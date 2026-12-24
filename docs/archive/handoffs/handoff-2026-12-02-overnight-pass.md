# Overnight pass — 2026-12-02 (~1:05 AM PT)

**Verdict: GREEN. 0 shipped, 0 reverted. QUEUE-ONLY night — a concurrent session was actively pushing to `main` throughout (collision gate closed).** Push route GREEN (laptop-VM `.rpc-git-cred`; cloud repo not attached, no `add_repo`). Not frozen. Clock no-skew (shell 09:03Z / DB now() 09:02Z / newest sale 08:58Z / newest FMV 08:53Z all agree → 1:02 AM PT). Lock was RELEASED+stale (prior `nightly-followup-20261201T1037Z`), taken over as `nightly-20261202T090402Z-8462`.

## Why 0 shipped
A concurrent interactive session (Claude Code + Trevor, ~1 AM PT) was pushing code to `main` live: `origin/main` advanced `ec4f78993 → 01c69006b` DURING this pass (two new commits at 1:06 AM PT, Outlook-safe email buttons), on top of ~10 commits in the preceding 30 min (FMV R125 read, GHA watchdog repo-wide heartbeat, schema-truth regen, rpc-data skill, ws/cross-spawn/minimatch CVE bumps, weekly Top Shot realign cron, Fast Break test). Per the collision gate (Sections 3.1 / 5), an actively-advancing `origin/main` → QUEUE-ONLY for the night. Independently, nothing was clearly-safe AND overnight-eligible: the estate is green, there are 0 new inbox filings, and the live shipping work is being done by the concurrent session. A quiet, honest night.

## What was reviewed
- **Gates:** FREEZE absent; lock stale→taken; clock no-skew; push GREEN (dry-run `Everything up-to-date` at run start).
- **Health:** `rpc_ops_snapshot()` @ 09:05Z + `check_pgcron_recent_failures()` (= `[]`) + direct catalog security SQL (via the snapshot's four security arms).
- **Post-ship regression watch:** latest prod deploy, all tonight's ships.
- **Inbox:** drained — newest filing is `2026-11-30T0310Z` (predates the 12-01 pass); 0 new since.
- **Dashboards:** none flagged broken/stale by the monitor; none touched.

## Health-drift findings — GREEN (rpc_ops_snapshot @ 09:05Z)
- **Security:** clean on all four arms — `invariants []`, `anon_write_holes []`, `rls_off_base_tables []`, `secdef_anon_violations []`. `check_pgcron_recent_failures()` = `[]`.
- **Trust health: 1 BREACH (known class, NOT a regression) — `topshot_sold_floor_asks_found` = 120 (breach_at 50).** Investigated live: the `ts-sold-floor-clear` lane (10-min cadence, 144/24h, on schedule) found 120 at the 01:00 AM PT tick and 103 at 01:10, writing 342 each tick (clear keeping up, possible per-tick write cap); every tick 00:00–00:50 was ≤2. Positive control clean (io_wait 1 / active 4 — durations interpretable, not a saturation spell). This is the same arm that grazed 51 on 11-28 (disposition: Top Shot sales bursts, decays in one tick; a writer regression HOLDS it up). Tonight it is elevated across **two** consecutive ticks (120→103), not one — slightly stronger than the 11-28 shape. Clear is NOT falling behind. **Watch item**, not a ship: **RESOLVED (01:20 PT read): confirmed organic Top Shot sales burst, NOT a republisher.** Sold-floor found 120→103→160 across 01:00/01:10/01:20 — held, but it tracks a real sales burst one tick behind: Top Shot sales/10-min went baseline ~4 → **255 (00:50) → 162 (01:00) → 101 (01:10)**. Floors appear as their moments sell; the clear's per-tick write cap (~342) drains the backlog over several ticks, so it decays slowly rather than in one tick. The escalation condition (≥50 held across 3+ ticks *outside* a burst → inspect `sync_edition_offers_from_atlas`) is NOT met. Self-draining as sales return to baseline; no action.
- **Stalled pipelines:** only `candy-orphan-one-of-one-editions` (job 851) — deliberately paused/active=false per focus 11-29; info. (Note: ledger 12-01 2:58 PM PT shows job 851 was RESUMED; snapshot still reads it as the only "stalled" line, info, because the census gate keeps it quiet. No action.)
- **pipeline_alerts:** all known-class / by-design — `candy-wallet-refresh` medium (5/19, time budget), `panini-collector-walk` medium (63/229, per-walk 4-min cap), `pinnacle-owner-discovery` info (seeded cron_silent), the five Atlas/Flow 403/400 lanes info (upstream Cloudflare base rate / designed), and `gha-schedule-watchdog` medium (see post-ship watch).
- **pipeline_fails_24h:** all `upstream=0`; dominated by `panini-collector-walk` 53 (known per-walk cap) and `gha-schedule-watchdog` 7 (transitional, below). Candy ingest lanes single-digit (normal).
- **FMV HIGH+MED (05:35Z computed), flat vs 11-30:** nba 7271→7149 (−122), panini 25782→26012 (+230), nfl 1823→1803 (−20), pinnacle 749→749 (0), candy MED 119→127 (+8). No drift.
- **Editions:** candy_mlb 21543→21565, panini 59696→60164, nba 15191 / nfl 6190 / golazos 575 / ufc 625 flat. Normal growth.
- **db_size:** 61751→62110 MB (+359, +0.6%). Normal.

## Post-ship regression watch — no regression attributable to any ship
- **Latest prod deploy READY:** `dpl_8gZjc3LTrDgKFeKFsytSkwRw4si3` = commit `01c69006` ("Outlook-safe email buttons"). The three CANCELED deploys below it are superseded rapid builds (normal when commits land every few minutes), none ERROR.
- **`gha-schedule-watchdog` MEDIUM is transitional, NOT a regression.** It reads "no schedule-tagged tick in ~11h (last 2026-12-01 21:53Z); 1 cadence lane breaching." The watchdog went red at **07:08 UTC**, BEFORE tonight's 08:38Z watchdog migration (`20261202083832`) — so the change did not cause it. GitHub status: Actions Operational, no incident. Root cause (per commit `fc58541e5`): GitHub now delivers each scheduled workflow only ~3×/day, so the old two-workflow probe reads false holes; tonight's ship is the structural fix (12 workflows write an event-tagged `gha-schedule-heartbeat`, watchdog samples the repo-wide union). The concurrent session OWNS this watch via its ledger falsifier (within ~6h of the push: `pipeline='gha-schedule-heartbeat' event='schedule'` count > 0 and `verdict='delivering'`). As of 09:12Z the heartbeat count is **0** (no scheduled workflow has fired post-deploy yet — expected; falsifier window runs to ~14:51Z / 6:51 AM PT). **Re-check tomorrow: the watchdog should clear to `delivering` once the first scheduled workflows tick.** This is a prior recurring class (inbox 11-02, 11-23).

## Shipped
None.

## Queued / needs decision
- **None new.** All open register work is carried in `docs/overnight/ledger.md` (Dune-credit-blocked items, the 12-07 FMV gate read, gated/attended and Trevor-decision items). The two active health watches (sold-floor arm; gha-watchdog heartbeat populating) are owned as post-ship watches, not queued asks.

## Failed / blocked / reverted
None.

## Stranded-output sweep
Not run as a full diff this pass: push is GREEN and a concurrent session is actively committing (ledger/handoff/sessions are being written live by it), so a laptop-vs-origin hash sweep would race its in-flight writes. No mount-only task output was observed needing rescue; the daytime-monitor inbox is drained to origin. Deferred to the next pass.
