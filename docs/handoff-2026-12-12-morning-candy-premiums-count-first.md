# Handoff 2026-12-12 morning — Candy Printing Premiums counts first; queue sweep

Claude Code cloud session, 7:30–8:50 AM PT 12-12 (Trevor: "Do everything you can"). Follows `docs/handoff-2026-12-11-afternoon-rwfc-holder-steps.md` and the 12-12 overnight pass.

## Shipped

1. **Scratch tables dropped (7:34 AM PT).** `audit_20261211_pgss_snap_a/_b/_c` — `pg_tables` shows 0 left. Closes the cleanup line in the 12-11 afternoon handoff.
2. **Candy Printing Premiums counts a set's editions before reading them** (overnight queue item 13). `lib/candy/printing-premiums-server.ts`: a `head: true` exact count with the same filters runs first; over `MAX_EDITIONS` (600) the section is skipped without the capped read, so `fetchAllPaged` no longer logs `hit maxPages=1; result is partial` as an error on every large set page (20 lines from 12 users overnight, the top Vercel error group). A failed or missing count is `{ ok: false }`, never 0. Cost measured on the largest Candy set (4,996 editions): 774 buffers, ~6 ms. Tests: 2 new cases in `__tests__/candy-printing-premiums.test.tsx`, each red against a planted defect (count gate removed; `typeof count` check removed).

**Landed:** pushed 8:47 AM PT as `0fb3ad2bd` (held from 7:59 AM PT for the one-code-push-an-hour rule; 0 timeout kills 7:30–8:47 AM PT). Deploy `dpl_2wjuvP3Kzy967eFA2pVwdYMFXxog` READY 8:48 AM PT. Rendered-DOM check 8:49 AM PT: `/candy-mlb/set/2022-leadoff-icons`, `the-bat-cowl-collection` and `palm-garden-inklings` all render with their content, no Printing Premiums section (by design over 600 editions) and no "couldn't load"; 0 `candy-printing-premiums` log lines since the deploy. The daytime monitor's 8:33 AM PT filing (code not on main) is marked RESOLVED. The evening task reads the error group over the day.

## Checked, no action

- **`rpc-topshot-unsold-parallel-comps` (overnight item 11):** the 6:53 AM PT 12-12 run succeeded in 30 s. The 6:53 PM PT 12-11 timeout was one run, not two in a row — **closed**. `rpc-topshot-unsold-tier-comps`: 6 of 6 ok in 30 h.
- **Plain-object rejection on `/nba-top-shot/collection` (item 6):** `usage_events.client_error` has 0 rows in 72 h; newest is 1:37 AM PT 12-08. The beacon is still mounted (`components/telemetry/ClientErrorBeacon.tsx`, `app/error.tsx`, `app/global-error.tsx`). No positive control was run (it would write a fake error row to production).
- **Candy census REUSE port (item 7):** already shipped 10:43 AM PT 12-11 (ledger), and the 8:10 PM PT 12-11 run passes every line of focus steer 18: `hydrated_reused` 265, `hydrated_fetched` 0, `unhydrated_skipped` 0, `serials_distinct` 52,572 (unchanged), 32 `ball24:` editions, 0 without a thumbnail, 470 s. **Close it.**

- **Vercel errors, 12 h to 7:58 AM PT:** the Candy partial-read group is 38 lines from 30 users (the fix above). `get_panini_product_first_sale` "not in the schema cache" on `/[collection]/product/[slug]` (2 lines, 7:38–7:42 AM PT) is the window between `5ca046e87` dropping the function and its deploy `d96c3c5af` going READY at 7:44 AM PT; the caller is gone from the tree, so it stops on its own. The rest are single old-pattern lines (ipfs-media race, one edition `market_bundle` and one `panini_deal_board_all` timeout, one `pack_lifecycle` 5 s read).

## Queued for Trevor / Claude Code

1. **[watch, any session, 1 night] `candy-editions-ingest` 5:10 PM PT 12-12.** The 5:10 PM PT 12-11 run was killed at Vercel's 800 s limit (heartbeat row only; `Task timed out after 800 seconds` at 5:24:09 PM PT). Two `wmc upsert err: canceling statement due to lock timeout` lines at 5:21:30 and 5:23:04 PM PT both fall inside jobid 303's 5:17:01–5:23:07 PM run, on the 12-11 2:23 PM body that made 303 run ~6 min back to back (fixed 10:19 PM PT, `20261212061946`). Fits 303 holding the wmc row locks; not proven. Pass: today's 5:10 PM PT run writes its `candy-editions-ingest` row with `ok=true` and no lock-timeout lines. Two killed 5:10 PM runs in a row is the finding.
2. **[watch, 1 night] jobid 303 durations 12-12 4–8 PM PT under ~160 s** (carried from the overnight handoff item 12; the same window decides item 1).

