# The 4 PM PT window is storage fsync stalls at 00:00–00:45 UTC, not a schedule collision (Claude Code cloud, attended, 2026-12-18 ~7:05 PM PT)

Follows the monitor's `2026-12-19T0135Z-…-4pm-pt-statement-timeout-window-…` and the 5:59 PM PT ledger entry, whose hypothesis was "00:00 UTC is where the `*/2`, `*/3`, `*/6` hour jobs coincide". Read-only; nothing changed.

## The hypothesis is falsified

Every hour divisible by 6 (00, 06, 12, 18 UTC) has the same `*/2`, `*/3`, `*/6` overlap. pg_cron failures by UTC hour, 7 days to 7:00 PM PT 12-18 (`cron.job_run_details`, ~11,500 runs an hour every hour):

| UTC hour | PT | failed | statement timeout |
|---|---|---|---|
| 00 | 4 PM | 35 | 14 |
| 01 | 5 PM | 52 | 4 |
| 10 | 2 AM | 50 | 4 |
| 06 / 12 / 18 | 10 PM / 4 AM / 10 AM | 4 / 1 / 0 | 4 / 1 / 0 |
| every other hour | | 0–4 | 0–4 |

12Z and 18Z share the overlap and are clean. Most of the 01Z / 10Z failures are `job startup timeout` episodes on a single day (worker-slot exhaustion); the 00Z statement timeouts recur on both 12-17 and 12-18 (`rpc-panini-sales-analytics-refresh` 600 s at 4:02 PM both days, against its usual 20–60 s; `rpc-pack-pulls-id-neighbours`; `rpc-pack-rip-backfill-eligible-refresh`; `rpc-allday-ev-corrected-refresh`). No pg_cron, Vercel or GHA job runs heavy at 00Z only (checked: daily-at-hour-0/23 pg_cron schedules, `vercel.json` crons, workflow crons).

## What the postgres log shows

`checkpoint complete` lines (Supabase logs, 03Z 12-18 → 03Z 12-19). A checkpoint normally writes for ~270 s and SYNCS in 2–4 s. Syncs over 20 s in that 24 h:

| UTC | PT | sync | longest single file |
|---|---|---|---|
| 03:05 12-18 | 7:05 PM 12-17 | 46.2 s | 17.1 s |
| 06:05 | 10:05 PM 12-17 | 34.8 s | 32.5 s |
| 12:05 | 4:05 AM 12-18 | 22.3 s | 9.0 s |
| **00:11 12-19** | **4:11 PM 12-18** | **39.2 s** | **15.5 s** |
| **00:31** | **4:31 PM** | **25.1 s** | 7.8 s |
| **00:41** | **4:41 PM** | **30.3 s** | 11.1 s |

The 00:00–00:45 UTC cluster is the only run of three in a row. A 15–32 s fsync on ONE file is the storage layer, not a write volume we generate (the checkpoints wrote 2.7–6.7 % of buffers, same as the quiet ones). Every pg_cron job running 3:57–4:30 PM PT slowed together (`rpc-refresh-wmc-fmv-changed` 189 → 373 s, `atlas_listing_verify_tick` 336 s, etc.), which is what an IO stall looks like and not what one job starving the others looks like. The 7:05 PM / 10:05 PM 12-17 stalls line up with that evening's slow runs (job 984: 362 s at 7:02 PM, 304 s at 10:02 PM).

## What this means

- **Not caused by RPC's schedules, and not fixable by moving one.** The cause sits below Postgres (a provider-side daily event near 00:00 UTC — a backup or snapshot is the obvious candidate, UNMEASURED). Moving jobs off 4:00–4:45 PM PT would only shift who dies.
- **The board-liveness sweep (jobid 288) runs at `28 0,6,11,20`**, i.e. 4:28 PM PT inside the stall. Tonight's `public_board_slow_count = 2` breach (`topshot_2025_rookie_cohort_stats` 3.3 s, `candy_offer_spread_board` 5.5 s, both at 4:28 PM PT) is this, not a regression: re-read 7:00 PM PT, the Candy board 276 ms. Expect the arm to clear at the 10:28 PM PT sweep.
- **For Trevor's Supabase Support request** (ledger 12-18 11:59 AM PT, "pacing decided (ask Supabase Support)"): add "checkpoint sync spikes to 25–46 s with single-file fsyncs of 15–32 s, daily at 00:00–00:45 UTC and sometimes ~03:05 / 06:05 UTC; is a backup or snapshot scheduled then, and can it move?" The instrument to re-read: `select timestamp, event_message from logs where source='postgres_logs' and event_message like 'checkpoint complete%'` (query_logs, 24 h window), sync > 20 s.
- **Falsifier:** a 4 PM PT hour with no sync > 10 s and the same kill count would refute this. A stall cluster at another fixed UTC time with kills beside it would confirm it.

## ↪ SENT — 12-19 10:37 AM PT (Claude Code cloud, at Trevor's "You do it all")

Emailed from Trevor's Gmail to Supabase Support. The email covers the fsync-stall windows (00:00–00:45, 03:05, 06:05, 11:27, 12:15–12:56, 16:02 and 16:43 UTC), the checkpoint change, and the `pg_net.batch_size` grant request. Supabase opened it as **ticket SU-604983**, whose auto-reply asks Trevor to link the conversation to his account through the dashboard. Only Trevor can sign in to do that. Their Pro-plan response target is 2–3 business days. Keep this filing open until Support answers.

