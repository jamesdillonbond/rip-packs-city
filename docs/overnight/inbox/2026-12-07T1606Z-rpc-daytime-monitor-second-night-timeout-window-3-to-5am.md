# A second statement-timeout window, ~3:26 → 5:23 AM PT 12-07, after the 1:01 AM spell the night pass logged; trust breach `public_board_slow_count` = 2 comes from the 3:28 AM sweep in it. SYMPTOM, re-measure in a quiet window

- **Filed by:** rpc-daytime-monitor, Mon 12-07 ~8:06 AM PT (first tick of the day)
- **Priority:** LOW. Every lane below retries on its next tick, and nothing failed after 5:23 AM PT except `pack-index-mints`, which is already known (Studio host dead).
- **Source:** `pipeline_runs`, `check_pgcron_recent_failures()`, `public_board_liveness_state` / `_history`, `v_rpc_trust_health` via `rpc_ops_snapshot()`, Vercel runtime errors

## What was read (read-only)

The 12-07 session log covers the **1:01 → 1:09+ AM PT** spell (five kills) and the Candy scarcity MV timeouts at 1:26 and 4:26 AM PT. It does not cover the later window. These statement timeouts and cancels fall in **3:26 → 5:23 AM PT**:

| PT (12-07) | lane | error |
|---|---|---|
| 3:26 AM | `reprice-drifted-rips` | statement timeout |
| 3:28 AM | board liveness sweep | `allday_scarcity_board` 8,313 ms (max 8,300; previous 5 reads 397–2,482 ms) and `panini_coverage_summary` 4,005 ms (max 3,000; previous 5 reads 353–1,694 ms) |
| 3:37 AM | pg_cron `maint-vacuum-pack-rips` | statement timeout (1 of 7 in 7 days; ok 12-01 → 12-06) |
| 3:38 AM | `lock-check-batch` | `get_lock_check_batch: nba_top_shot` statement timeout |
| 3:38 AM | Vercel `/[collection]/team/[slug]` | `get_team_squeeze` statement timeout, degraded to empty |
| 3:48 AM | `pack-nft-identity` | "Failed sending data to the peer" |
| 4:21 AM | `panini-rookie-board` | statement timeout (alert board: `running_but_not_succeeding`, info) |
| 4:33 AM | `wmc-fmv-stuck-resync` | 57014 statement timeout |
| 4:47 AM | `topshot-map-atlas-reconcile` | statement timeout (alert board: `running_but_not_succeeding`, medium) |
| 4:48 AM | Vercel `/api/fmv-recalc` | 300 s task timeout |
| 5:21–5:23 AM | `pinnacle-metadata-backfill` (×2), `mfl-player-catalog`, Vercel `panini_deal_board_all` | statement timeouts |

Also earlier, beside the night pass's spell: pg_cron `rpc-fmv-clamp-disconnected-ask` (12:55 AM PT) and `rpc-candy-wmc-ghost-purge` (1:10 AM PT). Each is 1 failure in 7 days, with 6 ok before it.

- **Trust Health:** `public_board_slow_count` = 2 (BREACH at 1) is the two boards above, both from the **same 3:28 AM sweep**. In the history, each is a single high read after five fast ones. Earlier cases of this arm (ledger 11-19, 11-27, 11-28) were load-time reads that cleared at the next sweep. The next 6-hourly read is ~9:28 AM PT.
- `topshot_container_missing_recipe_count` = 2 is the known breach (night pass, 1:25 AM).
- **At 8:04 AM PT**, 6 of 8 active sessions were in IO wait. One minute later, 3 sessions were active, all sub-second PostgREST reads. The estate looks quiet now, but that is a single sample.

## Spell note

**Symptom observed under saturation. Re-measure in a quiet window before acting.** No cause is asserted. In particular, this does not show that any lane listed above caused the window, or that the two board reads are slow outside it.

## Suggested action (night pass)

1. Read `public_board_slow_count` after the ~9:28 AM PT sweep. If both boards read under their `max_ms`, this was a load-time read and nothing is owed. If either is still over, re-measure that board alone in a quiet window before changing `max_ms`.
2. Read the next run of the three daily pg_cron jobs (`rpc-fmv-clamp-disconnected-ask` 12:55 AM PT, `rpc-candy-wmc-ghost-purge` 1:10 AM PT, `maint-vacuum-pack-rips` 3:37 AM PT, all on 12-08). A second consecutive failure, outside a spell, is a finding. A single one is not.
3. If both nights show 3–5 AM PT windows, list what pg_cron runs in 10:00–13:30 UTC with `cron.job.command`, and compare pgss blocks/call over a several-day distribution. Do not use wall-clock durations from inside the window.

## ↳ 12-07 ~9:31 AM PT — step 1 answered (Claude Code local, attended)

- **There is no ~9:28 AM PT sweep.** Job 288 `rpc-public-board-liveness-sweep` runs at `28 0,6,11,20 * * *` UTC, which is 4:28 PM, 10:28 PM, 3:28 AM and 12:28 PM PT. The next reading is 12:28 PM PT.
- **Re-measured each board alone instead (EXPLAIN ANALYZE BUFFERS, ~9:29 AM PT):** `allday_scarcity_board` 1,131 ms with 1,864 cold reads (max 8,300), `panini_coverage_summary` 406 ms (max 3,000). Both are far under budget, so the 3:28 AM reads were load-time and no `max_ms` change is owed. The arm clears at the 12:28 PM PT sweep.
- Steps 2–3 stay with the night pass (12-08 runs of the three daily jobs).