### Evening read, 8:30 PM PT 12-12 — items 1 and 2 closed

- **Item 2 — ✅ closed (PASS).** jobid 303, 4–8 PM PT 12-12: 24 runs, **avg 89 s**, max 379 s (budget-exhaust runs, as before), against an avg of 254 s on 12-11 and 73–83 s on 12-09/12-10. No regression, so no revert of `20261212061946`. One run failed: 4:17 PM PT, `deadlock detected`. It is one in 24; not a level.
- **`refresh_wmc_fmv_changed` 4–8 PM PT:** 48 ok of 49, **0 statement timeouts**, max 26.5 s. The one non-ok run is 4:18 PM PT, `lock timeout`, the same minute as 303's deadlock.
- **Item 1 — ✅ closed (PASS, one caveat fixed).** The 5:10 PM PT `candy-editions-ingest` run completed: `ok=true`, 519 s (well under 800 s), 57,726 assets, 0 write errors, 0 `wmc_lock_retries`, plus its heartbeat row. No kill; the 12-11 kill was not repeated. One `lock timeout` line in its window (5:19:28 PM PT): `wmc metadata denorm err` — the post-walk `backfill_wmc_metadata_from_editions` fill, not the wmc upsert. **That error was console-only, so the run's row read clean.** Fixed below (code, pending push): the census now records it in `extra.wmc_denorm_error`, and the per-wallet refresh records it in `denorm_error`. Neither fails the run, the same treatment as `escrow_remap_error`: the RPC only fills NULLs and re-runs on every census. While pinning it, `__tests__/api-ingest-candy-editions.test.ts` turned out to have no `CANDY_MLB_UUID` on its normalize mock. The denorm THREW in every test there, and the old catch swallowed it without a trace — that is the defect, shown in the test suite itself.
- **Carried — [P2, Trevor, 1 night] Top Shot listings feeder silent since 2:13 PM PT.** `topshot-active-listings-ingest` missed its 5:13 and 8:13 PM PT runs (read 8:35 PM PT). It runs from the laptop's Task Scheduler, so the laptop is likely asleep or off; nothing in the cloud can restart it. Effect: the underpriced-serials listings age past 6 h, and the board's empty state stays dated 2:18 PM PT.

## Stuck-resync (job 617) — chunked with a cursor (12:54 PM PT 12-12)

- **Problem:** `resync_stuck_wmc_fmv` was killed at 600 s two days running. On 12-12 the Top Shot leg took 599 s, kept 0 rows, and 5 collections were never reached. On 12-11 it was killed in candy_mlb.
- **Shipped:** migration `20261212205425_audit_20261212_stuck_wmc_fmv_resync_chunks_with_cursor` (commits `51ba4cd61` ledger, `88fd59309` code). It walks 500-edition chunks in `editions.id` order, with one block per chunk. Before each chunk it stops if past the budget: 450 s under 600 s. It resumes from `wmc_fmv_resync_cursor`. Live md5 matches the file. anon and authenticated cannot EXECUTE. The table has RLS on and no grants. CI is green.
- **Watch:** 4:33 AM PT 12-13 (a scheduled check-in at 5:30 AM PT reads it). Pass means ok=true, duration ≲ 460 s, and either `stopped_in` plus a cursor row or `not_reached` = [].

## Two All Day boards onto the snapshot ladder (2:12 PM PT 12-12)

- **Version premiums:** `/insights/allday-version-premiums` read was 3.5 s mean and 15.9 s worst, not the ~150 ms its header claimed. It overran the 8 s budget at 11:28 AM PT.
- **Set squeeze:** `/insights/allday-set-squeeze` overran twice in 7 days.
- **Shipped:** both now read `readBoardOrLive` under their own keys (commit `4e18afd76`; CI green, board-census included).
- **Verified:** the warm at 2:22 PM PT wrote both snapshots (100 and 55 rows) with `warmed` 16, ok. The 17th board, panini-boards, warms hourly. Both live pages render with no degraded notice.

## Solana single-asset chain reads paced and retried (pending push, 3:12 PM PT window)

- **Problem:** `fetchCoreAsset` and `fetchCoreAssetsById` had no pacing and no 429 retry. Two Candy wallet runs failed on 12-12 on one public-RPC 429.
- **Fix:** see the ledger entry.

## Three Top Shot boards on the board-cache ladder (pushed 5:09 PM PT, deployed 5:10 PM PT)

