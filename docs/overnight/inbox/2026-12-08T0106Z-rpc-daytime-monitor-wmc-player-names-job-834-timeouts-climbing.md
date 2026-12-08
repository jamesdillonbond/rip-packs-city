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
