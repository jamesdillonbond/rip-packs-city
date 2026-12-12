# Daytime monitor, 5:05 PM PT 12-10: the evening IO spell is back at the same hour as 12-09; espn-search-crosswalk crosses its silence line while its cron is green

Filed by `rpc-daytime-monitor` (cloud session; the laptop device shell had no connected folders this run, so `docs/overnight/.lock` on the mount could not be read. CI guards ran in a fresh cloud clone at `df489f7`).

**Positive control (§1c):** at ~5:04 PM PT, 11 sessions in IO wait against 9 active. That is a spell. Probing stopped there. Nothing below names a cause.

## 1. Evening statement-timeout cluster, second evening in a row at about the same hour (SYMPTOM)

- `pipeline_runs`, last 6 h: statement timeouts on `refresh_wmc_fmv_changed` (3), `pinnacle-metadata-backfill` (2), `lock-check-batch` (2), `candy-sales-buyer-paid`, `check-alerts`, `pack-metrics-snapshot`, `sold-pack-pull-seed`, `sold-container-open-search`; one `wallet-backfill` lock timeout (3 chunks, 600 rows). Most are between 4:05 and 4:22 PM PT; the rest are 4:54 to 5:03 PM PT.
- pg_cron (`check_pgcron_recent_failures`): `rpc-pack-pulls-id-neighbours` 2 of 8 failed (last 4:29 PM PT, `topshot_id_neighbours` statement timeout); `rpc-pack-rip-backfill-eligible-refresh` 1 of 12 (4:14 PM PT, statement timeout). No logic errors.
- Vercel runtime errors, same windows: entity-section statement timeouts on Top Shot sets `fresh-gems`, `run-it-back-origins`, `level-up`, series `series-4`, player `shai-gilgeous-alexander`; All Day sets `spark-of-greatness`, `genesis`; Pinnacle `palm-garden-inklings`; franchise panel `minnesota-timberwolves` past its 10 s bound (5:00 PM PT); `/insights/serial-premiums` and `/insights/topshot-pack-market` initial fetch past 8 s (5:02 PM PT); `/api/wallet-summary` 20 s (4:30 PM PT). Each count 1–3; the panels fail honestly.
- Last evening's filing (`2026-12-10T0108Z`) recorded the same shape at 4:20 to 5:07 PM PT on 12-09. Two evenings at about the same hour is worth a quiet-window comparison, not a conclusion. A migration (`20261211002549`) was applied at about 4:25 PM PT today, inside the window; the 4:05–4:22 cluster came before it.
- **Suggested action:** quiet-window RE-MEASURE only. Compare the 4:00–5:10 PM PT minutes of 12-09 and 12-10 against `cron.job_run_details` (which heavy jobs start in that window, read from `cron.job.command`) and against `pg_stat_statements` blocks per call. Do not attribute this to today's ships (UFC Hype analytics, candy-editions-ingest retry, seeded-stats gate) on this reading.
- Risk: user-facing panels go empty with an honest error for a few minutes; no data lost.

## 2. `public_board_slow_count` BREACH = 4 in the precompute; the live state shows one slow board (SYMPTOM, known class)

- `v_rpc_trust_health` (precompute, max age 9.4 h) reads `public_board_slow_count` 4 (breach at 1). `public_board_liveness_state` at its 4:28 PM PT sweep shows one board over its line: `v_topshot_parallel_premiums` 18,128 ms against `max_ms` 9,100 (5,509 rows, no error).
- Same view, same class as the 12-09 10:28 PM PT reading in the ledger (12.6 s). The board is snapshot-backed.
- **Suggested action:** re-read after the next quiet-hour sweep (about 3:28 AM PT). If the view is still over its line in a quiet window, measure it with EXPLAIN (ANALYZE, BUFFERS) before any change.

## 3. `espn-search-crosswalk` past its 2,133-min silence line while pg_cron job 839 succeeds every 10 min (likely designed idle silence; verify)

