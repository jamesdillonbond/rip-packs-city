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

Rewritten 12-04 ~11:05 AM PT at the end of the same thread (Claude Code cloud). Trevor: "Make decisions on these yourself … work through everything still unresolved … ensure that all scheduled tasks live outside this thread." Every decision is made and listed under "Closed 12-04 late morning" below. What is left is one thing only Trevor can do and reads that have not happened yet. `npm run ops:ready-queue` reads this section.

1. **[P3, Trevor, 0 nights] Attach Supabase to the scheduled task `trig_01QMH8kL4Dh54amwLD3ELQzi`** ("RPC 12-05 morning read of the 12-04 watches", 12-05 5:17 AM PT) in claude.ai → Scheduled tasks. A task created from a cloud session cannot carry connectors in this organization, so without it the task can read only the image-host check's log and render one page. If it stays unattached, the monitor passes read the same watches from the 12-04 steer in `docs/overnight/focus.md`.
2. **[watch, 0 nights] Morning reads on 12-05** (the task above, or the first monitor pass after 8 AM PT): the first daily stored-image-host check (10:41 PM PT 12-04; expect 0 hosts outside the policy, about 493,000 values); `wmc-metadata-selfheal` 2:31 AM PT; `wmc-fmv-stuck-resync` 4:33 AM PT (first run by the real caller since it went per-collection); `candy-wmc-fmv-resync` all `targeted+slice`; Pinnacle derive ticks and `pinnacle-wmc-drift-arm` failures; UFC identity-link `candidates_read_attempts`; the UFC price withdrawal after the 10:45 PM PT recalc; the night's statement-timeout kills against the two nights before. Pass criteria for each are in the focus steer.
3. **[watch, 0 nights] From Fri 12-11: the UFC price-withdrawal rule after a full weekly re-price.** Every current `_silent` row still has no live ask and no sale in 365 days; every priced UFC edition has one or the other. Criteria in the focus steer.
4. **[P3, Claude Code, 0 nights] Move a direct-read board to the snapshot ladder when board-census names it.** Standing rule, no board is named today: the census was green on every 12-04 commit.
5. **[P2, Trevor, 0 nights] Read the Helius dashboard (added 12-04 ~5:25 PM PT).** Since 11:57 AM PT 12-04 Helius answers `429: max usage reached` to all but about one Candy read an hour, so a collector's live Candy wallet read, the twice-daily Candy editions read and the Candy census are all failing. Three numbers settle what to do: the plan's monthly allowance, how much is used, and the day it resets. Our own count is 93,363 census pages from 11-08 to the first refusal, which with the editions read is about 964,000 credits if a page costs 10. If the reset is days away, the choice is a paid plan (spend, your call) or waiting; the census now uses about half what it did (24 h re-walk floor) and stops after two refusals. Detail: the 12-04 5:25 PM PT focus steer.
6. **[P3, Claude Code, 0 nights] `pack-index-mints` is paused, not retired (added 12-04 ~5:25 PM PT).** The other 12-04 afternoon session paused pg_cron job 630 after the Dapper studio-platform host answered `530 / 1033` for 8 hours; this lane is that host's last caller and has written 0 rows since 10-09 by design, so nothing a user sees depends on it. Once, on or after 12-07: `select cron.alter_job(630, active := true)`, read the next `pack-index-mints` row, and pause it again if it is still 530. Still dead then means retire the lane (drop the job, keep the suppression note) and close this item; answering means un-park its watch row too.

## Closed 12-04 late morning (decisions made in-thread, ~10:30 → 11:05 AM PT)

Each line is the decision and what it rests on; the indented quote is the item as it was queued.

- ✅ **Decided: no "under recent sales" comparison for Pinnacle; #203 stands.** Only 4 pins would pass the gate, and the cap's own check on 12-09 is already a scheduled task.
   > 1. **[decision, Trevor, 0 nights] Disney Pinnacle has had no deals anywhere since the 12-02 ask cap.** Copy is fixed; whether to add a labelled "under recent sales" comparison is yours. Sizing in that handoff, item 1.
