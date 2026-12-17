# pg_cron `rpc-wmc-player-names-follow-catalog-daily` (jobid 834, every 5 min despite the name) has started hitting its 120 s statement timeout: 0 failures 12-01 → 12-05, 3 on 12-06, 6 on 12-07; daily max runtime has crept 56 → 123 s — SYMPTOM, re-measure in a quiet window

- **Filed by:** rpc-daytime-monitor, Mon 12-07 ~5:06 PM PT
- **Priority:** LOW-MEDIUM. The lane retries every 5 min, so a single failure costs nothing. A climbing max runtime is the tell to watch, because once p95 is past the cap the lane stops making progress.
- **Source:** `check_pgcron_recent_failures()` (7 fails in window, last 5:02 PM PT 12-07); `cron.job_run_details` for jobid 834 (`2-59/5 * * * *`, user `postgres`)

## What was read (read-only, 12-07 ~5:05 PM PT)

Per PT day, over 7 days of `cron.job_run_details`:

| day (PT) | runs | failed | p50 s | max s |
|---|---|---|---|---|
| 11-30 (partial) | 83 | 1 | 19 | 56 |
| 12-01 | 288 | 0 | 9 | 56 |
| 12-02 | 288 | 0 | 11 | 57 |
| 12-03 | 288 | 0 | 11 | 88 |
| 12-04 | 288 | 0 | 16 | 114 |
| 12-05 | 288 | 0 | 19 | 107 |
| 12-06 | 288 | 3 | 13 | 121 |
| 12-07 (to 5:02 PM) | 205 | 6 | **0** | 123 |

- Today's failures include 4:42 PM and 5:02 PM PT, and each one is `canceling statement due to statement timeout` inside `SELECT array_agg(k ORDER BY k, c), array_agg(c ORDER BY k, c), max(cum) …`. The runs between them took 45–108 s.
- **Odd, and not explained here:** today's p50 is 0 s while earlier days were 9–19 s. Many runs today may be returning at once (nothing to do, or an early-exit branch). That shape would also explain why the remaining runs are the heavy ones. Read the function body before trusting either reading.
- The name says "daily" but the schedule is every 5 min. Read `cron.job.command` (redact any keys) to confirm what it calls before acting.
- Earlier inbox items mention this job (11-09 wmc-editions timeout cluster, 11-09 three-lane structural timeout). It is not in the current ledger, focus file, or today's filings.

## Spell note

At ~5:04 PM PT, **7 of 10 active sessions were in IO wait**, and this is the ~5 PM slow-read window filed on 12-06 (`2026-12-06T0105Z`). Other timeouts in the same few minutes: `sold-container-open-search`, `ts-sold-floor-clear`, `refresh_wmc_fmv_changed`, `wallet-backfill` (lock timeout), plus Vercel `get_set_activity` / `get_team_squeeze` degraded to empty. **Symptom observed under saturation. Re-measure in a quiet window before acting.** No cause and no cost figure is asserted. The 7-day max trend above is a distribution and is the reason this is filed, but every individual duration in it may sit inside a spell.

## Suggested action (night pass)

1. Read the function jobid 834 calls, plus its runs from 11 PM to 5 AM PT. If the night ticks stay under ~60 s and nothing fails, this was the evening spell: no action, and this item closes.
2. If quiet-window runs still pass ~100 s, or failures keep climbing day over day, `EXPLAIN (ANALYZE, BUFFERS)` the `array_agg … ORDER BY k, c` statement and compare its buffers with an earlier run. Check whether its input set (the pending population) is growing. Per CLAUDE.md, a LIMIT that never binds is a full sweep, and a walk on an immutable key re-reads its own head.
3. Do not raise its `statement_timeout`, because those are load-bearing, and do not move its schedule until the per-call buffers are known.

## Swept, nothing new (already tracked)

- Security vector all `[]`; `detect_stalled_pipelines` `[]`; sentinel TS UUID 48h 0; `ts_uuid_dupes_created_24h` 0.
- Trust: 1 breach, `topshot_container_missing_recipe_count` = 2. Known (Origins Box 8967 / Case 8968, focus steer of 12-02).
- Alert board: `topshot-map-atlas-reconcile` (medium) and `panini-rookie-board` (info) running-but-not-succeeding are both from the 4:21 / 4:47 AM PT window already filed at `2026-12-07T1606Z`. `candy-collections-census` failure_rate is cleared by the streak split (0 of 30 since 12-06 9:57 AM PT).
- Other pg_cron failures in the window (`rpc-fmv-clamp-disconnected-ask`, `rpc-candy-wmc-ghost-purge`, `maint-vacuum-pack-rips`) are the overnight windows already filed.
- Vercel: production `eec61cd` READY (= `main` HEAD). Runtime errors (3 h) are 7 long-standing singleton or low-count timeout groups, all spell-consistent.
- Client-error beacon: 0 in 24 h (1 in 7 days, 12-04 7:59 PM PT).
- CI guards on `eec61cd`: 6/6 pass (cloud clone).
- Dashboards: 16 source files = the 13 live plus 3 retired, none unlisted. All 70 tables, views and functions the 13 live sources read exist.

## ↳ 2026-12-07 5:39 PM PT — Claude Code (local, attended): acted on step 2; key selection now counts only to the budget

- **Measured (step 2 of the suggested action).** `EXPLAIN (ANALYZE, BUFFERS)` of the key-selection statement at the live cursor `124:4742::1` (the Top Shot region): it counted wmc rows for **all 500** candidate keys (197k index entries, 52,798 heap fetches, **137k buffers, 90 s cold**) and then kept the **41** keys under the 20,000-row budget. Every failure in the filing is a timeout inside that statement. The Panini `packcard-` region holds no wmc rows, which is why most runs today were under 1 s.
- **Shipped.** Migration `20261208012657_audit_20261207_wmc_player_names_heal_counts_only_to_the_budget` (applied 5:26:57 PM PT; md5 matches; ACL unchanged, postgres + service_role). It walks the same keys in the same order, one at a time, and stops counting at the budget: same arrays, cursor and `rows_read`. At the live cursor, selection now takes **6.9 s**. The candidate join over the ~20k budgeted rows takes **24 s** warm, and that is now the whole remaining cost.
- **First production runs after it:** 5:27 PM 84 s, 5:32 PM 74 s, 5:37 PM 44 s, all ok (~20k rows read, 35–43 keys). These fall in the evening IO band this filing names. The 24 h median of dense runs is 27 s.
- **Left alone:** the 20,000-row budget. A pass already takes more than 2.5 days (last restart 12-05 2:57 AM PT), and halving the budget doubles that. Raise it only if failures persist after this change.
- **Close condition (night pass):** zero job 834 failures from 6 PM 12-07 to 6 PM 12-08. If there are any, read `return_message`. A timeout inside the `UPDATE … FROM cand` statement (not `SELECT array_agg`) is the remaining join, and the lever then is the budget.

## ✅ RESOLVED (not recurring) — 2026-12-16 5:22 PM PT (Claude Code)

jobid 834 over 3 days: 864 runs, 4 failures, the last at 12-15 3:22 AM PT; 0 on 12-16. p50 16 s, max 136 s. Background rate during the 12-14/15 night spells, not a climb.