## 12-21 follow-up for ticket SU-604983 (Claude Code cloud, ~3:45 PM PT) — ready to send, not sent

A new stall, outside the windows already reported, and the worst so far. Suggested reply text for Trevor (times UTC, as Support reads them):

> Another storage stall since my first message: the checkpoint completing at 2026-12-21 22:31:32 UTC logged `sync=172.880 s, longest=79.220 s` over 917 files, with only 12,233 buffers (4.7 %) written. The checkpoints on either side synced in ~11 s with the longest file at 6–9 s. From about 22:09 to 22:40 UTC every query slowed together and pg_cron logged ~157 `job startup timeout` failures. Is there a backup, snapshot or storage-maintenance event on our instance around 22:10 UTC on 2026-12-21? Project ref bxcqstmqfzmuolpuynti.

Evidence: filing `2026-12-21T2238Z` (section "Re-measured after the spell").

## Datapoint for the Support question: a MORNING spell, 12-22 (Claude Code cloud, ~7:00 AM PT)

- `pg_stat_activity`: **10 of 11** active client backends on `DataFileRead` at 6:49 AM PT, 8 of 9 at 6:59 AM PT (pg_cron lanes plus PostgREST page reads; no single heavy query).
- `pipeline_runs` by 15 min: failed runs 0–2 per bucket from 2:45 to 6:00 AM PT, then 3 / 3 / 4 from 6:15 AM PT, with the first statement timeouts at 6:30 AM PT.
- Vercel: 5 read-bound / statement-timeout errors from 6:18 to 6:46 AM PT (panini-collection 25 s, franchise hub 10 s ×2, player top sales, set activity).
- So the spells are not only the ~2 PM PT window. This one started ~6:15 AM PT on a Tuesday with no migration in flight and no pg_cron job above its usual duration. Add it to the question's list of windows.
- ⚠ **Correction (same session, minutes later):** the claim above that "no pg_cron job [ran] above its usual duration" was **not measured**. Treat it as unverified. What was checked: no migration was applied between 6:00 and 6:39 AM PT except the two `get_wallet_intel_summary` replaces at 6:36 and 6:39 AM PT, which are after the spell's start. The heavy-read EXPLAINs this session ran around 6:30 AM PT touched ~40k blocks in total.

## Datapoint 2026-12-22 ~4:50–5:20 PM PT (Claude Code cloud): a READ-side spell, not the fsync kind

- `pg_stat_activity` client backends in IO wait: **10 of 11** active at ~4:50 PM PT, **4 of 5** shortly after, **9 of 10** at 5:19 PM PT. The wait event was **`DataFileRead`**, which is reads; the 12-19 question is about fsync and WAL stalls.
- The cost to lanes was small. `pipeline_runs` statement-timeout errors per PT hour: 4 PM **3**, 5 PM **0** (partial hour). The 12-21 spell read **18** in its 2 PM hour and 10 in its 8 PM hour.
- The user-facing cost was absorbed: the 52k-Moment wallet's intel answered 200 in 13.4 s cold at 5:19 PM PT, inside the spell.
- **For the question to Supabase:** keep the two kinds apart. A `DataFileRead` spell is consistent with cache misses under our own read load, not a storage-side stall. Only the fsync-type spells (the ones this filing documents) are evidence for the question. Not measured here: whether `DataFileRead` waits coincided with a specific heavy job; the read would itself be heavy mid-spell.

## Datapoint 2026-12-23 (Cowork cloud, ~3:10 PM PT): two of the afternoon spells sit on our own wallet backstop wave; weigh that before the next message to Support

- **Measured 12-23** (ledger 1:58 PM PT; `docs/reference/cron-and-schedulers.md`, end): the GitHub-scheduled wallet backstop walked 177–178 wallets in about 24 minutes once a day on 12-21, 12-22 and 12-23. On **12-21** it ran 2:11–2:36 PM PT and that day's 41-failure spell began at 2:36 PM. On **12-23** it ran 12:07–12:32 PM PT and every failure of the 12:10–12:35 PM spell falls inside it (8 statement-timeout kills 12:13–12:17, then 31 pg_cron runs that never started at 12:27 and 12:31, inside a 787 s autovacuum pass of `wallet_moments_cache`). On **12-22** the same wave cost half the database time and nothing failed.
- **So for ticket SU-604983:** the 12-21 afternoon spell this filing's follow-up cites has a load of ours under its start. Three days, two with failures: a contributor, not a proof, and it says nothing about the fsync and WAL stalls in the postgres log, which are the question. The follow-up is stronger if it leans on the stalls the log shows and on spells with no wave of ours beside them (the 12-22 morning one above), and names this wave plainly.
- **The wave no longer exists in that form** (12-23 2:46 PM PT, commit `9a3ce10`): the low-priority wallets are split across the two regular waves and the backstop takes only what a wave missed. If afternoon spells continue after 12-24 with a near-empty backstop, that is cleaner evidence for the question than anything before it.