- `/insights/rookie-board`, `/insights/serial-premiums` and `/insights/underpriced-serials` now read `readBoardOrLive` under the keys `rookie-edition-board`, `serial-premiums` and `underpriced-serials`. Each had overrun the 8 s live budget once in the week to 12-12. Commit `bc0e8ab1e`; ledger entry dated 4:46 PM PT.
- First warm, 5:22 PM PT: `refresh-insights-cache` ok, 19 warmed. Snapshots: rookie-edition-board 885 rows, serial-premiums 100, underpriced-serials **0**.
- **The 0 is real, not a failed read:** the view itself returns 0 rows. Of 117 active headline listings (#1 or last mint), 108 carry a serial estimate, and every one asks ≥ 1.5× that estimate (median 16×). The page dates that empty board with `listingsSeenAt` (2:18 PM PT, from the 2:13 PM PT `topshot-active-listings` run). ⚠ The 5:13 PM PT listings run had not logged by 5:28 PM PT (every 3 h: 2:13, 11:13, 8:13 …). The 8:45 PM PT check should confirm the laptop feeder ran.
- CI: everything green on `bc0e8ab1e` except **Component coverage — merge + coverage ratchet**, which fails at statements 90.84 % < 90.85 %. That was ALREADY red, at the same number, on `574f1ba97` and `392536e2d` (another session's trophy-challenge commits), and this change touches no measured component. It belongs to that session; not fixed here, to avoid colliding with its live work.

## Evening verdict, 8:45 PM PT 12-12 — all three watches PASS

1. **Candy single-asset chain reads (`3a784f2ac`): ✅ PASS.** No `chain getAccountInfo/getMultipleAccounts HTTP 429` error since 3:15 PM PT (2 earlier on 12-12). `candy-wallet-refresh` 4 of 4 ok since 3:15 PM PT, against 11 of 13 before.
2. **All Day board ladders (`4e18afd76`): ✅ PASS.** No `initial fetch` lines in production logs since 2:15 PM PT. Snapshots at 8:37 PM PT (8 min old): allday-set-squeeze 100 rows, allday-version-premiums 56.
3. **Top Shot board ladders (`bc0e8ab1e`): ✅ PASS.** Every `refresh-insights-cache` run since deploy is ok: 19 warmed (20 at 7:52 PM PT, the hourly Panini board's turn). Snapshots at 8:37 PM PT: rookie-edition-board 885, serial-premiums 100, underpriced-serials 0 (a real empty, above). All five pages render with no "could not be loaded", dated 8:37 PM PT, the snapshot's own time.

## Overnight queue items closed by this session (read 9:15 PM PT 12-12)

- **Overnight item 13 (Candy Printing Premiums logs its designed skip as an error): ✅ closed.** Shipped 12-12 as `0fb3ad2bd` (`lib/candy/printing-premiums-server.ts` counts a set's editions first and skips above `MAX_EDITIONS` before the paged read). The ready-queue reporter keeps listing it because no ledger heading names it in its words.
- **Overnight item 7 (port the census REUSE path to `candy-editions-ingest`): ✅ closed in the narrower shape shipped 12-10** (the seen-unchanged path; see `docs/handoff-2026-12-10-cowork-night-audit-pass.md` line 166). Measured on the 5:10 PM PT 12-12 run: `hydrated_fetched` 0, `hydrated_reused` 265, `unhydrated_skipped` 0, `das_refusals` 0. The ~266 metadata-less Team Ball cards are no longer re-fetched, which was the item's whole cost. The full resolver extraction is not needed for that; re-open only if the failure-rate alarm returns.
- **`daily-portfolio-snapshot` (in the 8:30 PM PT monitor's "known" list): no action.** The one primary timeout in 72 h (11:01 PM PT 12-10) was recovered by the 3:17 AM PT retry, which wrote all 66 wallets. That is the designed redundancy working.
- **Overnight item 10 (UFC "Hype" editions have no series): ✅ already closed 12-10, 4:23 PM PT** — migration `20261210234339` + `b69fb3b`, with one "Hype" bar read from the Aptos trait (`docs/handoff-2026-12-09-cowork-evening-autonomous-pass.md` line 72). The 12-10 night pass then re-carried it as "Trevor's call"; it is not.
- **Overnight item 11 (`rpc-topshot-unsold-parallel-comps` after the 6:53 PM PT 12-11 timeout): ✅ closed.** 6:53 AM PT 12-12 succeeded (30 s) and 6:53 PM PT 12-12 succeeded (28 s). One timeout, not two in a row.
- **Overnight items 3, 5, 9 (watches): nothing to file.** `rpc-topshot-unsold-tier-comps` had 7 runs in 40 h, all succeeded (6–21 s). `candy-tier-median-fmv` and `rpc-saved-wallet-acquisition-fill`: no failed run in the 40 h to 9:20 PM PT 12-12.

## Catch-up sweep, 11:10–11:25 PM PT 12-12 (Claude Code, laptop) — every carried item read

- **Top Shot listings feeder: ✅ closed — ⚠ CORRECTED 11:45 PM PT: NOT sleep.** The laptop log shows the 5:13 and 8:13 PM PT runs started and died on a `topshot_serial_board_targets` statement timeout (500) with no `pipeline_runs` row; fixed in code (ledger 11:45 PM PT: retry + a logged failed run). Original line: Task Scheduler (`RPC Deal Board Ingest`) ran again at 11:13 PM PT: `topshot-active-listings-ingest` ok=true, 107 rows, finished 11:18 PM PT, task result 0x0. Nothing broken.
- **12-11 afternoon item 2 (All Day backtest): ✅ closed, PASS.** `fmv_sales_backtest('nfl_all_day', 7)` at 11:14 PM PT: published ALL n 3,131, median ratio **1.221** (was 1.375), median abs err **$0.07** (unchanged); naive last-3 ratio 1.178; HIGH 1.000. Neither act-trigger fired.
- **#266 `get_set_activity`: watch, improving.** Vercel production logs, 24 h to 11:15 PM PT: 1 "degrading to empty" (`/nfl-all-day/set/regal-rookies`, 8:27 PM PT) + 2 revalidate timeouts (stale copy served), against 5/24 h on 12-08 and 9/12 h before that. The degraded render is honest: the set page passes `activityRes.ok` to `TeamActivity`, which shows the could-not-load copy, not "No recent sales." The 12-12 1:17 PM PT task's own read left no record in the docs; this line stands in for it.
- **Inbox `2026-12-13T0135Z` (component coverage red): ✅ self-cleared** — CI green on every commit since `ca117530`; tip `239688e3c` green. **Item 2 there (Scarcity board one census failure, 4:32 PM PT): no action** — `allday_scarcity_board` LIMIT 100 is 17 ms / 2,023 buffers (all hits), and 12 Smoke runs since passed. Not a ladder candidate on that evidence.
- **Inbox `2026-12-13T0435Z` (public_board_slow_count 2, evening IO spell): open, decided by the ~3:28 AM PT quiet sweep** as the filing says. DNS-timeout cluster was 0 after 8 PM PT.
- **Job 886:** 68 ok / 0 failed since the 2:41 AM PT 12-10 failure; closes itself at 72 clean (~3 AM PT 12-13).
- **Panini Linked Walk** last result 0x1 at 9:20 PM PT, but `panini-collector-walk` wrote ok rows for every user 9:25–9:38 PM PT — the exit code is not data loss.
- **Stranded output committed:** the 12-09 flow-ecosystem-watch entry (`docs/overnight/flow-ecosystem-watch.md`), uncommitted in the laptop tree.
- **Still open, all dated and owned:** Candy Sunday prune 2:20 AM PT 12-13 (Cowork); job 617 stuck-resync 4:33 AM PT 12-13 (scheduled 5:30 AM PT check-in); `/nba-top-shot/collection` plain-object rejection (beacon 0 rows in 72 h); Candy Market cold read (only on a visitor's error).

## Morning read, 5:30 AM PT 12-13

1. **First chunked stuck-resync run (job 617, 4:33 AM PT): ✅ PASS.** `ok=true`, 452 s (under the ~460 s bound; the old body was killed at 600 s). 71 chunks, `failed_in` null, `not_reached` [], `stopped_in` Top Shot with a cursor row (`after_edition_id 530726d9…`, written 4:40 AM PT), so the next run resumes there. Fixed 3,990 rows: All Day 1,994, Top Shot 1,995, Golazos 1. ⚠ **Lead, not a finding:** Candy took 179 s of the 452 s and fixed **0** rows, and UFC 0 ms. If the next runs repeat that, Candy's stuck-row probe is the budget to cut, since it would give Top Shot ~40 % more time. Read two more runs before acting.
2. **Candy census `extra.wmc_denorm_error`: not readable yet. My scheduling error, not a failure.** `candy-editions-ingest` runs at `10 1,4 * * *` UTC, which is **5:10 and 8:10 PM PT only**; there is no 5:10 AM run. Both 12-12 runs (5:10 and 8:10 PM PT) predate the 9:46 PM PT deploy. The first run carrying the field is 5:10 PM PT 12-13; a scheduled task reads it at 5:35 PM PT.
3. **Overnight item 6 (`candy_offer_spread_board` over budget?): ✅ closed.** On the 3:28 AM PT quiet sweep (`public_board_liveness_state`) it read **1,988 ms** (2,602 rows), under its 3,000 ms budget. The 3,490 ms evening read was load, not the view. No re-baseline.
4. **`v_topshot_parallel_premiums` on the same quiet sweep: 9,909 ms (5,515 rows), over its 9,100 ms max.** No user effect: `/insights/parallel-premiums` reads the `parallel-premiums` snapshot, not the view. A re-baseline candidate for whoever next touches the liveness budgets, not a fix.
5. **Top Shot listings feeder: ✅ resumed after the 11:45 PM PT fix.** `topshot-active-listings-ingest` ok at 2:13 AM and 5:13 AM PT 12-13. This closes last night's P2.

### Stuck-resync Candy lead, measured 7:15 AM PT 12-13 (read-only; nothing shipped)

- **Correction to item 1:** the 0 ms collection is **Disney Pinnacle**, not UFC. UFC took 9.3 s. Pinnacle has **0 rows in `editions`** (pins live in `pinnacle_catalog`; see CLAUDE.md "Disney Pinnacle grain"), so its leg is empty by construction.
- **Candy's 0 fixed is correct, not a bug.** It holds 21,593 editions, of which 3,242 have an FMV, and 653,739 wallet rows join to an FMV edition. Only 3,473 rows (9 editions) differ and are older than 6 h. For 8 of those 9, the latest snapshot ≠ `edition_fmv_current`, so the stability guard correctly skips them. The ninth is 1 edition, likely SKIP LOCKED or aged in after the run.
- **Where the 179 s goes:** one 500-edition Candy chunk is 5.5 s and 13.6k buffers. 62 FMV editions → 9.2k wallet rows are heap-read by `idx_wmc_coll_ek_serial_cover` just to compare `fmv_usd`/`fmv_confidence`, and 4.9 s of that is cold IO. It is about 44 chunks × ~4 s. The cost is reading in-sync rows; the plan is already the right shape.
- **Lever, not shipped:** an index on `wallet_moments_cache (collection_id, edition_key) INCLUDE (fmv_usd, fmv_confidence)` would make the compare index-only, but `relallvisible` decides whether it helps. Alternatively, skip Candy editions whose `edition_fmv_current.computed_at` has not moved since the last full pass. Both are measured decisions on a 5.7M-row table, so not this morning. Re-read job 617 on 12-14 and 12-15 first, as planned: Top Shot is the leg that runs out of budget (`stopped_in`), so the question is whether the cursor finishes it across runs without any change.

### Carried item 3 (first Sunday prune under the Candy proof rule): read 7:00 AM PT 12-13 → fixed

- **Candy proof rule: held.** 0 Candy rows were candidates.
- **But job 199 (`rpc-weekly-wmc-prune`, 2:20 AM PT) was killed at its 600 s statement_timeout.** It runs as one transaction, so the kill rolled back every delete and wrote no `pipeline_runs` row. Candidates were ~962k rows: Top Shot 783k / 517 wallets, All Day 161k / 290, Pinnacle 11k, Golazos 4k, UFC 2k. Earlier runs: 12-06 217k in 76 s; 11-29 1.28M in 97 s. Why this run was ~10× slower is not measured; pg_stat_statements holds no row for the nested DELETE. The 2:26–2:49 AM PT cluster of statement and budget timeouts on other lanes sits inside its 10-minute window.
- **Fixed: migration `20261213150628`** (ledger 7:08 AM PT). The run now stops before the next wallet at 450 s, keeps what it deleted, and logs `stopped_early` and `wallets_not_reached`. The backlog waits for Sun 12-20 2:20 AM PT; these are stale cache rows of unsaved, unseeded wallets, so a week's delay costs nothing visible. Scheduled read: 7:45 AM PT 12-20 (`trig_01NxbmUQqRK8J9Qn2uLc7kk6`). If that run stops early, size the delete rate before adding a second weekly slot.

### Sweep 7:15–7:30 AM PT 12-13: two more lanes fixed, and what the killed prune took with it

- **Shipped (ledger 7:19 and 7:23 AM PT):**
  - `pinnacle_metadata_discovery` now has a 55 s ceiling (`20261213151903`). Before it, 7 of 72 hourly ticks died at service_role's 30 s.
  - `rpc-sold-pack-opener-names` now runs every 3 h (`20261213152206`). Each run cost 49 s and 226k buffers to find 0 candidates. The next run is at 10:17 AM PT; check that it logs ok.
- **The 2:20 AM PT prune kill had knock-on damage.** Inside its 10 minutes:
  - `rpc-topshot-moment-id-editions` (job 968, 2:23 AM PT) was also killed at 600 s. Its last 3 days ran 183–224 s.
  - `rpc-ccm-step2` (job 4, 2:35 AM PT) was killed at 300 s. Its last 3 days ran 64–114 s.
  - 24 `/api/panini-collection` reads hit the 25 s budget between 2:24 and 4:14 AM PT, 10 of them in one 2:52 AM PT burst. Those were collectors seeing "This collection is unavailable right now."
  - The `get_set_activity` / team-squeeze revalidate timeouts in the same window.

  This is correlation by clock, not a measured cause. Both daily jobs run again tomorrow on their normal schedules. If the 12-20 prune (now capped at 450 s) still overlaps failures at 2:23 / 2:35 AM PT, move job 199 to a quieter Sunday slot rather than raising anyone's timeout.
- **Looked at and left:** `lock-check-batch` (5 of 144 Top Shot reads killed at its 120 s function cap, all in IO spells; the query is already index-ordered and tuned, see its 11-28 comment). `atlas-pack-market` page failures and `wallet-backfill-allday` "atlas no response" are upstream.

### Overnight item 4 (`/nba-top-shot/collection` plain-object rejection) — evidence read 7:15 AM PT 12-13 (Claude Code, laptop)

- **The new 4:45 AM PT row is browser noise, not our code:** iPhone CriOS, message `Na`, stack frames at `/insights/tc-report:508:420` and `:203:221` — that page is 248 lines and lines 203–204 are CSS, so the frames belong to a script the browser injected (WebKit attributes those to the document URL).
- **Every real-visitor row on that page in 7 days is ONE session** (`6248db1d…`, desktop Chrome, width 2327): the 12-07 `[object Object]` rejection and a 12-12 11:23 AM PT React #418 (`args[]=HTML`).
- **Probe, production, anonymous:** `/nba-top-shot/collection?wallet=0xbd94cade097e50ac` in Playwright (installed Chrome, 2327 px) under America/Los_Angeles en-US, Europe/Berlin de-DE, Asia/Tokyo ja-JP and UTC en-GB, console + `pageerror` + `unhandledrejection` hooked before load, 15 s each: **clean on all four.** The signed-in render was not reachable.
- Verdict: no fix without a second session reproducing it; keep as a watch, not a P3 to work.
- **Also 7:30 AM PT:** Panini `?username=` crawler reads — ledger entry (robots.txt).

### 7:45 AM PT follow-ups

- **Correction to the 7:30 AM PT note:** a parallel session (ledger 7:30 AM PT, `e1de9dd0c`) traced the 2:24–4:14 AM PT `/api/panini-collection` timeouts to crawlers fetching whale `?username=` pages, and fixed it in robots.txt. That attribution is measured; my "inside the prune window" was clock correlation only. The two daily jobs killed at 2:23 / 2:35 AM PT still sit inside the prune window, and that also remains unproven.
- **`refresh-insights-cache` after the three new Top Shot boards (5:10 PM PT 12-12):** p50 13.4 s vs 13.9 s before and p90 28.9 s vs 27.0 s, 0 failed in 36 h. No cost. Its one 60.6 s run (2:52 AM PT) is the "Task timed out after 60 seconds" in Vercel's 300 s error group; there was also a 60.0 s max before the change.
- **Sweep, clean:** `detect_stalled_pipelines` [], `check_zero_yield_lanes` 0 of 511, secdef anon violations 0, `check_when_others_timeout_blind` 0. Pipeline alerts are info only (Atlas 403 base rate, "no nft" designed outcomes).

### 8:30 AM PT sweep (12-13)

- **Ready-queue item 6 closed:** `candy_offer_spread_board` read 1,988 ms on the 3:28 AM PT quiet sweep (budget 3,000). Its evening reads swing 3.5–8 s; the quiet ones stay low. No change.
- **Ready-queue item 3 (Sunday prune) already handled:** job 199 timed out at 600 s at 2:20 AM PT; a parallel session shipped the budgeted per-wallet loop at 7:08 AM PT (`20261213150628`). Next run: Sun 12-20 2:20 AM PT.
- **`candy-wallet-refresh` 4/11 "failed" on 12-13 is not data loss:** all four were large wallets that hit the 30 s budget in the 2:26–2:49 AM PT prune window, and each finished `complete:true` in its `wallet-backfill-candy` background walk within ~2 min. The other two failures in 4 d were DAS + chain-fallback 429s, which report honestly.
- **Shipped (`7ad4533f2`): a mega-wallet backfill no longer dies at 800 s.** 12-12 12:42 PM PT, 0x3b56…9946 (39,826 Pinnacle pins) was killed with no COMPLETE row; 23,374/39,826 cached; any re-dispatch would have re-read that head and died again. Now a fresh pass skips the cached head, and the parent sizes round trips to its own budget. Re-dispatched 8:30 AM PT as a live check (see ledger).
- **Runtime errors, 24 h:** nothing new with volume. `ipfs-media: another gateway answered first` (52) is the documented benign emitter, with a do-not-fix-without-a-repro note in the route. The `get_set_activity` timeouts all fall between 2:30 and 4:54 AM PT (prune and crawlers), none since.
- **8:52 AM PT follow-up, open (P3, Claude Code):** a 40k-pin Pinnacle whale (0x3b56…9946) cannot finish in one orchestrator run. Its ids walk at 62 per Cadence call (~7,700 per 280 s), and `getIDs()` order reshuffles between passes, so the 12-13 skip-ahead only skipped 223. The lever is a details read by **explicit id list** for the uncached ids (new Cadence script; MCP-verify mainnet source; `check-inline-scripts` guard). Today's run now reports it honestly as not complete (ledger 8:52 AM PT). Its wmc stays at ~59%+ until then. One wallet, unowned, so low urgency.

### 10:25 AM PT scheduled check (`trig_01DaqnfPbvtPCVRYh4ufQbHu`): both PASS

- **`sold-pack-opener-names`:** the first run on the 3 h schedule went at 10:17 AM PT (ok, 31 ms, 0 asked). The username lane was already busy, so it skipped by design. Nothing ran at 8:17 or 9:17.
- **`pinnacle-metadata-backfill`:** 4 runs since the 7:19 AM PT ceiling (7:22, 8:22, 9:22, 10:22), all ok, 0 discovery timeouts. The 7:22 AM PT run took 27.3 s, which would have been 2.7 s from the old 30 s cap.
- **Also 10:36 AM PT:** the stale cross-collection set-overlap table was refreshed by a one-shot (ledger; inbox `2026-12-13T1635Z` update).

### 5:35 PM PT scheduled check (`trig_01EuioZAY6rtvbTqgY27yjCc`): census field PASS, and it surfaced a real timeout

- **The 5:10 PM PT 12-13 `candy-editions-ingest` run:** ok, 519 s, and `extra ? 'wmc_denorm_error'` is true, so the instrument works. **Its value is `"canceling statement due to statement timeout"`.** The collection-wide fill `backfill_wmc_metadata_from_editions(NULL, candy)` hit its 120 s function cap. Before 32e75a0bd that error was swallowed, so how long it has been failing is unknown.
- **Data impact: none measurable.** A 0.5 % sample of Candy wallet rows (7,082 rows, 5:45 PM PT) found 0 rows the fill could fill. Every sampled row has an edition, and every NULL in tier/player/mint/series/team is NULL on the edition too (the 0.5 % sample showed tier NULL 1,410 and series NULL 6,748, none fillable). So the fill is a 120 s scan over ~1.38M rows that finds nothing to fill. Even a plain `count(*)` over Candy's wallet rows did not finish in 58 s at 5:40 PM PT.
- **Lever (not shipped; route plus RPC work for a daytime session):** scope the census's fill to the editions this run wrote or changed, which the route already knows, instead of the whole collection. Per-wallet fills (`lib/candy/refresh-wallet.ts`, `denorm_error`) keep covering new holdings. Dropping the collection-wide call outright would also be safe on this evidence. Re-read the 8:10 PM PT run first: a second timeout makes this a standing cost of ~120 s per census, twice a day.

### Close-out, 6:40 PM PT 12-13 (thread archived after this)

- **Candy census fill, diagnosed further.** Nothing else fills Candy's wallet labels collection-wide: `rpc_wmc_selfheal_recent` skips Candy, and `candy_wmc_label_fill_step` unscheduled itself in 11-2026 once it converged. The per-wallet fills in `lib/candy/refresh-wallet.ts` cover new holdings, which is why the sample found nothing to fill. The census call is a safety net that costs 120 s whenever the ~700k never-fillable rows in `idx_wmc_metadata_fillable` are cold. The 12-12 5:10 PM and 8:10 PM PT runs logged no error, so it is intermittent so far. **Not shipped tonight**: the fix is a new RPC plus pin plus route change plus test, and it should not go out half-tested before archive. The verdict and, if warranted, the fix are owned by standalone task `trig_011o14T7h3ftGMNdSqk4d1wj` (8:45 PM PT 12-13).
- **Scheduled tasks moved out of this thread:** the two `send_later` reminders (`trig_016cLXHviCiTL85VEK4duA3Q`, `trig_01NxbmUQqRK8J9Qn2uLc7kk6`) are deleted. They are replaced by fresh-session tasks `trig_011o14T7h3ftGMNdSqk4d1wj` (census verdict, 8:45 PM PT 12-13), `trig_01YS2EonAUgV82DRFiCsFrvo` (jobs 968/4 falsifiers, 7:47 AM PT 12-14) and `trig_01UsyhfGhqJSKQYjwrVDtt7e` (budgeted prune read, 7:45 AM PT 12-20). ⚠ They carry no connectors (cloud Claude Code cannot attach them in this org), so Trevor adds Supabase + Vercel at claude.ai/code/routines/<id>. The same reads are also a `focus.md` steer (12-13 ~6:40 PM PT) as a backstop.

## Queued for Trevor / Claude Code

1. **[P2, Claude Code, 1 night] Scope the Candy census metadata fill.** Add `candy_wmc_fill_moments(p_moment_ids text[])` with the same COALESCE rule, and have `app/api/ingest/candy-editions/route.ts` call it in 1–5k chunks over the moment_ids it wrote. Ship only if 2+ of the last 4 censuses log `wmc_denorm_error`. Owner: `trig_011o14T7h3ftGMNdSqk4d1wj`.
2. **[watch, Claude Code, 1 night] Jobs 968 / 4 on Mon 12-14 2:23 / 2:35 AM PT.** Clean → retire items 1–2 of inbox `2026-12-13T1635Z-…`. Owner: `trig_01YS2EonAUgV82DRFiCsFrvo`.
3. **[watch, any session, 1 night] First budgeted weekly prune, Sun 12-20 2:20 AM PT.** Owner: `trig_01UsyhfGhqJSKQYjwrVDtt7e`.
4. **[P3, Trevor, 1 night] Add the Supabase + Vercel connectors to the three tasks above** at claude.ai/code/routines/<id>. This can only be done in the claude.ai UI: the create call refuses connectors for this org and update has no field for them. Until then, the connector-free backstop covers items 1–2: one-shot pg_cron checks write `verdict-20261213-candy-census-denorm` and `verdict-20261214-jobs-968-4` to `pipeline_runs` (ok=false on failure).
5. ~~Inbox `2026-12-13T1635Z-…` item 3: the re-baseline~~ **RESOLVED 6:44 PM PT 12-13** (Trevor: "You do it"): migration `20261214024026`, max_ms 9100 → 25000, min_rows 917 → 1377 (ledger).
6. **[P3, Claude Code, 1 night] 40k-pin Pinnacle whale (0x3b56…9946): details read by explicit id list** (8:52 AM PT note above). One wallet, low urgency.

### 6:50 PM PT close-out (12-13, Claude Code on Trevor's box): the evening listings failure fixed; a second standalone read

- **Shipped (`20261214023433`, ledger 6:35 PM PT, "migration — the Top Shot listings feeder's targets read…"): the Top Shot listings feeder's targets read no longer times out.** The 5:13 and 8:13 PM PT laptop sweeps failed every evening on 12-11, 12-12 and 12-13, even after the 12-12 55 s ceiling and retry. The 5:13 PM PT sweep tonight was FATAL again, which closes this thread's watch as a FAIL. `topshot_serial_board_candidates` took the latest FMV with a DISTINCT ON over 2.05M snapshot index entries; it now does one LATERAL probe per edition (27,857 → 364 cold reads). The production route answered 200 in 1.8 s with 259 targets at 6:34 PM PT.
- **Standalone cloud one-off `trig_01EdPaDuCCDjUV6iguQHTNvC`, 7:40 AM PT 12-14 (read-only).** It reads jobs 4 and 968, overlapping item 2's owner. **Its new part is C: tonight's listings sweeps** (`pipeline_runs` `topshot-active-listings-ingest%` from 8:13 PM PT; PASS = no `targets_unavailable`). Its verdict is not written back here; the next session should copy it in.
- **On item 4 above:** `RemoteTrigger create` from Claude Code on this box DID attach Supabase at 6:36 PM PT. The response said "Connectors: Supabase". The call needed an explicit `mcp_connections` entry (connector_uuid `24ab6d77-3292-4646-b039-669cc9535ef8`, url `https://mcp.supabase.com/mcp`, `persist_session: false`), copied from `trig_019D5x4jPo98sKZcXb1nPLkM`. So the refusal may depend on the surface. Re-creating the three tasks that way is an alternative to the UI step.
