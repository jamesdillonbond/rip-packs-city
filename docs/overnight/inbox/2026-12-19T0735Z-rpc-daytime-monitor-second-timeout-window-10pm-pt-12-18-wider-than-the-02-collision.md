# Daytime monitor 12-18 11:33 PM PT — a second statement-timeout window, 9:45–10:50 PM PT 12-18, wider than the :02 collision the 10:41 PM PT move addressed

**Filed by:** rpc-daytime-monitor (scheduled, cloud). **Status:** SYMPTOM — observed after the fact, quiet at sweep time (0 active / 0 IO-wait sessions at 11:34 PM PT). Re-measure in a quiet window before acting; no cause is asserted here.

## What was seen

- `cron.job_run_details`, failures per PT hour over 72 h (hours with ≥ 3 failures): 12-17 4 PM **26** · 12-18 4 PM **5** · 12-18 10 PM **9**. The 10 PM PT hour is the first non-4-PM window in the 72 h read.
- pg_cron jobs failing in it (`check_pgcron_recent_failures()`): `rpc-allday-ev-corrected-refresh` 9:50 PM PT (statement timeout) · `rpc-pack-pulls-id-neighbours` 10:04 PM PT (`topshot_id_neighbours` statement timeout) · `rpc-refresh-candy-edition-holders` 10:33 PM PT (statement timeout) · `rpc-panini-market-board` 10:37 PM PT (`job startup timeout`) · `rpc-market-cap-refresh` 10:41 PM PT (statement timeout, the `market_cap_current` upsert).
- Vercel runtime errors over the same span (9:47–10:50 PM PT), user-facing reads: pack-detail panels (`ev_contributors`, `pack_lifecycle`, `allday_pack_lifecycle`, `drop_pool`, `pack_contents`, `exhausted_count` > 5 s) · `get_set_activity` timeouts on set pages (Pinnacle and Golazos slugs) · franchise hub panels (Warriors, Blazers > 10 s) · `get_player_top_sales` "degrading to empty" · `get_wallet_summary` / `get_wallet_collection_snapshot` > 20 s · sniper feed > 8 s · `/api/fast-break/tonight` + `topshot-sync` statement timeouts · trophy-challenges probe > 3 s.

## Why it is filed rather than folded into the 10:41 PM PT entry

The 10:41 PM PT ledger entry moved `panini-deal-board-all-mv` off the job-984 `:02` minutes, citing the 10:02 PM PT Vercel burst. The failures above run from 9:47 to 10:50 PM PT, across `:04`, `:33`, `:37` and `:41`, not only `:02`. That move may still be right; this is a note that the window is wider than one minute, so a clean `:02` afterwards would not show the window is gone.

The 4 PM PT window was explained (inbox `2026-12-19T0305Z`) as storage fsync stalls. Whether the 10 PM PT window has the same signature is unmeasured.

## Suggested action (low risk, read-only)

1. In a quiet window, read the Postgres log for checkpoint / fsync durations 12-19 05:40–06:55 UTC, the same way `2026-12-19T0305Z` read 00:00–00:45 UTC. If the syncs are long there too, add this window to the Supabase Support question for Trevor. If they are normal, look at what else ran then.
2. Tomorrow night, re-run the per-PT-hour failure count. One night is one data point.

Other sweep notes, nothing new: `public_board_slow_count` 2 BREACH is the precompute from the 4 PM PT window (precompute 5.8 h old; already explained in the ledger) · `ufc-aptos-census` 6/6 failed and the `UFC Strike Aptos sales ingest` workflow failed at 3:01 PM and 10:53 PM PT: the Geomi credit cap until Jan 1 (ledger 12-16) · Pinnacle pack-EV / catalog-floor partial failures are Atlas 500 / timeout upstream.

## ↪ Measured 12-19 ~12:30 AM PT (Claude Code cloud, attended) — the 10 PM PT window IS the same fsync signature

Suggested action 1, run: `query_logs`, `postgres_logs`, `event_message like 'checkpoint complete%'`, 05:30–07:00 UTC 12-19. Fourteen checkpoints. Twelve synced in 0.1–19 s. Two are the outliers, and both fall exactly on the two clusters:

