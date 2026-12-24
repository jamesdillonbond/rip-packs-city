# RPC overnight pass — 2026-12-07 (~1:02 → ~1:25 AM PT)

**Verdict: GREEN (one deep IO spell during the pass) · 0 shipped · idle: no-work (every new filing was already closed or answered by its own next run; the rest is pricing or attended work) · oldest routed: Helius dashboard read (Trevor, P2) 3 nights.**

> 🔁 **Routed 3+ nights:** item 1 (Helius dashboard read, Trevor) and items 2–4 (watches/standing rules, none due yet).

> ⚠ **Scope:** the lock, the mount `docs/FREEZE.md` and the stranded-output sweep could not be done because **this cloud session** had no laptop folders connected (`device_bash`: "No folders are connected to this device for the current session"). That is a fact about this session, not about the repo: Trevor's machine and Claude Code push normally. **Commit these files as usual.** Push worked from the cloud clone (repo attached; `git push --dry-run` exit 0).

Genuine overnight run: DB `now()` 09:04 UTC = **1:04 AM PT**; sandbox clock agrees (PST). `docs/FREEZE.md` absent on origin/main. `origin/main` = `f34ea37` at start. Last production build is `cfc0f52` (MFL ladder cache, 12-06 ~10:20 PM PT, READY); every later commit is docs-only and CANCELED as designed.

## What was reviewed

