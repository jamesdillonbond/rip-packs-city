# Overnight autonomous pass — 2026-11-30 (~1:10 AM PT)

> ⚠ This handoff's env findings (push route, clock) are specific to **this cloud session**. Trevor's machine and Claude Code push normally via Git Credential Manager — commit any files here as usual.

**Verdict: GREEN · 0 shipped · idle: no-work (health green, every candidate already fixed by the 11-29 evening Claude Code wave or owned by other scheduled tasks, collision gate effectively closed) · 0 reverts.**

Another genuinely quiet, healthy night. Nothing was clearly-safe AND overnight-eligible to ship: the estate is green; the inbox since the last pass carries two monitor candidates that Claude Code **already fixed during the day** (verified here); the candy edition drop and job-851 silence are the known paused-deleter incident, recovering as designed via the census; and the collision gate is effectively closed — Trevor/Claude Code pushed ~40 commits between ~12:15 PM and 11:06 PM PT 11-29 (MFL, Ballerz/IPFS, Fast Break, Panini, Candy + migrations), so nearly every user-facing surface and pipeline is a <48h hot file. The pass did a full post-ship regression watch of that wave (CLEAN), the health sweep, the FMV accuracy gate, and the stranded-output sweep.

## Environment
- **Mode: OVERNIGHT, normal shipping allowed.** Real time verified no-skew: shell 09:02Z / DB `now()` 09:02Z / newest sale 08:58Z / newest FMV 08:53Z all agree → 1:02 AM PT at setup. Not frozen.
- **Push: GREEN via the laptop-VM `.rpc-git-cred` route (Path 1).** VM clone `$HOME/rpcwork` dry-run authenticated ("Everything up-to-date"). Cloud `/root/rpcwork` used for reads only (repo not attached to this scheduled session — no `add_repo`).
- **Lock:** prior lock was RELEASED (11-29 pass, `nightly-20261129T090322Z-27287`); took over as `nightly-20261130T090352Z-22942`. Released at end.
- **Collision gate:** origin/main = `27d723393` at run start (newest commit `27d723393` "Ballerz IPFS proxy", 11-29 11:06 PM PT, ~2h before run start). Re-checked before close — unchanged.

## What was reviewed
- **CLAUDE.md** (full), ledger top matter, `metrics-latest.json`, `focus.md` (all current steers), inbox since the last pass.
- **Inbox — fully triaged.** Filings since the 11-29 ~1:10 AM PT pass:
  - `2026-11-29T2210Z` (daytime monitor) — two candidates: (1) `rpc-wallet-pack-value-cache` :16 hourly 120 s statement_timeout under afternoon load → **CLOSED: Claude Code reverted the per-run budget 150→90 s at 2:20 PM PT (`20261129221659`, commit 82237b129); verified here (see post-ship watch).** (2) candy_mlb editions −4,073 → **the job-851 paused-deleter incident, already in ledger/focus; recovering via census** (see below). Not re-filed.
  - `2026-11-30T0107Z` (daytime monitor) — `panini-collector-walk` new `browserContext.newPage … closed` crash flavor → **CLOSED: Claude Code shipped "reopen the browser after a dead-context throw" at 6:10 PM PT (commit 31ac37b78); verified here — all walk runs since 02:10Z are ok with rows, no context-closed error.**
  - `2026-11-30T0310Z` (Claude Code, admin) — attach Supabase to three candy follow-up tasks → **closed by the 11-29 7:20 PM PT focus steer** (connectorless originals disabled, Supabase-attached copies carry the prompts).
  - **No inbox file edited/moved (append-only).**
- **Ready-queue:** 0 items carried from the 11-29 handoff (it carried none open). No carried queue.