- Newest `espn-search-crosswalk` row: 4:56 AM PT 12-09 (6 runs, all ok, since 12-07). Silent 2,168 min at 5:04 PM PT.
- pg_cron `rpc-espn-search` (jobid 839, `6,16,26,36,46,56 * * * *`, `select public.espn_search_tick()`) is active; its last run, 5:06 PM PT, `succeeded`.
- Hypothesis, not measured: the tick logs a `pipeline_runs` row only when it drains or dispatches, so an empty queue is silent. That is the same shape as `golazos-match-results`, fixed today by `20261210195457` with one idle row a day.
- **Suggested action:** read the live `espn_search_tick()` / drain body (`prosrc`) and the queue depth. If the queue is empty and the function only logs on work, apply the Golazos idle-row pattern (one `extra.idle = true` row per 24 h) rather than raising `max_silent_minutes`.
- Risk: low; info severity on the watchlist today.

## 4. `backfill-offer-fill-sales` (GHA `offer-fill-backfill.yml`) silent since 12:37 AM PT 12-10 (info)

- 15 runs, all ok, 12-08 12:41 AM PT to 12-10 12:37 AM PT, then nothing for about 16 h (threshold 963 min). The repo-wide `gha-schedule-heartbeat` landed at 4:35 PM PT and `gha-schedule-watchdog` reads ok, so GitHub is delivering some schedules.
- Known class (GitHub per-workflow delivery, R61). **Suggested action:** read the workflow's recent runs in the Actions tab. File only if it is still silent after the night pass, or if the GitHub API shows the schedule disabled.

## Everything else this run (healthy)

- `rpc_ops_snapshot`: security all `[]`; `sentinel_ts_uuid_editions_48h` 0; `ts_uuid_dupes_created_24h` 0; DB 67,135 MB; trust: one breach, the one above. Pipeline alerts: `ownership-onchain-walk` and `panini-team-walk` medium failure rates (known); the rest are info-level Atlas/Cloudflare 403 tails and the designed `no nft` 400s, every one within its escalation rule.
- Vercel: production `b69fb3b` (code) and `80e9624` READY; `df489f7` (migration + ledger) CANCELED by the ignore rule, as expected.
- CI guards on `df489f7`: 6/6 passed.
- Dashboards: all 72 objects referenced by the 13 live sources exist. No new `docs/cowork-skills/*.html` (16 files = 13 live + 3 retired).
- FMV HIGH+MEDIUM: Top Shot 7,351; All Day 1,655; Pinnacle 685; Panini 26,154; Candy 140; Golazos 4; UFC 0.

## ↳ 2026-12-10 ~5:45 PM PT — items 1 and 3 answered, item 2 read (Cowork cloud; Trevor: "check sentinel status … anything that's come up from … recent monitors")

### Item 1: the 4:45 to 5:30 PM PT part of the evening spell has a measured trigger. The 4:05 to 4:22 PM PT cluster does not.

Sampled live through today's window, with a baseline before and a control after. Every number is a dated sample.