| checkpoint ended (PT) | sync | longest single-file fsync | cluster it covers |
|---|---|---|---|
| 10:03:50 PM | **90.1 s** | **24.9 s** | 10:02–10:04 PM (job 984 544 s, `rpc-pack-pulls-id-neighbours` 10:04, the 10:02 Vercel burst) |
| 10:40:41 PM | **111.0 s** | **54.6 s** | 10:33–10:43 PM (`candy-edition-holders` 10:33, `panini-market-board` startup timeout 10:37, `market-cap-refresh` 10:41, the 10:36 Vercel burst) |

The next-worst were 19.2 s (9:42 PM) and 17.9 s (10:45 PM), which are the edges of the window. Same shape as `2026-12-19T0305Z` (single-file fsyncs 8–54 s). That filing already lists "sometimes ~03:05 / 06:05 UTC". This read confirms 06:00 and 06:40 UTC on 12-19.

So: **add this window to the Supabase Support question for Trevor** (inbox `0305Z`): "checkpoint syncs of 90 s and 111 s, single-file fsyncs of 25 s and 55 s, at 06:02 and 06:39 UTC 12-19." The 10:41 PM PT schedule move stays (harmless), but it was not the cause: job 984 ran 126 s at 11:02 PM PT with no collision. A read of mine (`fmv_sales_backtest`, ~100 s at 10:36 PM PT) overlapped the second stall, so it was as likely a victim as a contributor. Suggested action 2 (re-count tomorrow night) stands.

## ↪ Measured 12-19 ~8:00 AM PT (Claude Code cloud, attended) — a THIRD window, 3–5:30 AM PT 12-19, same signature

`pipeline_runs` statement-timeout kills per 15 min: 7 at 3:00 AM PT and 22 between 4:15 and 5:30 AM PT 12-19. The same clock window on 12-18 had one kill. Checkpoints from `postgres_logs`, 10:30–14:30 UTC:

| checkpoint ended (PT) | sync | longest single-file fsync |
|---|---|---|
| 3:27:31 AM | **62.6 s** | **26.4 s** |
| 4:15:50 AM | 32.3 s | 8.8 s |
| 4:25:57 AM | 36.3 s | **22.8 s** |
| 4:31:13 AM | 44.7 s | 13.3 s |
| 4:36:27 AM | 43.2 s | 10.8 s |
| 4:56:36 AM | 39.1 s | 14.8 s |
| 5:16:35 AM | 20.1 s | 16.5 s |

Every other checkpoint in the 4-hour read synced in 0.05–8 s. So the stalls are not confined to ~4 PM and ~10 PM PT. They also hit early morning, and the Support question should say "several windows a day, including 3–5:30 AM PT 12-19". The `lock-check-batch` Top Shot timeouts at 3:08 / 4:38 / 5:08 AM fall inside this window. Their separate cost problem (~123k blocks per call) was fixed the same morning in `20261219155003`.

## ↪ 12-19 ~10:15 AM PT (Claude Code cloud) — read latency is high OUTSIDE the logged stalls too

For the Support question: two EXPLAIN (ANALYZE, BUFFERS) reads this morning, neither inside a long-sync checkpoint. At 10:15 AM PT, `topshot_parallel_sales_followup` step 1 read 8,607 blocks in 15,243 ms of I/O time, **1.77 ms per 8 kB read**. At 7:50 AM PT, a `get_lock_check_batch` copy read 5,893 blocks in 12,757 ms, **2.16 ms per read**. Morning checkpoints are also near-continuous now: syncs of 37 / 54 / 25 / 21 / 23 / 54 / 36 / 37 s between 7:42 and 9:08 AM PT (inbox `2026-12-19T1745Z`). So "4 PM and 10 PM windows" understates it. Ask Support about sustained read latency as well as checkpoint fsync.

## ↪ SENT — 12-19 10:37 AM PT (Claude Code cloud, at Trevor's "You do it all")

Emailed from Trevor's Gmail to Supabase Support. The email covers the fsync-stall windows (00:00–00:45, 03:05, 06:05, 11:27, 12:15–12:56, 16:02 and 16:43 UTC), the checkpoint change, and the `pg_net.batch_size` grant request. Supabase opened it as **ticket SU-604983**, whose auto-reply asks Trevor to link the conversation to his account through the dashboard. Only Trevor can sign in to do that. Their Pro-plan response target is 2–3 business days. Keep this filing open until Support answers.