## Health-drift findings (rpc_ops_snapshot @ 09:05Z) — GREEN
- **Security: all 4 arms `[]`** (invariants, anon_write_holes, rls_off_base_tables, secdef_anon_violations).
- **Trust: 0 breaches, all 43 arms ok.** fmv_sanity_flags 0, topshot_impossible_parallel_serials 0, edition_integrity_flags 8/ok, trust_precompute_max_age 5.3h, every FMV staleness arm ≤1.5h, public_board_empty 0, public_board_slow 0, topshot_wmc_null_edition_key 0.
- **stalled_pipelines: only `candy-orphan-one-of-one-editions` (job 851, info)** — deliberately PAUSED per focus.md + ledger 11-29 2:19 PM PT (held-1/1 incident). Silent 704 min (last run 21:22Z yesterday = pause time). NOT a finding; resume is owned by standalone task `trig_018k63k1brao16CdDUpqHZP8` (Mon 11-30 5 PM PT), gated on the census lap.
- **All drift arms `[]`** (search_path, txn-control, cursor-rewind, cross-collection-mat, suppression-parked/count, backward-cursor). `sentinel_ts_uuid_editions_48h` 0, `wmc_null_edition_key` [].
- **Pipeline alerts — one MEDIUM, fully attributed; rest info/by-design:**
  - 🟡 MEDIUM `gha-schedule-watchdog` "running_but_not_succeeding" (3 runs/90 min, 0 ok). **Attributed, NOT a finding.** Two legs: (a) `cadence_breach_sample` names ONLY `candy-orphan-one-of-one-editions` = the deliberately-paused job 851 → expected; (b) `gha_schedule_stalled` (no schedule-tagged tick in 420 min, last 01:37Z; 6 in 24h, 0 in 6h) = GitHub Actions' known scheduled-run jitter. Confirmed via the Actions API: `rpc-pipeline.yml` (the critical FMV/ingest lane) fired on schedule at 01:29Z, next ~09:29Z; `scheduler-liveness.yml` / `clock-sweep.yml` are ~daily canaries (last 11-29 16:58/16:59Z, next ~17:00Z today). Critical data is fresh (FMV 08:53Z, sales 08:58Z). The watchdog fires this same brief cluster daily and self-clears (17–18Z yesterday, 07–09Z today). `instrument_broken:false`. No action. **Observation for CC/Trevor:** the watchdog's ~6 h tolerance is tighter than the real GHA schedule cadence (sparse ~4–8 h ticks + daily canaries), so it will keep producing a short daily false "stalled" cluster — a candidate to widen the threshold to ~8–9 h, but defer (measurement discipline; one-night view).
  - ℹ️ info (all attributed, by-design base-rate): atlas-editions-403 (9/480, 1.9%), atlas-market-403 (6/514), flow-rest-moment-moved-400 ("panic: no nft", designed), pack-nft-identity-403, atlas-pack-supply-403, atlas-pack-book-403, dapper-atlas-ondemand-403 — all re-ask next tick, nothing lost, each escalates to HIGH only on a freshness breach; none breached.
- **Vercel runtime errors: 23 groups, all chronic read-timeout / statement-timeout / schema-cache-retry degradations served honestly** ("degrading to empty"). The 16:06Z + 00:05Z "Could not query the database for the schema cache. Retrying." cluster is the expected per-migration PGRST002 reload burst from the day's many migrations. **One new benign line:** `ipfs-media: another gateway answered first` (count 4, last 09:07Z) — the new Ballerz IPFS proxy (`27d723393`) logs gateway race-losers at Error level. Harmless by-design, but it will accumulate in the error groups and could dilute real ipfs-media errors (see Queued).