- ✅ **Decided: Golazos and Pinnacle stay off, UFC Strike stays on.** Golazos: 403 sales in 90 days on 14 days, 3 edition-days with 5 or more sales, 0 concentration-buy candidates. Pinnacle: 0 rows in `sales`, and a pin is not an `editions` row. UFC: the detectors read `sales`, which holds its Aptos sales, and the market reopened 11-26. The numbers and the condition to re-open are in `lib/insider/detector-collections.ts`.
   > 2. **[decision, Trevor, 0 nights] Insider Signals for Pinnacle and Golazos.** Neither has a panel because nothing computes signals for them; turning one on is one line in `lib/insider/detector-collections.ts` after checking the detectors read that collection correctly. Also yours: the cron still runs the detectors on UFC's closed Flow venue every hour.
- ✅ **Decided and shipped 12-04 10:43 AM PT: a UFC edition with no live single ask and no sale in 365 days publishes no price** (`20261204184349` + `20261204184705`). 29 editions withdrawn, $13,717 of a $20,567 catalog sum; the 435 with a live ask and the 118 sold inside a year are untouched. A day count on the whole collection was rejected: UFC clears about one sale a month, so silence is its normal state. Ledger 10:44 AM PT.
   > 3. **[decision, Trevor, 0 nights] UFC Strike prices during a silent market.** No UFC sale since 10-22; prices still publish from old sales. A sales-silence ceiling needs a threshold from you.
- ✅ **Decided: binding pacing rules, written into `docs/reference/autonomous-tasks.md` and pointed to from `CLAUDE.md`.** Settled by a measurement at 10:56 AM PT: every deploy empties the page cache (14 of 14 pages HIT before, MISS after), so a push makes every page's next request a fresh render. One code push an hour, no sweep within 30 minutes of a deploy, kill count read before each push.
   > 4. **[P2, Trevor, 0 nights] Decide how an unattended session should pace its own load.** The 12-04 autonomous session saw 7 statement-timeout kills in its window against 0 and 1 on the two nights before; three overlap one of its 12 production builds and two its one heavy read. Over six nights that is not unusual (the night starting 11-28 had 27 failed pg_cron runs with no build); only its 3 and 4 AM hours stand out. Sized afterwards: a build's own prerender is about 49 database-reading pages inside 14 s, which is small, so the page sweeps run against minutes-old deployments are the first thing to pace. Numbers and the proposed rules: `docs/handoff-2026-12-04-autonomous-session.md` (first bullet under "Failed / blocked", queue item 13).
- ✅ **Rule kept, moved to the 12-05 read:** apply the `statement_timeout` line only if `candidates_read_attempts` settles at 3–4.
   > 5. **[P3, attended Claude Code, 0 nights] UFC identity-link candidates read, durable half.** Read 12-04 ~8:05 AM PT: 2 runs in 48 h, both ok, 1 attempt on the last. Apply the `statement_timeout` line only if `extra.candidates_read_attempts` settles at 3–4.
- ✅ **Moved to the 12-05 read** (queue item 2).
   > 6. **[watch, 0 nights] `wmc-metadata-selfheal`** was killed at 120 s on 12-04 2:31 AM PT, its first failure in 10 days. Read the 12-05 2:31 AM PT run; a second failure is worth a look.
- ✅ **Moved to the 12-05 read** (queue item 2).
   > 8. **[watch, 0 nights] First daily run of the stored-image-host check** (`/api/cron/data-integrity`, ~10:41 PM PT 12-04). Expect `stats.stored_media_hosts_outside_policy: 0` and `stats.stored_media_values_inspected` near 493,000; `null` means the census missed its 6 s bound.
- ✅ **Decided: leave both as they are.** Re-read in code: the Golazos Sniper panel is `/api/relative-deals`, headed "DEALS BASED ON TIER MEDIAN PRICING (LIMITED SALES DATA)". It compares an ask with its tier median and shows no FMV, so no confidence rule applies; the Overview compares an ask with a sales-backed FMV. The queued note ("also lists LOW-confidence prices") was wrong and is corrected in `key-files-and-honesty.md`.
   > 9. **[note, Trevor, 0 nights] Golazos: the Sniper tab also lists LOW-confidence prices, the Overview deals panel does not.** Both are empty today. Say if you want them on one rule.
