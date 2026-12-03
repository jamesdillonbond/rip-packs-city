# RPC overnight pass — 2026-12-03 (~1:05 AM PT)

> ⚠ **Scope of the push note below:** the no-cloud-push blocker is specific to **this cloud session** (the scheduled task's authorized repo set lacks `jamesdillonbond/rip-packs-city` and a run cannot add it). Trevor's machine and Claude Code push normally via Git Credential Manager — **commit as usual.** This pass pushed docs via the laptop-VM `.rpc-git-cred` route, which works.

**Verdict: GREEN · 0 shipped · idle: no-work (nothing clearly-safe AND overnight-eligible; the one novel finding is off-limits → queued) · oldest routed: R118 handler cleanup, 1 night.**

Genuine overnight run (DB `now()` 09:02Z = 1:02 AM PT; shell `date -u` 09:03Z, newest sale ingest 09:00Z, newest FMV 08:53Z — all agree, no clock skew). Not frozen. Lock was RELEASED+stale (prior `nightly-20261202T090402Z-8462`), taken over as `nightly-20261203T090415Z-5244`. Push GREEN via laptop-VM `.rpc-git-cred` (cloud repo not attached, no `add_repo` for a scheduled run). Supabase + Vercel + device bridge all live.

## What was reviewed
- **Inbox:** drained via INDEX. The 3 filings since the last pass are all already dispositioned — `2026-12-03T0504Z` (Origins Box/Case recipe, blocked on inner packs, focus-steered), `2026-12-02T1913Z` (candy-wallet-refresh time budget, working-as-designed), `2026-12-02T1610Z` (weekly-realign duration_ms, RESOLVED). 0 new / open filings. Inbox left untouched (append-only).
- **ready-queue (`scripts/report-ready-queue.mjs`):** "None new." No carried executable item; open register work is Dune-credit-blocked / the 12-09 FMV gate read / gated-attended / Trevor-decision.
- **Dashboards:** none flagged broken/stale by the monitor; none touched.
- **Collision gate:** `origin/main` stable at `adb23503e` for the whole pass (no concurrent push). All code/migration commits are the 12-02 evening/overnight work — every one inside the 24–48h hot-file window, so none eligible to edit.

## Health-drift findings + deltas (GREEN)
- **Security:** all 4 arms `[]` (invariants / anon_write_holes / rls_off_base_tables / secdef_anon_violations).
- **Trust health: 1 BREACH, known/by-design** — `topshot_container_missing_recipe_count` = **2** (breach_at 1) = Origins Box 8967 + Origins Case 8968. Re-checked `pack_distributions`: 8967/8968 exist (first seen 12-02 7:25 PM PT) but the inner Box Topper / Case Topper / Premium Pack dists still do **not** (only Origins Collector Pack 8966 + player Tip-Off packs). Recipe remains un-seedable; a partial seed is forbidden (understated EV). No change — focus steer owns it.
- **Post-ship watch — both prior watches RESOLVED:**
  - `topshot_sold_floor_asks_found` = **5** (was 120→103→160 across 3 ticks last night). Self-drained exactly as the 12-02 pass predicted — organic TS sales burst, not a republisher. Closed.
  - `gha-schedule-watchdog` verdict = **`delivering`** (`instrument_broken=false`, 13 scheduled ticks/24h, 92 tagged heartbeats/72h). The 12-02 repo-wide-heartbeat fix (`20261202083832`) cleared it off the alert board. The one cadence breach is the known `backfill-offer-fill-sales` backstop (primary indexer lands offer-fill sales; sales ingest fresh, newest 09:00Z). Closed.
  - 12-02 evening/overnight ships (wallet-cost-basis dedupe + `moment_acquisitions` dup delete `20261203052358`, 3-route 503 fix, wallet-analysis retry, wallet-backfill 220 s cutoff, pipelines:kills heartbeat lanes): prod deploy `dpl_GKhvP4j1` = `048dd972` **READY**, alias correctly held by the newest code commit (the 3 CANCELED above it are docs-only, expected). No ERROR, no new runtime-error group traceable to any of them.
- **Pipelines:** `detect_stalled_pipelines` → only `backfill-offer-fill-sales` (info, no_marker, known backstop). `check_zero_yield_lanes` → 474 inspected, **0 offenders**. `pipeline_fails_24h` all upstream=0 and known-class: panini-collector-walk 25 (per-walk cap), gha-schedule-watchdog 11 (pre-fix transitional), atlas-pack-market 5 (Cloudflare page retry), drain-fmv-cold-tail 4 (TS cold-tail read), pinnacle-wmc-render-id 4, refresh_wmc_fmv_changed 4 (~3% of the 10-min fast lane; backstop catches). None escalating.
- **Client-error beacon:** 0 in 24h, 0 in 48h, 10 in 30d (latest 11-30). Healthy.
- **Vercel runtime errors (the real public-surface instrument, Sentry dark):** 50 groups, all known-chronic — degrade-to-empty honest failures, the 12-02 ~1:20 AM PT Supabase blip cluster (last `09:2xZ` on `dpl_8gZjc3`), chronic cron 300 s timeouts, and `ipfs-media another gateway` (#265). No new crash group, no 5xx storm.
- **FMV accuracy (R125):** Top Shot published ALL `median_ratio` **1.000** (within-25 73.3%), HIGH 1.000 (80.9%), MEDIUM 1.000 (69.7%) — right on; last3_median_30d ALL 1.000. All Day published ALL ratio **1.286**, HIGH 1.400 **but** `median_abs_err_usd` = **$0.05** — the standing sub-$1 tick-noise situation (snapshot fresh: allday_fmv_stale 0.3h, pct_stale_30d 0), not an estimator fault. The formal ≥$1-band + WAPE paired read is scheduled 12-09; no action.
- **Deltas vs 12-02:** FMV HIGH+MED flat all collections (nba 7149→7088, panini 26012→25966, nfl 1803→1784, pinnacle 749→735, candy MED 127→122). Editions normal growth (panini +569, candy −17 census churn, rest flat). **db_size 62110 → 63633 MB (+1523, +2.5%)** — a larger daily jump than usual but within normal active-ingestion variance (panini editions + wmc/net._http_response churn); no capacity/disk arm fired. Noted as a delta to watch, not a finding.

## Queued for Trevor / Claude Code
1. **[P3, Claude Code / attended, 1 night] R118 — `check_when_others_timeout_blind()` names 8 functions** (was 0 on the 11-10→11-14 passes; present since the 11-27 offer-pull + 11-28 espn ships, not a fresh regression). The handlers exclude `QUERY_CANCELED`, so a `statement_timeout` kill escapes them.
   - **3 are FMV trigger functions** — `fmv_snapshots_pull_allday_thin_to_best_offer`, `fmv_snapshots_pull_panini_low_to_best_offer`, `fmv_snapshots_pull_topshot_thin_to_best_offer`. A trigger promises no sentinel/run row and a killed INSERT rolls back wholesale (no fabrication), so these are false-positive-shaped — they belong on the check's exclusion list, **after** a per-body confirmation they carry no record-and-exit step (a suppression is a claim; don't add blind).
   - **5 are jsonb-returning drains** — `espn_mma_scoreboard_drain`, `espn_soccer_athlete_stats_drain`, `espn_soccer_scoreboard_drain`, `moment_gamelog_drain`, `nba_espn_roster_sync`. These self-report; a kill escaping the handler could mean a killed run writes no run row (low impact — ancillary sports stats, and `detect_stalled_pipelines` would catch a genuinely dead lane). Fix = `WHEN query_canceled OR OTHERS` on the record-and-exit handler.
   - **Not auto-shipped:** both arms are FMV-trigger / ingest-drain function bodies = off-limits for an unattended pass, and the fix needs a local test run (the missing-test gate, not the push). Low urgency (low blast radius), but it is the one open health signal — surface it.
2. **[P4, Claude Code, 1 night] `/api/wallet-hold-time` answers `code=internal` on its own bounded read timeout** (1 hit, 1 user, 8000 ms, whale wallet, 12-03 02:19 AM PT). Same honest-error class as the 12-02 6:40 PM fix (3 routes rethrew `new Error(x.message)` and surfaced 500 instead of a retryable 503) — this is a 4th route the grep did not cover then. Route `.ts`, so it needs a local test run → handoff, not a night ship. Low (count 1).

3. **[P2?, Trevor / Claude Code, 1 night] GitHub push banner reports 1 CRITICAL Dependabot alert (#34) on `main`.** Could not identify the package from this session — `cross-spawn` is already patched at 7.0.6 in the lockfile (so #34 is something else), and neither the cloud `gh`/git nor the laptop `gh` (signed out, 401) can reach the security tab (this scheduled run's repo-authorization set excludes the repo). **Check github.com/jamesdillonbond/rip-packs-city/security/dependabot/34**, confirm a patched version exists, and bump under `npm ci` + preflight + CI (the standing `min-release-age` / npm-11 caveat applies — see the `trig_01SfwqMivZ4CGKcSm2stcKLA` 12-05 dep task). Severity unverified (banner only), so treated as P2-pending-confirmation, not shipped unattended.

## Failed / blocked / reverted
- None. 0 reverts, 0 failed ships, production shipping not hard-stopped (nothing was shipped).

## Repo access this run needed but did not have
- `jamesdillonbond/rip-packs-city` is NOT in this scheduled task's authorized repo set, so cloud `git push` and `gh api` are both refused (push went through the laptop-VM `.rpc-git-cred` route instead). To let a future scheduled run push from the cloud and read Dependabot/CI via `gh`, add the repo in a fresh claude.ai chat and recreate the task there.

## Carried (still open, owned elsewhere — not night-pass executable)
- Dune-credit-blocked register items; the Pinnacle `_askcap` falsifier read (from 12-09); the FMV R125 paired read (`trig_01DzxkaZxPVF1kfRTZ3yAXDL`, 12-09); the candy census job-851 12-06 falsifier; thp-leg-panini phase-2 (~12-08, attended). All future-dated or gated — nothing owed tonight.

## Output
Ledger entry + `metrics-latest.json` + this handoff + `docs/sessions/2026-12.md` prepend, committed to `main` via the laptop-VM route. Lock released. Handoff mirrored to the claude.ai Project.