- **Inbox, filings since the last pass (5):**
  - `2026-12-06T1845Z` (Candy: published price held below the edition's own recent sales on 75 of 227 scored sales) — pricing finding for the session that owns `fmv-recalc`. FMV route logic is off-limits to this pass. Not touched; carried below as item 11.
  - `2026-12-06T2019Z` (Panini linked profile walks never complete) — PARTIALLY RESOLVED in-file 12-06 1:29 PM PT (rotate by batch + finish what fits). Its falsifier belongs to the walker's own session. Nothing to do here.
  - `2026-12-07T0106Z` (offer-gap breach, $80 June offer) — ✅ CLOSED in INDEX 7:28 PM PT. Re-read tonight: `offer_edition_gap_max_usd` = **0**, ok.
  - `2026-12-07T0408Z` (`topshot-parallel-on-base-watch` 5:27 PM PT timeout) — its own step 1 answered: the **11:27 PM PT run completed ok in 27.8 s** (`pending` 45,852). One contended tick; the alert ages out. `pending` keeps rising (42.1k → 45.9k in 24 h); that is the filing's step 3 (low), left to its owner (#251).
  - `2026-12-07T0706Z` (wmc lock timeouts under an IO spell) — no further `candy-wallet-refresh` run since the 9:19 PM PT failure (the lane is on demand); nothing to read yet. Tonight's spell (below) has the same shape as the one the filing describes. No lock holder identified; per the filing, no `lock_timeout` or retry change.
  - Inbox not edited (append-only).
- **Ready-queue:** `node scripts/report-ready-queue.mjs` read the 12-06 handoff correctly this time: 10 items, one marked acted-on (item 8, closed 12-06 8:41 AM PT `20261206164058`). Dispositions below.
- **Dashboards:** none flagged; none touched.

## Health (Section 2)

- **Deep IO spell 1:01 → at least 1:09 AM PT.** At 1:06 AM PT **34 of 34** active sessions were in IO wait; at 1:09 AM still 17 of 18. Long runners: `autovacuum: VACUUM public.wallet_moments_cache` (started ~1:01 AM, 7.8 GB, `autovacuum_count` 3,306 — the table carries the deliberate 0.02 scale factors from 08-18, so it is vacuumed about hourly), `refresh_panini_sales_analytics()` (job 984) **411 s** against 27–84 s on the previous three runs, `refresh_mv_pack_ev_latest()` (job 73) still running after 380 s against 24–114 s, plus `refresh_panini_product_rollup`, `atlas_listing_verify_tick`, `heal_wmc_player_names_from_catalog`. The same shape as the 11:04 PM PT monitor sample (autovacuum on wmc + pack-ev refresh).
  - **Symptom, not a cause.** One thing worth knowing for whoever measures it: since 12-06 ~2:30 PM PT (`20261206222912`) jobs 983/984/985 run as `cron_heavy` with a 600 s timeout instead of dying at 120 s. Tonight 984 ran 411 s inside the spell. Whether these longer runs feed spells or only suffer them is **not measured**; read pgss blocks/call for `refresh_panini_sales_analytics` across a quiet window before saying either.
  - `rpc_ops_snapshot()` timed out twice during the spell (in `get_pipeline_alerts` → `check_pipelines_running_but_not_succeeding`, then in `board_mv_refresh_max_stale_hours`) and returned normally at 1:09 AM PT. `get_pipeline_alerts()` alone took 44 s. The ops instrument shares the database it measures; a timeout of it during a spell is not a pipeline fault.
- `rpc_ops_snapshot()` (1:09 AM PT): security vector all `[]` (invariants, secdef_anon, rls_off_base, anon_write_holes); direct catalog check: 0 public tables with RLS off; `detect_stalled_pipelines` `[]`; Sentinel TS UUID 48h 0; `function_search_path_drift` / `procedure_*` / `suppression_*` arms all `[]`.
- **Trust:** 1 breach, `topshot_container_missing_recipe_count` 2 (known). `offer_edition_gap_max_usd` 0 (yesterday's breach closed). `trust_precompute_max_age_hours` 5.36.
- **Pipeline alerts (high):** `candy-collections-census`, `candy-editions-ingest`, `candy-wallet-refresh` — Helius 429 (#267), same as last night; the wallet-refresh alert's last error is now the 9:19 PM lock timeout. Medium: `apply-fmv-haircut` (`running_but_not_succeeding`) — the 12-06 2:35 PM PT run failed 4/9 legs on upstream timeouts during the afternoon migration burst; green the 9 days before (ledger already says watch only). Its next run is 2:35 PM PT today.
- **24 h failures** (each read): all in kind seen before — DAS 429 (Candy), OpenSea 429 (`ballerz-opensea-asks`, suppressed 12-06 8:35 PM PT), single statement/lock timeouts on wmc refresh lanes, `atlas-pack-sales-ingest` 4/1,440 (`nfl head: HTTP none`), `panini-collector-walk` 4/107 (cap), ESPN SSL, `topshot-active-listings-ingest-backstop` `egress_blocked` 2/2.
- **Statement-timeout kills since 11 PM PT: 6** — `refresh_wmc_fmv_changed` 12:08 AM, then five inside the spell: `sold-container-open-search` 1:03, `price-recent-topshot-rips` 1:06, `lock-check-batch` 1:08, `sold-pack-pull-seed` 1:09, `refresh_wmc_fmv_changed` 1:12 AM PT — against **0 / 0 / 0** in the same window on the three nights before. **Pacing rule 5 tripped** (3+ above the highest): no code push or page sweep for an hour. This pass had neither; its one push is docs-only, which does not build (the `ignoreCommand` skips it), so it does not empty the page cache.
- **Client-error beacon 24 h: 0.** `unmapped_sales` open: **1,059** (was 1,067).
- **Vercel runtime errors, 12 h:** 28 groups, every one a degrade-honestly read timeout or a known transient, and most of the newest stamped 1:01–1:05 AM PT (the spell). `[public/insights/squeeze-check] get_wallet_squeeze_exposure read exceeded 8000ms` 13 (chronic since 11-30). `get_set_activity` timeouts **6 in 12 h** (watch item 6; last night 12/24 h).
- **FMV accuracy (R125):** Top Shot 7 d `published` ALL `median_ratio` 1.000, abs err **13.6 %**, within ±25 % **67.2 %** (naive `last3_median_30d` 15.0 % / 65.3 %); HIGH 76.6 %. Last night 13.3 % / 68.6 %. All Day not re-run tonight (skipped under the spell; standing sub-$1 situation).
- **Deltas vs last night** (`fmv_by_collection` computed 9:35 PM PT 12-06): HIGH+MED Top Shot **7,235 → 7,019 (−216, −3.0 %)**, All Day **1,744 → 1,653 (−91)**, Panini 25,889 → 25,932, Pinnacle 723 → 707, Candy 147 → 133, Golazos 1 → 1, UFC 0. Editions Panini 62,036 → 62,275, others flat. DB size 62,774 → **65,056 MB** (+2,282; back near the 12-05 level — consistent with the `net._http_response` sawtooth the 12-06 evening triage named, not proven).
  - The Top Shot drop is the largest one-day move in this file's recent history (−20 the night before). Backtest accuracy did not move with it, so a weekend fall in recent sales (fewer editions with enough sales for MEDIUM) is the plain reading. **Not measured.** Watch item 12.

## Post-ship watch (12-06 ships)

- **`wmc-metadata-selfheal` chunked (`20261205170759`):** 2:31 AM PT 12-06 run `ok`, 9 rows, `left` 0, 7 s. **PASS.**
- **`candy-tier-median-fmv` (job 977):** 8 of 8 runs since 9:31 PM PT ok, `tiers_written` 5, 0.3–3.3 s. **PASS.**
- **MFL ladder cache (`cfc0f52`, deploy READY):** read back by its own session at 10:52 PM PT (~97 % fewer ladder calls). No Vercel error group traces to it.
- **Sentinel Panini arm, Candy chain-sales retry, subedition resolver 40k, `/insights/drops` snapshot ladder, mobile-sweep, Candy set Recent Sales titles:** no new error group or pipeline failure traces to any of them in the 12 h read (`candy-chain-sales` 2/24 failures, the last 8:11 PM PT — before the retry shipped at 8:26 PM PT).
- No auto-revert needed.

## Shipped

Nothing. Every new candidate was either already closed by its own next run, a pricing change (off-limits), or needs an attended session. A deep IO spell during the pass was a further reason to add no load.

## Queued for Trevor / Claude Code

1. **[P2, Trevor, 3 nights] Read the Helius dashboard** — monthly allowance, usage, reset day (#267). Candy census / editions-ingest still answer 429; wallet-refresh now also had one wmc lock timeout. Do not add retries or raise budgets.
2. **[watch, 3 nights] From Fri 12-11: the UFC price-withdrawal rule after a full weekly re-price.** Criteria in focus steer 12-04 ~11:00 AM PT. Not due.
3. **[P3, Claude Code, 3 nights] Move a direct-read board to the snapshot ladder when board-census names it.** Standing rule; none named.
4. **[P3, Claude Code, 3 nights] `pack-index-mints` re-check on or after 12-07** (`cron.alter_job(630, active := true)`, read one row, re-pause or retire). **Due today** — an attended session.
5. **[watch, 1 night] `get_set_activity` timeouts** (#266, Trevor's a/b/c decision): 6 in the 12 h to 1 AM PT 12-07, most in tonight's spell. No lever proposed.
6. **[watch, 1 night] `rpc-topshot-unsold-tier-comps` 5:41 PM PT tick** — evening 1 of 7 (12-06) succeeded in 114 s (cap 120 s). Act only on 3+ failures in the 7 evenings (start at `:46`).
7. **[watch, Cowork, 1 night] First Sunday prune under the Candy proof rule — Sun 12-13 2:20 AM PT** (`weekly-wmc-prune`). Full criteria in the 12-06 handoff item 9; also scheduled task `trig_01KbkWBB5UeNjagmgQEsukCB` (saved without connectors). Not due.
8. **[watch, Cowork, 1 night] `candy-tier-median-fmv` (job 977)** — 8/8 ok tonight. Two failures in a row would be worth a filing.
9. **[watch, 0 nights] `apply-fmv-haircut` 2:35 PM PT 12-07** — the 12-06 run failed 4/9 legs on upstream timeouts. A second failure in a row is worth a filing; one is the migration burst.
10. **[watch, 0 nights] Night-time IO spells with long `cron_heavy` refreshes.** Measure in a quiet window: pgss blocks/call for `refresh_panini_sales_analytics` (984) and `refresh_mv_pack_ev_latest` (73), and whether the 600 s ceiling (since `20261206222912`) lets 983/984/985 run long enough to overlap the hourly wmc autovacuum. No change proposed on this evidence.
11. **[P3, fmv-recalc owner, 0 nights] Candy published price held below the edition's own recent sales** (inbox `2026-12-06T1845Z`): 75 of 227 scored sales, 26.7 % within ±25 % vs 50.7 % for a plain last-7 median. Pricing route logic: not for an unattended pass.
12. **[watch, 0 nights] Top Shot HIGH+MED 7,235 → 7,019 (−216) and All Day 1,744 → 1,653 (−91) in one day.** If tomorrow's read falls again, split the drop by the confidence each edition left (HIGH/MEDIUM → LOW/STALE) and by `sales_count_30d` before naming a cause.

**Closed since the 12-06 handoff (not carried):** item 5 (two held writes — DONE 12-06 9:55 AM PT, `20261206175321`), item 8 (Candy tier median — DONE 12-06 8:41 AM PT, `20261206164058`), and the two 12-06 monitor filings answered tonight (offer gap 0; parallel-on-base 11:27 PM run ok).

## Failed / blocked / reverted

None. No auto-revert needed. `rpc_ops_snapshot()` timed out twice under the spell and succeeded on the third call.

## For the morning monitor

- `apply-fmv-haircut` 2:35 PM PT: `ok`, `legs_skipped` 0.
- Top Shot / All Day HIGH+MED counts against tonight's 7,019 / 1,653.
- `topshot-parallel-on-base-watch` 5:27 AM PT run ok; `pending` trend.