- ✅ **Atlas half fixed at the writer by another session, 12-04 10:58 AM PT** (`20261204185309`: the import keeps only an https:// image URL). The one `pinnacle_editions` row is left: its only reader keeps http values.
   > 10. **[P4, any, 0 nights] Placeholder text stored as image URLs** (10 `atlas_pack_market` rows, 1 `pinnacle_editions` row). No page shows a broken image from them; cleaning them is a data write, held for your confirmation.
- ✅ **Moved to the 12-05 read** (queue item 2). The Candy half already ran clean five times by 10:18 AM PT.
   > 11. **[watch, 0 nights] Two first runs by the real caller.** `wmc-fmv-stuck-resync` per-collection (12-05 4:33 AM PT): expect `ok` and no 600 s kill. `candy-wmc-fmv-resync` after its change: every run should log `extra.mode = 'targeted+slice'` with a `slot`.
- ✅ **Also decided: the Pinnacle derive drift arm is not chunked** (inbox `2026-12-04T1715Z`, filed by the one-shot pass at 9:15 AM PT about the 1:37 AM kill). `20261204145649` (6:56 AM PT) was written for that kill: a kill in the drift arm now costs that slot for 24 hours and is recorded as a failed `pinnacle-wmc-drift-arm` run. 4 of 4 ticks ok since, 0 drift-arm failures, backlog 0. Chunk it only if that pipeline logs more than 2 failures in 7 days.

## Closed 12-04 morning (attended follow-up)

- ✅ **Applied 12-04 6:55 AM PT** (`20261204145558`). Ledger 6:59 AM PT.
   > **[P3, Claude Code / attended, 1 night] Apply the staged player Top Sales prune** (`docs/proposals/player-top-sales-threshold-prune-STAGED-MIGRATION.sql`, runbook in its header; drops `scratch_gpts_20261204`). Not auto-shipped: it replaces a live RPC and its apply needs operator confirmation.
- ✅ **Closed 12-04 ~1:45 AM PT** (traced, no change).
   > **[watch] DB size +2 %/day two days running** (62.1 → 63.6 → 64.9 GB). No disk arm fired; worth one attended look at which relations grew if it continues.
   >    ✅ Traced 12-04 ~1:45 AM PT by the autonomous session: two sawteeth (the daily `net._http_response` rebuild at 1:16 AM PT and the weekly wallet-index rebuild), net growth ~0.2–0.5 GB/day. Written into `docs/reference/database.md`. Closed.
- ✅ **Applied 12-04 6:56 AM PT** (`20261204145620`). Its next run is 12-05 4:33 AM PT.
   > **[P2, Claude Code / attended, 0 nights] Apply the staged `wmc-fmv-stuck-resync` fix** (`docs/proposals/wmc-fmv-stuck-resync-per-collection-STAGED-MIGRATION.sql`, runbook in its header). The daily run was killed at 600 s on 12-04 4:33 AM PT and kept nothing; read the 12-05 run first.
- ✅ **Applied 12-04 6:56 AM PT** (`20261204145649`).
   > **[P2, Claude Code / attended, 0 nights] Apply the staged Pinnacle derive fix** (`docs/proposals/derive-pinnacle-wmc-drift-arm-kill-STAGED-MIGRATION.sql`, runbook in its header). A kill inside the drift arm rolled back the whole call at 1:37 AM PT; the staged function keeps the rows already named and records the miss. Proven on local Postgres; not applied (the session could not answer the operator confirmation). The caller's re-send carries the lane meanwhile (4:37 AM PT took 2 attempts, 5:37 AM PT took 1).
- ✅ **Shipped 12-04** (code only): the bound follows the runner's page list (80 h today) and a board-level notice covers a dark runner. Detail in the autonomous-session handoff.
   > **[P3, Trevor, 0 nights] Panini packs: 219 of 390 show "stats last refreshed more than 24 h ago", by construction** (60 pack pages a run, ~56 h for a full pass, 24 h threshold). Raise the per-run cap or the threshold.
- ✅ **Shipped 12-04:** the page returns an empty prerender list of its own; the helper is gone.
   > **[P3, Trevor / Claude Code, 0 nights] `/analytics/sets/[set_id]` prerenders 0 set pages though its comment says the top 100** (Next passes `{ params }` into the re-exported function's `db` parameter; its `catch` returns `[]`). Readers are unaffected. Fix or delete: that handoff's item 15.

## Failed / blocked / reverted
- Lock / FREEZE (mount copy) / stranded-output sweep skipped: no laptop folders connected to this session. No reverts.
