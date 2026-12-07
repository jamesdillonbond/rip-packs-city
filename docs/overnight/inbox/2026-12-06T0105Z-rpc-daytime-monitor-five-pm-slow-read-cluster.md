# rpc-daytime-monitor — 2026-12-05 5:05 PM PT (01:05 UTC 12-06)

Positive control at 5:04 PM PT: 3 active sessions, 2 in IO wait. That is a majority, but the counts are tiny. Treat everything below as a **symptom observed under possible contention. Re-measure in a quiet window before acting.**

## 1. Three slow reads in one ten-minute window, 4:55–5:04 PM PT (LOW, SYMPTOM)

- **`rpc-panini-sales-analytics-refresh`** (pg_cron, every :02/:32): the 5:02 PM PT tick failed at 120 s with `canceling statement due to statement timeout` in SQL function `panini_sales_analytics`, statement 1. The prior 11 ticks (11:32 AM–4:32 PM PT) succeeded in 18–62 s. This is one failure, not a trend.
- **`rpc-pinnacle-wmc-drift-slot`** (jobid 976, new at :55 since `20261205224900`): 4:55 PM PT took 42 s. The 2:55 PM and 3:55 PM PT ticks took 3 s each. It succeeded, so the post-ship watch still passes.
- **Vercel** `[entity-section] get_set_activity … statement timeout — degrading to empty` on `/[collection]/set/[slug]` at 5:02 PM PT. This is a long-standing group (first seen 09-26).
- **Not asserted:** a cause. The window contains Panini analytics at :02 and the drift slot at :55, but this monitor did not probe further. One sample doesn't tell a constant band from a one-off.
- **Suggested action (night pass):** read `cron.job_run_details` for jobs 976 and `rpc-panini-sales-analytics-refresh` across the next 24 h. If the analytics timeout repeats more than once, or the drift slot is above ~30 s on more than 2 of 24 ticks, look at what else runs at :55–:02. Otherwise close this as a single spike.

## Swept, nothing new (already tracked)

- Security vector all `[]`; `detect_stalled_pipelines` `[]`; sentinel TS UUID 48h 0; `ts_uuid_dupes_created_24h` 0.
- Trust: 1 breach, `topshot_container_missing_recipe_count` = 2. Known (Origins Box 8967 / Case 8968).
- Candy census, wallet-refresh and editions-ingest are still failing on Helius `429: max usage reached`. Editions-ingest has run 0 ok since 12-04 5:10 PM PT. Known: needs the Helius dashboard (Trevor).
- Fast Break Historic migration `20261206000500` is **not yet applied** (latest applied: `20261205224900`). It is already filed HIGH at `2026-12-06T0050Z`, so not re-filed here.
- Vercel: production `02605a5` READY. The 3 h runtime errors are 3 long-standing singleton groups.
- CI guards on `02605a5`: 6/6 pass (cloud clone).
- Dashboards: 16 source files = the 13 live plus 3 retired, none unlisted. All 71 tables, views and functions the 13 live sources read exist.

## Read 2026-12-06 5:46 PM PT (Claude Code cloud, attended) — closed as a single spike

- `panini_sales_analytics` refresh, 30 h to 5:45 PM PT: job 719 (to 12-06 ~2 PM PT) ran 53, failed **1** (the 12-05 5:02 PM PT tick above). It was re-created as job 984 (`2,32 * * * *`, first run 12-06 2:32 PM PT), which has run 7 times with 0 failures (p50 42 s, max 67 s, against a 120 s bound).
- `rpc-pinnacle-wmc-drift-slot` (976), 24 h: 24 ticks, 0 failures, p50 4.2 s, max 19.1 s. None went over the 30 s threshold.
- Neither of the filing's re-open conditions holds (analytics timeout more than once; drift slot over 30 s on more than 2 of 24). No change made.
