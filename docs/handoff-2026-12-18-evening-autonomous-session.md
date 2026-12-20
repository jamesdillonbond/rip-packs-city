# Evening autonomous session — Fri 2026-12-18 (6:50 PM → ~2:50 AM PT 12-19, Claude Code cloud, attended-then-autonomous)

**GREEN (0 trust arms red: `public_board_slow_count` 2 → 0 at the 12:48 AM PT precompute; 0 stalled pipelines; 0 client errors; two 10 PM PT checkpoint fsync stalls explained, inbox `0735Z`) · 11 shipped · oldest routed: `/nba-top-shot/collection` plain-object rejection, 12 nights (watch only)**

Items routed 3+ nights: `/nba-top-shot/collection` plain-object rejection (12, watch only), Candy Market cold read (10, trigger-only, 0 visitor errors in 24 h), job 1033 (4, the cause is fixed tonight and is now a one-run watch). None is broken.

> ⚠ Environment note, scoped to **this cloud session**: push worked directly from the cloud clone on `main`. Trevor's machine and Claude Code push normally. Commit as usual.

Trevor's ask (6:50 PM PT): "work autonomously for the next 8 hours … find things to work on. Fix any issues you encounter."

## Shipped (each has a ledger entry with its revert path)

1. **7:00 PM** — `CLAUDE.md` census-rule line names the venue's own count (`numListed`) (inbox `0204Z` resolved).
2. **7:10 PM** — Origins Premium Box 9058 recipe (`20261219025332`) and a container-recipe seeder that reads a leading-list description. Priced at the 7:28 PM PT container run: gross EV $528.48.
3. **7:20 PM** — MFL market: the rating filter discloses older sales with no recorded rating (`data-fact="rating-filter-coverage"`, verified in the rendered DOM).
4. **7:17 PM / 8:10 PM** — Panini all-products deals read a pg_cron copy `mv_panini_deal_board_all` when fresh (≤ 35 min), else the live view. In production the warm read went from 10.4 s / 266k blocks per call (live) to 62 ms / 137 blocks. No `panini_deal_board_all` timeout since the 8:15 PM PT deploy.
5. **8:33 PM** — sentinel "UNREGISTERED edge lane" WARN → 0 (`rpc-sealed-tcgcsv-ingest` registered in `edge_lane_watch`; the lane is healthy, 98/98 ok).
6. **8:38 PM** — the Panini copy's refresh moved to `cron_heavy` (600 s). Its first six runs took 20–112 s against the postgres role's 120 s. Cadence watch added (45 min, medium). Job is now **1045**.
7. **8:50 PM** — Pack Lifecycle artifact footnote no longer claims "Dist attribution ~21%" (artifact + repo copy; inbox `0153Z` resolved).
8. **9:15 PM** — `apply-fmv-haircut`: a leg past the leg-start deadline that has nothing to do is `not_applicable`, not a skipped failure. The 12-17 and 12-18 runs read `ok=false` only because Panini (last, 180 ms, nothing to haircut) was skipped. Deploy `dpl_8jJo2oY9CH4VHskxqB9bbrHLiauB` READY, CI green.
9. **9:26 PM** — job 1033 run budget 420 → 240 s (`20261219052627`). The budget bounds when the last key STARTS, one key has taken 314 s, and the 12-17 12:23 PM PT run was killed at 600 s under the old budget.

10. **10:41 PM** — `panini-deal-board-all-mv` moved off job 984's minutes: :02/:18/:32/:48 → :13/:24/:42/:54 (`20261219064133`, job **1046**, still cron_heavy). Job 984 `rpc-panini-sales-analytics-refresh` (`2,32`) ran 19–54 s before the copy existed. Its two slow runs since were both :02 collisions: 160 s at 8:02 PM PT and 544 s at 10:02 PM PT. 10:02 PM also carried a Vercel burst of reader timeouts. That is two data points, so this was a cheap move, not a proven cause.

11. **12:25 AM PT 12-19** — player slugs fold ø ł đ ß æ œ ı þ ð the way Postgres `unaccent` does (`lib/entity-labels.ts`). The sitemap had published `laliga-golazos/player/alexander-s-rloth` and `j-rgen-strand-larsen`; it now lists `alexander-sorloth` / `jorgen-strand-larsen` (verified in the live sitemap). Both forms still resolve. Deploy `dpl_AVjmdWX7TLyjteph7PdCPK1vjdDV` READY. The push was held an hour by pacing rule 5.