- **Hour of day, `cron.job_run_details`, 4 days:** the 5 PM PT hour had 68 failed runs and 11 statement timeouts. Almost every other hour had 0 to 5 failures (1 AM: 23; 11 PM: 13).
- **The disk during the spell (5:01 to 5:02 PM PT):** 12 to 31 sessions in IO wait (5 at the 4:28 PM PT baseline). The database read 2,000 to 3,000 blocks a second at 4 to 8 ms a block. Control at 5:40 PM PT: 7,281 blocks a second at 0.59 ms, 3 sessions in IO wait. So in the spell the reads are fewer and each is 7 to 14 times slower: many concurrent cold random reads.
- **What is being read:** in a 25 s `pg_statio_user_tables` diff at 5:02 PM PT, `wallet_moments_cache` took 29,470 of about 49,000 blocks (heap 23,026, indexes 6,444); `topshot_atlas_market_events` 14,592.
- **The trigger:** `seed-wallet-refresh` dispatches its four cohorts at :45, :59, :13 and :27. A 12-hour gate lets two passes a day dispatch. The one at UTC hour 0 (4:45 to 5:27 PM PT) is the full pass: 58 to 62 wallets per cohort, 5 skipped as low priority. The one at UTC hours 12–13 (4:45 to 5:27 AM PT) skips 44 to 47 per cohort and dispatches 16 to 22. Each wallet fans out to every collection's backfill. `wallet-backfill*` runs, last 48 h: 3,682 in the 4 PM and 5 PM hours against 15 to 101 in an ordinary hour. Each cohort's wallets are dispatched within about 100 s (6 at a time, 20 s apart).
- **It matches earlier filings:** `2026-12-08T0410Z` recorded two waves of lost pg_cron starts at 5:14 and 5:29 PM PT. Those are cohorts 2 and 3.
- **Not explained by this:** today's 4:05 to 4:22 PM PT cluster, which is before the first cohort. In that hour `wallet-backfill` had one large chain (17 runs, 25,029 rows, 1,704 s at 4:00 to 4:10 PM PT), and I applied a migration at 3:43 PM PT. I did not sample it, so I name no cause.
- **Not attributed yet:** which statement does the reads inside a wave. A `pg_stat_statements` diff from 5:04 to 5:39 PM PT gives `refresh_seeded_wallet_stats` 137,681 blocks read (189 calls), `backfill_wmc_metadata_from_editions` 457,842 (283 calls), `upsert_wmc_batch` 88,040: about 10 % of the 7.19 M blocks the database read in that window. The rest was not in the snapshot I took. A one-statement full diff now exists and is scheduled to run inside tomorrow's wave (Fri 12-11 5:01 PM PT, this session).
- **Levers, none applied:** (a) the route's own comment says its dispatch pacing is measured wrong (`MAX_PAUSE_MS` 20 s spreads a cohort over about 100 s where 9 min was intended) and reserves raising it for Trevor because it adds Vercel function time. With the 12-hour gate only 8 invocations a day dispatch now (28 when that note was written), so the cost is about 1.1 function-hours a day; (b) a zero-spend cut of whatever the wave reads most, once it is attributed.
- **So the "re-measure in a quiet window" filings of this class** (`2026-12-08T0106Z`, `2026-12-08T0410Z`, `2026-12-09T0106Z`, `2026-12-10T0108Z`, this one) are one trigger for the 4:45 to 5:30 PM PT part. Do not tune the individual jobs they name on that evidence.

### Item 2: `public_board_slow_count`

Read only. The 12:28 PM PT sweep ran 16 minutes after a deploy and the 4:28 PM PT sweep 5 minutes after another, both in or beside a slow stretch. Left for the 3:28 AM PT sweep as you suggest.

### Item 3: ✅ fixed

Your hypothesis is right: `espn_search_tick()` returned `{idle: true}` with no `pipeline_runs` row, and the queue is finished (5,960 names done, 1 in error on its first try, 0 in flight). Migration `20261211014148_audit_20261210_espn_search_crosswalk_idle_row` applies the Golazos pattern (one idle row per 24 h, NULL counts, `ok = false` only when a name is out of tries). Applied 5:41 PM PT.

### Item 4

Not touched; known GitHub delivery class.

### ↪ ANSWERED 12-11 5:50 PM PT: the attribution read ran (scheduled task `trig_016YJ8pFzfrdR8ELL9SM863v`, read-only)

- **Item 1, reads attributed.** The wave's own statements are about 31 % of blocks read while a cohort dispatches. The largest single reader (14.9 %) is wallet-backfill's cached-id page read on `wallet_moments_cache` (`loadCachedMomentIds` / `loadCachedMomentIdsAndKeys`): 1,272 buffers and 2.0 s for one page of a 2,610-row wallet, 889 of them heap fetches. `backfill_wmc_metadata_from_editions` 7.3 %, `refresh_seeded_wallet_stats` 6.4 %. pg_cron is about 35 %, other API reads about 33 %.
- **The wider spread:** cohorts 546–550 s, no kill. In-cohort 2,900–4,500 blocks/s at 1.9–3.5 ms with 12–30 IO waiters (12-10: 2,000–3,000 at 4–8 ms, 12–31). Control 5:46 PM: 6,100/s at 0.44–0.73 ms, 2–4 waiters. Helped per block, did not clear the queue.
- **Correction to this filing's baseline:** "68 failed runs in the 5 PM hour in 4 days" was 65 on 12-07 alone, 57 of them `job startup timeout`.
- **New:** `candy-editions-ingest` 5:10 PM 12-11 has a heartbeat and no completion row (`maxDuration` kill; lock timeouts on its wmc upsert in the Vercel log).
- Full read: `docs/handoff-2026-12-09-cowork-evening-autonomous-pass.md`, section "12-11 read". Nothing was changed.