## Post-ship regression watch — the 11-29 evening Claude Code wave (~40 commits) — CLEAN, 0 reverts
- **Prod deploy READY at `27d723393`** (dpl_DHLGP7mgbn1VSbEucQnvqmTp4kHW, "Ballerz IPFS proxy", rollback candidate). Every code commit of the wave READY (MFL CSP, Ballerz Filebase/ipfs gateway fixes, saved-wallet binder, MFL pack resale/returns, Fast Break eligibility). Docs/ledger commits CANCELED via ignoreCommand — expected. No ERROR deploys.
- **wallet-pack-value-cache budget revert (90 s) VERIFIED WORKING:** every :16 run since the 2:20 PM PT 11-29 revert succeeded under budget — 22:16Z 113 s (at the boundary), then 23:16Z 97 s, 00:16Z 96 s … 08:16Z 80 s. No 120 s kills. The two afternoon 120 s kills (19:16Z, 21:16Z) were pre-revert under the 150 s budget (the focus REVERTED note's evidence). Monitor SYMPTOM filing resolved.
- **panini-collector-walk browser-reopen fix (31ac37b78) VERIFIED:** all runs since 02:10Z ok with rows written (12–347 rows/run); no `browserContext.newPage … closed` error recurrence.
- **Candy edition recovery (census touch `20261129161018` + paused job 851):** candy_mlb editions 17,463 (11-29 2:10 PM PT) → 17,486 (5:07 PM) → **21,384 now**, climbing back toward the pre-incident 21,535 as the census re-creates the deleted held 1/1s. FK-protected rows were never touched; every candy trust arm ok. Confirmed controlled-recompute, not destructive loss.

## FMV accuracy gate (once-a-pass, fmv_sales_backtest 7d, published estimator)
- **Top Shot — ALL `median_ratio` 1.000**, MdAE 11.8%, within-25 75.2% (n 17,915); HIGH 1.000, 9.1%, 81.7% (n 5,983). In the 0.90–1.10 band; matches 11-29 (1.000 / 11.8% / 76.1%). No drift.
- **All Day — ALL `median_ratio` 1.20, MdAE_usd $0.04** (n 4,145; HIGH 1.273). The **documented sub-dollar high-bias** (93% of AD sales <$1; a few cents dominate the %); stable vs 11-29 (1.21 / $0.05). Not a regression. AD FMV freshness 0.3h.

## Stranded-output sweep — CLEAN
- Laptop `docs/overnight/ledger.md` == origin (hash `eaffd58d`), `flow-ecosystem-watch.md` == origin (hash `b5ddebed`). No inbox / health / handoff file on the laptop missing from origin. Nothing stranded; laptop copies untouched.

## Shipped
None.

## Queued for Trevor / Claude Code
1. **`ipfs-media: another gateway answered first` logged at Error level** (new, from the Ballerz IPFS proxy `27d723393`; 4 occurrences in ~13 h). Benign race-loser — the proxy races N gateways and the slower ones throw after the first answers — but it should be a `debug`/`info` log (or swallowed) rather than a Vercel runtime Error, so it doesn't accumulate in the error groups and mask a real ipfs-media failure. Not auto-shipped: the route (`app/api/public/ipfs-media/[cid]/route.ts`) is a <3 h hot file and this is behavioral code on a just-shipped surface. Ready-to-run: drop the log level of the "another gateway answered first" throw/catch in the gateway race.
   ↳ ✅ **CLOSED 2026-11-30 ~7:20 PM PT (Claude Code cloud) — accepted noise, known-issues #265.** There is no log call to lower: the line is printed by Vercel's function runtime (not reproducible on Node 22/24 + Next 16.4.5 + the real gateways). Two code changes shipped along the way (`8b6b53b`, `3cae642`), both harmless; see #265.
2. **`gha-schedule-watchdog` 6 h tolerance vs real GHA schedule cadence** (observation, not urgent). It flips to "stalled" daily for ~1–2 h between sparse scheduled ticks and self-clears; the only ever-breaching cadence lane is the deliberately-paused job 851. Candidate: widen the GHA-stall threshold to ~8–9 h and/or exclude a known-paused job from `cadence_breach_count`. Defer until a multi-day duration split confirms the cadence (measurement discipline).
   ↳ ✅ **ACTED ON 2026-11-30 (Claude Code cloud):** stall window widened to 9 h (`20261130134717_audit_20261130_gha_watchdog_stall_window_9h`).

## Pending reads owned by other tasks (not this pass — noted for continuity)
1. **Job 851 resume gate** — standalone task `trig_018k63k1brao16CdDUpqHZP8`, Mon 11-30 5 PM PT (census-lap gate + force-resync deadlock falsifier + Panini day-2 read), Supabase attached. If the ledger shows no result by 11-30 7 PM PT, the night/day pass runs it from the focus steer.
2. **Sun 12-06** `trig_01S9pPwsYb9SMjoibwe3uHSL` 4:45 AM PT — falsify the Candy census touch (`20261129161018`) after the 2:20 AM prune.
3. **Mon 12-07** `trig_01Q3udMHJhNQERDYAyGVMhJz` 9:30 AM PT — DELETE `atlas-ownership-stage` from `pipeline_zero_yield_suppressions` (`20261129052046`).
4. **Tue 12-01 11:55 PM PT** — job 966 `rpc-weekly-tame-cover-reindex` first run; next morning check pgstatindex density ≥~80% and no `_ccnew` index left behind.

## Failed / blocked / reverted
None.

---
*Metrics: `docs/overnight/metrics-latest.json`. Ledger: `docs/overnight/ledger.md`.*

## Correction — 2026-11-30 5:10 AM PT (Claude Code cloud, the Ballerz-art thread)

Queued item 1 above is **not new**: Vercel's error group `ipfs-media: another gateway answered first` was first seen **2026-09-05** (count 4 in the last 7 days, the same rate as before), so it predates `27d723393`, which did not change the race or its abort. Its Error-level origin is not yet traced (minified stack); the recommended level change is a guess about where it surfaces until that path is found. Detail: docs/reference/brand-auth-proxy.md (end).