Also: inbox `2026-12-18T1405Z` (fleet dark 12-17) updated. Both consequences recovered; Trevor's plan-usage check is left. Top Shot wk 12-07 MEDIUM read against a naive median, written into `roadmap-status.md` (market, not the rule).

## Queued for Trevor / Claude Code

1. **[P2, Trevor, 1 night] Supabase Support question: the 4 PM PT window is storage fsync stalls** (checkpoint syncs 25–39 s, single-file fsyncs 8–15 s at 00:00–00:45 UTC), not a schedule collision. Inbox `2026-12-19T0305Z` has the exact text to send. It produced 7 of the day's pg_cron failures and both `public_board_slow_count` readings. **Add the 10 PM PT window too** (measured 12:30 AM PT, inbox `2026-12-19T0735Z`): checkpoint syncs of 90 s and 111 s, with single-file fsyncs of 25 s and 55 s, at 06:02 and 06:39 UTC 12-19. They sit exactly on tonight's two timeout clusters.
2. **[P2, Trevor, 2 nights] Plan usage.** The scheduled fleet was dark 12-17 on `USAGE_LIMIT_REACHED`; it has run normally since 1:28 AM PT 12-18. Thin the fleet if the limit is hit again.
3. **[watch, next pass, 1 night] `apply-fmv-haircut` 2:35 PM PT 12-19.** Expect `ok=true` with Panini `not_applicable`. Separately, the heavy legs are growing: All Day 30 → 62–125 s and Top Shot 25 → 82–126 s. Top Shot hit a gateway timeout 12-17. No lever without an equivalence proof (`edition_fmv_current` stores stale copies of the predicate's columns; inbox `2026-08-24T0455Z`).
4. **[watch, next pass, 1 night] `panini-deal-board-all-mv` (job 1046 since 10:41 PM PT).** All runs ok (20–178 s), and 0 `panini_deal_board_all` Vercel errors after 8:15 PM PT. **Correction at 11:10 PM PT:** job 984 still took **126 s at 11:02 PM PT with no collision**, so the collision was not the cause. Its :02 run was already about 2× its :32 run before the copy existed (6 PM PT: 54 s vs 25 s; 5 PM PT: 35 s vs 19 s), and tonight's :02 runs are 160 / 544 / 126 s. Other jobs at :02 that ran over 60 s at 10:02 PM PT: `rpc-topshot-index-unmapped-hydrate` 99 s, `rpc-backfill-wmc-fmv-confidence` 61 s. **Next step:** read `refresh_panini_sales_analytics()` buffers per call (pgss) at :02 vs :32 before any move. The schedule move stays (harmless; the copy itself still runs 75–176 s).
5. **[watch, 4 nights → 1-run watch] Job 1033.** First runs under the 240 s budget: expect no 600 s run, `stopped_early` on slow ticks.
6. **[watch, wk 12-14 read Mon 12-21 3:37 AM PT, 1 night] Top Shot MEDIUM in the $2–10 band**, where the naive median led the published price in wk 12-07 (47.9 vs 49.9 within ±25 %). Detail in `roadmap-status.md`.
7. **[watch, next weekly paired read ~12-25, 1 night] All Day ≥ $1 MEDIUM** paired within ±25 % sat **5.3 pts below naive** this week (n 114) and 2.1 the week before. A second week > 3 below reopens R125 (`nfl-all-day.md`, read 12-18). Everything else in the All Day paired read favours the published price.
8. **[P3, any session, 1 night — NEW] Job 984 `rpc-panini-sales-analytics-refresh` at :02** ran 160 / 544 / 126 s tonight against a 600 s cap (its :32 runs: 37–54 s). Every call does the same work (`panini_sales_analytics(30)`, two sorts over 1.16M sales at work_mem 192 MB), so the spread is contention. The 544 s run sat on the 10:02 PM PT fsync stall, so this is mostly the storage question in item 1, not a schedule lever. A kill only keeps the previous snapshot. Lever when it matters: a quieter pair of minutes, sized like tonight's 1046 move (seconds/hour over m..m+2).
9. **[watch, 12-20 read, 2 nights] Daily wmc prune backlog** flat at ~430–520 candidate wallets.
10. **[watch, 12 nights] `/nba-top-shot/collection` plain-object rejection** — no `[object Object]` row since 12-07.
11. **[P3, any session, 10 nights] Candy Market cold read** — acts only on a visitor's `[/api/market] candy fetch err`. 0 in 24 h.

### Closed tonight (from the 12-18 overnight queue)

- Fleet dark 12-17 — recovered (item 2 above is only the usage check).
- All Day `get_team_squeeze` — fixed earlier on 12-18 (ledger).
- Top Shot FMV `median_ratio` 0.882 — the market (Origins drop week): published 0.944 vs naive 0.947 over 2 days. Closed.
- `panini_deal_board_all` hourly warm — fixed (shipped 4).

## Health (read through 12:55 AM PT 12-19)

- **Last read 1:03 AM PT:** quiet since 11:25 PM PT, with 1 statement-timeout kill and 0 pg_cron failures. Job 1046 ran 20–54 s on its new minutes (7 runs). Job 984 ran 33–57 s at both :02 and :32. Job 1033 ran 314 s at 12:23 AM PT under the 240 s budget (one slow key; no 600 s run).

- `v_rpc_trust_health`: **all arms OK at 12:48 AM PT**. Earlier one red arm, `public_board_slow_count` = 2 (`candy_offer_spread_board` 5,533 ms, `topshot_2025_rookie_cohort_stats` 3,261 ms, both at 4:28 PM PT; the first re-times at 132 ms now). Next sweep 10:28 PM PT.
- `detect_stalled_pipelines()` empty. Pipeline alerts are all known: `ufc-aptos-census` (Geomi spend declined), Pinnacle Atlas 500s, `candy-owner-cards-upstream-403`, and `pinnacle-catalog-floor-refresh` (one Atlas timeout at 5:45 PM PT; **recovered 11:45 PM PT, ok, 2,582 rows**).
- pg_cron failures 24 h: 7, all 4:00–4:14 PM PT (the fsync window).
- Client-error beacon: 0 in 24 h (alive, 11 in 14 days). Vercel: 11 groups in 6 h, mostly the 4 PM window.
- Analytics smoke "inconclusive (db saturated)" at 7:43 and 8:43 PM PT. Two jobs start at :43: `rpc-refresh-special-serial-owners-mv` (104 s) and `rpc-pack-rips-chain-rekey` (101 s). 2 of 30 runs; recorded honestly as ok, so no move was made.
- Pacing rule 5: 5 timeout kills since 6:50 PM PT at the first read (3-night high 3). **At 11:25 PM PT: 15 against a 3-night high of 5 (4 / 5 / 0) — rule 5 TRIPPED; no code push until ~12:25 AM PT.** By pipeline: `refresh-insights-cache` 4 (7:52 and 8:07 PM PT `panini_deal_board_all`, both before the 8:11 PM deploy; 10:07 and 10:37 PM `parallel-premiums` / `market-cap`), `lock-check-batch` 4, `analytics-smoke` 3 (:43), and one each of `price-recent-topshot-rips`, `sold-container-open-search`, `sold-pack-opener-names`, `topshot-parallel-sales-followup`. They cluster at 10:02–10:17 PM PT (job 984's 544 s run) and 10:36–10:43 PM PT. **Both clusters sit on checkpoint fsync stalls** (sync 90 s ending 10:03:50 PM PT, 111 s ending 10:40:41 PM PT; inbox `0735Z` ↪). My `fmv_sales_backtest('nba_top_shot', 7)` ran ~100 s at 10:36 PM PT (it used to take ~10 s), and the MCP call timed out at 60 s, so the result was lost. It overlapped the second stall, so it was as likely a victim as a contributor. Do not re-run it at night; item 6's Monday read is the next look.
- Supabase security advisor (WARN): 11 functions with a mutable `search_path`. All 11 are SECURITY INVOKER with no `proconfig`, so they are not a hole (a caller's search_path only changes their own lookups). The 7 anon / 8 authenticated SECURITY DEFINER warnings are the dated allowlists (`20261019151201`, `20261106200716`, `20260731213000`). `check_function_search_path_drift()` = `[]`.
- `public_board_slow_count` = 2 is the 6:48 PM PT precompute (the leg runs at :48 of 2/8/14/20 UTC). The 10:28 PM PT sweep found 0 slow. Next precompute 12:48 AM PT.
- Slug finding (shipped 12:25 AM PT, item 11): JS `slugifyPlayerName` turned ø into a hyphen (NFD does not decompose it). The sitemap publishes `laliga-golazos/player/alexander-s-rloth` and `.../j-rgen-strand-larsen`, while `unaccent()` and Panini give `alexander-sorloth` / `jorgen-strand-larsen`. Both forms render, each self-canonical.

---

## 12-19 morning continuation (Trevor: "Keep going"), 7:10–9:05 AM PT

⚠ Scope: this session pushes normally. Nothing here is blocked on push access.

**Shipped (DB):**
- `20261219155003`: `get_lock_check_batch` puts the seeded-wallet hot arm behind a one-time filter `(SELECT count(*) FROM hot_user) < p_limit`. Top Shot picker: ~123k → 13.6k blocks per pair of calls, 115.8 s → 31.3 s (pgss diff across the 8:38 AM run). 8:08 and 8:38 runs ok with 0 `batch_read_errors`. Output matched on 199/200 rows (the one swap is a NULL-tie), and old vs old matched exactly. Revert: re-apply `20261128210509` (md5 `ef819bdb…`). Overnight queue item 5 is **closed**.

**Closed by reading:**
- Overnight item 6 (Top Shot HIGH+MEDIUM drop): ask corroboration lost to the market, not a defect (roadmap-status 12-19 entry).
- Monitor 12-19 8:33 AM item 2 (parallel-on-base `unqueued`): job 884 was cancelled at 120 s in two stall windows, and its next run re-queued the sales (397 / 184). The sales were delayed, not dropped.

**New evidence for Trevor's Supabase Support question:** a third fsync-stall window, **3–5:30 AM PT 12-19** (checkpoint sync 62.6 s / longest fsync 26.4 s at 3:27 AM; 32–45 s syncs 4:15–4:56 AM). That window produced 29 timeout kills against 1 the morning before. So the stalls are several windows a day, not two (inbox `0735Z`).

**Watches added:**
- `candy-wallet-refresh` lock timeouts on `wallet_moments_cache`: 6 of 384 runs since 2:22 AM PT, none the day before. Each retries on the next tick. The holder is not established. A plausible suspect is the bulk wmc updaters (`refresh_wmc_fmv_changed` also timed out 3× in the same hours).
- The 2:27 PM PT `topshot-parallel-on-base-watch` tick should read `unqueued` 0.
- Nine Candy house-wallet candidates: our data has no acquisition rows for them. The classification needs an on-chain read (fee payer or mint authority), which this session can't reach.

### 12-19 ~10:05 AM PT addendum

- **Candy wallet lock timeouts: holder found.** All 8 lock-timeout failures on `wallet_moments_cache` in 24 h (6 `candy-wallet-refresh`, 1 `wallet-backfill-candy`, 1 `wallet-backfill`) overlap a run of pg_cron **job 303** (`refresh_wmc_fmv_changed`, 600 s budget, one transaction per run). Job 303's duty cycle is 23 % over the same 24 h, so 8 of 8 by chance is ≈ 0.23⁸ < 1e-5. Why it began at 2:22 AM: job 303 averages **192 s today vs 79–100 s on 12-15…12-18**, because the storage stalls lengthen how long it holds the rows it rewrote. Impact is ~2 % of refreshes, each retried on the next tick. **Not shipped.** The lever is shortening the lock hold: commit per step, which needs a PROCEDURE since a plpgsql function cannot COMMIT, or a smaller per-run budget. That lane has a long tuning history (the function header), so it is a design change for an attended session.
- **WAL / checkpoint config: needs Trevor** (inbox `2026-12-19T1745Z`). `checkpoint_timeout` is the 5-min default, 99.6 % of checkpoints are timer-driven, and full-page images are ~85 % of WAL bytes. Run `supabase --experimental --project-ref bxcqstmqfzmuolpuynti postgres-config update --config checkpoint_timeout=15min --config max_wal_size=8GB --no-restart` (no restart). The same filing measures the Atlas re-sighting rewrites (92 % of upserts, 0 % HOT, 12 indexes) and explains why they were not touched (`last_seen_at` is a minute-precision signal for 16 readers).
- **User-facing errors (6 h, Vercel):** 44 groups. Almost all are statement timeouts inside the stall windows, spread over set, team, player and pack pages with 1–9 hits each. Candy `get_set_activity` is the most frequent and is already tracked as #266 (🟠 verifying). Warm it is 118 ms / 25k buffers, so it is IO-sensitive, not slow.

### 12-19 ~10:20 AM PT addendum: stale watches read

- **`/nba-top-shot/collection` plain-object rejection (13 nights): closed.** `usage_events.client_error` holds 5 `[object Object]` rows in 14 days, the newest at 9:33 PM PT on 12-07. That is 11+ days clean, out of 11 client errors in total (the newest 4:08 PM PT 12-16).
- **Candy Market cold read (11 nights): closed as a watch.** It was trigger-only, and there were 0 `candy fetch err` beacons in 14 days. Reopen it if one arrives.
- **Job 1033: stays closed** (closed in the 12-19 overnight handoff). There have been no 600 s kills since 12:23 PM PT 12-17. The 12-19 runs took 247–369 s.
- **The 10:05 AM PT team-page burst was not an fsync stall.** Six `[team] detail error` statement timeouts hit three Top Shot team pages (Timberwolves, Knicks, Spurs). The checkpoint that ended at 10:08 AM synced in 0.95 s. The errors fell in a :05 pile-up of 7 pg_cron jobs, each running ≥ 20 s and up to 66 s. `get_team_detail` averages 1.24 s and 5,230 blocks over 118k calls, with a 25 s cap. This is the known item (ledger: the team-summary rollup is parked on Trevor's FMV-total staleness call), so it was not refiled.
- **Ipfs-media "another gateway answered first" (5 in 3 h):** left alone. The route's own comment fences it: no fix without a Node 24 reproduction.

### 12-19 ~10:50 AM PT addendum: items Trevor delegated ("You do it all"), closed

- **Checkpoint config: applied.** 15 min / 8 GB, no restart (GHA run 50524496599). Inbox `2026-12-19T1745Z` is ✅.
- **Supabase Support: sent, ticket SU-604983.** The auto-reply links a formatting guide, which Trevor also sent (troubleshooting/formatting-support-requests-for-faster-resolution). supabase.com is outside this sandbox's network allowlist, so the guide could not be read here and nothing was re-sent. **Trevor:** click "link your conversation" in the second auto-reply. It needs your dashboard sign-in, and it lets Support see the project. If the guide asks for one issue per ticket, the pg_net grant may need its own ticket.
- **Plan usage: closed.** Every RPC scheduled task fired on time 12-17 → 12-19.
- **Candy house-wallet candidates: closed.** Nine `collector` reviews were written (migration `20261219184355`, GHA trace run 50524978895). Watch the 7:49 PM PT detector: candidates should be 0.
- **Team-page `get_team_detail`: decided not to build the rollup.** Vercel logs for 20 h (to 10:46 AM PT) show 4 timeouts: 4:05 PM PT 12-18 (Raptors), and Spurs, Timberwolves and Knicks at 10:05 AM PT 12-19. All four failed OPEN (`[team-layout] … failing OPEN`), so the page rendered. Cost is 5,230 blocks per call and a mean of 1.24 s, and no leg is slow cold. The rollup would add a nightly heavy job and show FMV totals up to 24 h stale, to cover 4 fail-open misses a day, each in a known stall minute. Revisit only if, after the checkpoint change, the count stays above ~10/day across a full week.

### 12-19 ~11:45 AM PT addendum: overnight queue items 5 and 6 closed, sentinel worked to green

- **Item 6 (Top Shot HIGH+MEDIUM −267): market churn, not a defect.** Transition split over every Top Shot edition that got a snapshot from 5 AM PT 12-18 (about 12k rows), latest confidence before vs now: MEDIUM→LOW 678, LOW→MEDIUM 620, HIGH→MEDIUM 170, MEDIUM→HIGH 128, ASK_ONLY→MEDIUM 18, HIGH→LOW 4, LOW→HIGH 2. **No HIGH/MEDIUM → NO_DATA/STALE**, which is the defect signature from the 12-11 steer. Net into HIGH+MEDIUM is −42 on this population.
  - ⚠ **CORRECTED 12:30 PM PT:** this verdict was wrong. My split measured *which way* labels moved but not *why*. Another session found that every `fmv-recalc` run from 4:28 to 6:48 AM PT on 12-19 hit statement timeout on the 500-edition 90-day widening slice. Its thin editions were then priced on the bare 30-day set and published as LOW, about 300 a run, which is the MEDIUM→LOW leg above. Fixed in `4462db2a6` (ledger "fmv-recalc failed 90d widening keeps the previous snapshot"). Lesson: a transition split with no NO_DATA leg does not rule out a defect, because a failed read can publish a *lower* tier rather than an absent one.
- **Item 5 (`lock-check-batch` Top Shot picker timeouts):** fixed at 7:50 AM PT by `20261219155003`. All 10 failures in the last 24 h are 7:38 PM–6:38 AM PT, before the fix. The runs from 8:08 AM PT on are all ok, with 0 `batch_read_errors`.
- **Sentinel 10:04 AM PT warns:**
  - Cadence Collapse: bridge (`20261219190210`), gone at 11:04.
  - Candy candidates: 0, from a one-off pg_cron run at 11:12.
  - Pipeline Success blind in 7/20 runs: fixed by `20261219191530`, 44k → 3k buffers.
  - Left to age out: pg_cron startup timeouts and Correlated Tick Loss (stall hours 4–6 AM and 8 AM PT, gone from the 6 h window by ~3 PM PT), and `public_board_slow_count` (`candy_offer_spread_board` 12.7 s in the 3:28 AM sweep; warm 0.42 s; next sweep 12:28 PM, trust leg 12:48 PM).

## Addendum ~1:30 PM PT 12-19: sentinel close-out, trophy probe, Candy reads

- **Sentinel at 1:04 PM PT:** one finding left, `pg_cron Failures (6h)` (31 in 6 h). It is the 8 AM PT batch: 29 failures that hour, 1 since 9 AM in ~6,700 runs, 0 in the 10, 11 and 12 o'clock hours. It leaves the window by ~3 PM PT. Cleared since the 10:04 AM run: Cadence Collapse, Candy candidates (0), Pipeline Success blind (rewrite), Correlated Tick Loss, and Trust Health (`public_board_slow_count` 1 → 0 at the 12:48 PM PT leg; the 12:28 sweep took 16 s).
- **Shipped `e66da6e57`:** the trophy-challenge page probe reads 1 entry, not 48. Prod deploy `dpl_HkH7…` READY. Rendered DOM: `blazers-legends-3j` 200 with title and og token; an unknown slug 404. Watch: `[trophy-challenges/probe] read exceeded 3000ms` in Vercel runtime logs over the next 24 h (was 15 in 20 h).
- **Candy `get_set_activity` set-page timeouts (#266 context, not changed):** 26 log lines / 23 h, 22 on Candy. Nearly all are background ISR revalidations served from the last good copy; one reader-facing degrade, All Day. Per call: palm-garden-inklings (1,016 editions, 0 sales ever) 25k buffers, 1.25 s cold; 2023-team-series-icons 12.6k buffers, 1.6 s at 2.75 ms/read. They time out only under cold IO. Possible lever: a set with no sales still walks the 5,000-row head pass plus a 20k-row count before the EXECUTE path. Skipping those when the collection's year volume is under 50k (n_eds > 1000 only) would roughly halve the buffers. It needs an equivalence proof; not shipped.
- **Daytime monitor item 2 (Candy wmc lock timeouts, inbox `1935Z`):** reported accurately, no lost data found. 14 failed `candy-wallet-refresh` runs in 24 h. 7 stopped on the time budget → 6 of those were handed to `wallet-backfill-candy` and completed; 1 backfill itself hit lock timeouts (3:01 AM PT). 7 were lock timeouts, not retried automatically: the route tells the reader they are seeing the last daily read, and the hourly census covers those wallets. 6 of the 7 lock timeouts fall at 2–7 AM PT (the stall window); the census recovered at its next hourly run each time.
- **Item 6 correction:** see the CORRECTED line under item 6 above. `4462db2a6` (another session) fixed the cause.

## Addendum ~3:10 PM PT 12-19: afternoon watches closed

- **`topshot-parallel-on-base-watch`:** 12:27 PM PT tick unqueued **0**, ok. Closed. (It runs every 6 h; there is no 2:27 PM tick.)
- **Job 1046 `panini-deal-board-all-mv`:** 56 of 56 runs succeeded from midnight to 2:42 PM PT. Closed.
- **`apply-fmv-haircut` 2:35 PM PT: FAILED (ok=false).** The All Day leg hit the gateway at 125 s (`upstream request timeout`), and the leg-start deadline then skipped UFC and Top Shot. Panini returned ok. Another session fixed the cause at 2:53 PM PT (migration `20261219225227`: the haircut's latest-per-edition read is now a skip scan, All Day 80 s → 2.2 s). I had a route-side reorder ready (All Day ranked as a heavy leg). It passed preflight, but I **did not ship it**: it was justified by All Day being slow, and that measurement no longer holds.
- **Sentinel 3:04 PM PT:** `pg_cron Failures (6h)` has **cleared** (2 failures in the window, threshold 10). One finding remains: **`Pipeline Success: apply-fmv-haircut` — 4,349 min since the last clean run** (12-16). The fix is live, but the next scheduled run is cron-job.org "RPC Apply FMV Haircut" at 2:35 PM PT 12-20. It clears then, or sooner if someone clicks **Run now** on that cron-job.org job. Falsifier: the 12-20 run logs `upstream request timeout` on any leg.

## Addendum ~8:25 AM PT 12-20: morning sentinel, and the thread closes

Sentinel 8:04 AM PT findings, each one resolved or handed on:

- **`panini-rookie-board` (job 921 timeouts): FIXED.** The rookie `DISTINCT` read 1.1M index entries with heap checks on the 10 GB `panini_card_serials` and took more than 45 s on its own. Migration `20261220161431_audit_20261220_panini_rookie_board_skip_scan.sql` swaps it for a recursive skip scan: 19,277 editions in 2.98 s cold. In a dry run against the old board: 2,122 players vs 2,111, none dropped, 11 new (from 1,056 rookie editions minted after the 12-18 refresh). After the apply, a refresh took 1.24 s. ACL and indexes are unchanged. Commits d0065f2ee and its parent ledger commit.
- **`mfl-player-catalog`, `panini-fmv-ask-cap-shadow`:** both ran ok at 5:23 and 5:29 AM PT. They clear on the next sentinel.
- **`apply-fmv-haircut`:** the fix has been live since 12-19 2:53 PM PT. It clears at the 2:35 PM PT cron-job.org run.
- **`chain-arrivals-seed` (job 638), `rpc-pack-ev-history-thin` (job 889), Trust Health slow=2 (`candy_offer_spread_board` 14 s vs 3 s; `allday_scarcity_board` one 18 s spike):** not fixed in this thread. Measurements and candidate fixes are in the scheduled task below.
- **`candy-chain-sales`:** the external API is rate-limiting us (25 of 30 collections refused). Info-level; nothing here to fix.

**Trophy probe watch: CLOSED.** 0 `read exceeded 3000ms` lines in the 19 h after the 12-19 1:20 PM PT deploy. Control: 4 lines in the hour before it.

**All Day haircut "$3,675 a day" (finding, read-only).** It is not drift. The same two ASK_ONLY `ultimate-v1` editions get a fresh snapshot every night at 10:45 PM PT with fmv = floor:
- `b04e3d7b…`: $6,666 → $3,666.30
- `eac1bfa6…`: $1,500 → $825

The haircut cuts them ~16 h later at 2:35 PM PT: $2,999.70 + $675 = $3,674.70, which is the daily figure. Consequence: **for ~16 h a day those two editions publish FMV = ask.** The `1.8.3` LOW editions (e.g. $600 → $510) recut the same way on their own cadence. The lever is to apply the ask-only haircut in the `ultimate-v1` writer itself; that is item 7 of the scheduled task.

**Scheduled task (lives outside this thread): `trig_0136j9p6Afxb45UFBsAhF7vZ`**, a one-shot fresh session at **3:07 PM PT 12-20**, push notification on. It:
1. verifies the 2:35 PM haircut run;
2. re-reads the sentinel and job 921;
3. checks the SU-604983 thread;
4. works job 638 (covering `sales` partition indexes, built one partition at a time with CIC), job 889, `candy_offer_spread_board`, and the `ultimate-v1` haircut window.

⚠ **It stores no connectors.** A routine cannot inherit them from this session. Trevor: add Supabase (and Gmail, Vercel) at https://claude.ai/code/routines/trig_0136j9p6Afxb45UFBsAhF7vZ before 3:07 PM PT, or it runs repo-only and says so.

No other scheduled task is bound to this session: the 12-19 check-ins were one-shots and have fired.

**Still needs Trevor:**
- Click "link your conversation" in the 12-19 10:42 AM PT Supabase email (SU-604983).
- Optionally, **Run now** on cron-job.org "RPC Apply FMV Haircut" to clear that sentinel finding early.

## Addendum ~8:55 AM PT 12-20: job 638 fixed

`rpc-chain-arrivals-seed` (job 638) is **fixed and verified**. Per-partition covering indexes on `sales` (buyer and seller, 1.07 GB, attached under new parent indexes) plus a partial pack-pull index on `moment_acquisitions`. The function now reads pack pulls once per run instead of once per held moment. A production-form run took 41.8 s against the old 159–300 s, with ok=true and 486 seeded. Migration `20261220164741`; ledger entry ~8:50 AM PT. That clears item 2 of inbox filing 2026-12-20T1635Z. Item 4 of the 3:07 PM scheduled task is now verify-only (the prompt was updated).

## Addendum ~10:05 AM PT 12-20: last items worked; thread closes

- **Job 889 `rpc-pack-ev-history-thin`: FIXED.** Cause: on 12-06 `pack_ev_history` went from ~8k to ~49k rows a day, and the 3-day thinning window (14–17 days back) reached those days on 12-19. A quiet-window run took 69.9 s; a full window would pass the 120 s cap every night. The job now thins a 1-day window (15→14 days back) at **1:01 AM and 1:01 PM PT**, so every row is still covered twice. Migration `20261220180010`. First new-schedule run: 1:01 PM PT today.
- **`candy_offer_spread_board`:** no change. It reads in 306 ms (64k buffers) outside the 3–4 AM PT window; the 14 s readings are that window's cold reads. It shares the cause tracked with Supabase support (SU-604983).
- **ULTIMATE asking-price window:** filed as **known issue #268** with three options. It needs Trevor's pricing decision.
- **Scheduled task `trig_0136j9p6Afxb45UFBsAhF7vZ` (3:07 PM PT today, push on, Supabase/Gmail/Vercel attached)** is now checks only:
  - haircut 2:35 PM run;
  - sentinel;
  - SU-604983 reply;
  - job 638 row and indexes;
  - job 889's 1:01 PM PT run.
  No other scheduled task depends on this thread, and the one-shot pg_cron jobs 1053/1054/1055 are all removed.

## Addendum 12-20 ~10:58 AM PT — #268 decided and fixed

Trevor: "figure it out yourself." Option (a) shipped as migration `20261220185306`. `recalc_ultimate_fmv()` now runs `fmv_apply_thin_sale_haircut_for_editions` on what it prices, the same path fmv-recalc step 8 already takes, so ASK_ONLY ULTIMATE editions are no longer published at the raw ask for ~16 h a day. Its first run is 10:45 PM PT tonight. The 12-21 2:19 PM PT scheduled read (item E) verifies it. Ledger ~10:55 AM PT.

**12-20 ~11:05 AM PT — the Supabase "link your conversation" step is dropped as a to-do for Trevor.** The link (support ticket SU-604983) needs a signed-in Supabase dashboard browser session. No cloud session can provide that, and no computer of Trevor's is attached. Supabase's own automated reply says linking is optional ("If you prefer to continue over email, no problem"), so the ticket proceeds over email. The 12-20 3:07 PM PT scheduled task reports whether Supabase has replied.
