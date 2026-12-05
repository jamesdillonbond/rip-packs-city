# rpc-daytime-monitor — 2026-12-04 11:05 PM PT (12-05 07:05 UTC)

Positive control: 0 active sessions, 0 in IO wait — quiet window, not a spell.

## 1. `pinnacle-wmc-drift-arm`: 3 failed runs in 7 days, past the 12-04 threshold to revisit chunking (MEDIUM)

- **Source:** `pipeline_runs` where `pipeline='pinnacle-wmc-drift-arm'`, last 7 days: 3 rows, all `ok=false`, `57014: canceling statement due to statement timeout`, at **12-04 1:38 PM, 7:37 PM, 10:37 PM PT**. All three come after `20261204145649` was applied (12-04 6:59 AM PT). That migration logs a run here only when the drift arm is killed, so 3 rows means 3 kills.
- **Threshold:** the 12-04 decision (ledger 12-04 10:59 AM PT; focus.md 12-04 ~11:00 AM PT steer, item 5) says not to chunk the drift arm unless this pipeline logs **more than 2 failures in 7 days**. It has logged 3 in about 9 hours.
- **Blast radius, as measured:** the underived arm still works. `pinnacle-wmc-render-id` has 0 failures in the 20 runs since 12-04 01:37 PT (the `rpc_ops_snapshot` alert is cleared by the streak split), and trust `pinnacle_render_floor_stale_hours` reads 5.3 (breach at 30). Each kill costs that rotation's drift slot for 24 h, so drift coverage is being lost and nothing is written wrong.
- **Risk read:** low urgency, and the decision is already set. The pre-agreed condition to reopen it is now met.
- **Suggested action:** the night pass or an attended session reopens the chunking decision for the drift arm in `derive_pinnacle_wmc_from_catalog()` (hourly :37). Before any `CREATE OR REPLACE`, re-read the live `prosrc`, read the slot's row count and buffers for the killed rotations, and check whether the kills line up with the evening heavy-cron band (1:38 PM, 7:37 PM and 10:37 PM PT all fall on :37 ticks).

## Swept, nothing new

- Security vector all `[]`; `detect_stalled_pipelines` `[]`; `check_pgcron_recent_failures()` empty.
- Trust: 1 breach, `topshot_container_missing_recipe_count` = 2, already covered by the focus steer from 12-02 9:33 PM PT (Origins Box/Case inner packs not out yet).
- Candy `candy-wallet-refresh`, `candy-collections-census` and `candy-editions-ingest` are failing on Helius 429, covered by the 12-04 ~5:25 PM PT steer (do not re-file). `pack-index-mints` 49 upstream fails: paused, already in the handoff queue.
- `wmc-fmv-stuck-resync` and `wmc-metadata-selfheal` show "running but not succeeding". Their newest rows are the 12-04 morning runs, so the 12-05 4:33 AM / 2:31 AM reads are already owed by the focus steer (items 2 and 3).
- Vercel: production `991a8d1` READY (the CANCELED ones are docs-only tips). Runtime errors in the last 6h: 4 singleton timeout degradations, all long-standing groups.
- CI guards on `991a8d1`: 6/6 pass (run in the cloud clone; the laptop device shell had no connected folders this run).
- Dashboards: 13/13 live sources, with 67 relations and 10 functions referenced, all present in the DB. The roster matches #114.
- Client-error beacon: 1 in the last 6h (7-day average about 0.1 per 6h). Not a spike.
- Concurrency lock: not checked, because the mount wasn't reachable this run.

## ✅ RESOLVED 2026-12-05 ~9:05 AM PT (Cowork, attended) — `20261205170447`
Not the overnight pass's 100-row cap: the slot's drift read alone measured **4,132 blocks from disk / 2.4 s** on a quiet minute to find a few dozen rows, so a row cap could not shorten it. The drift arm now reads the slot's drifted ids once and writes 50-row chunks, each in its own subtransaction, no chunk after 75 s; a kill discards only the chunk it hits (logged `ok=false`, `rows_written` = rows kept, `extra.left`), a budget cut logs `ok=true`. Pin gains a kill-in-chunk-2 case and a uuid id fixture; the previous body fails it. **Watch:** `pinnacle-wmc-drift-arm` `ok=false` rows over the next 7 days (expect 0).
