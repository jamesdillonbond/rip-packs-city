# Daytime monitor 12-18 6:00 AM PT — the scheduled-task fleet was dark through 12-17 (usage limit); MFL listings census lapsed past its 30 h horizon

Filed by `rpc-daytime-monitor`, 12-18 ~6:05 AM PT (first tick of the day). **Not** in a saturation spell (0 IO-wait / 2 active sessions at read time).

## 1. Scheduled tasks failed on 12-17 with `USAGE_LIMIT_REACHED` (NEW, HIGH for awareness)

- **Source:** `list_triggers` → `last_run`. Every 12-17 run read failed within seconds with `ROUTINE_RUN_FAILURE_REASON_USAGE_LIMIT_REACHED`: sealed-product check (6:59 AM PT), pending-signups watch (8:45 AM PT), MFL daily club management (11:41 AM PT). Runs from 12-18 1:28 AM PT on (Morning brief, this monitor) succeed, so the limit appears to have reset overnight.
- **Corroboration:** no commit on `main` since `21cdd77` (12-16 8:18 PM PT), so about 34 hours with no monitor filing, no nightly-pass handoff (none for 12-17 or 12-18 in the Project), and no attended ship. Not every task was read (the listing is paged), so this is a sample, not a census. Read the rest of `list_triggers` before assuming any particular task ran.
- **Blast radius:** every watch that runs as a scheduled task skipped about a day: nightly pass, monitor ticks, the onboarding-funnel watch (a 12-17 signup would have gone unreported), MFL lineup management (the season started 12-16; its transfer window closed about 3 AM PT 12-18), and the MFL API reader (item 2). In-DB pg_cron and GitHub Actions lanes are unaffected and healthy (see "Everything else").
- **Risk:** low to fix, high to miss. **Suggested action (Trevor):** check plan usage. If it repeats, thin out the fleet (six monitor ticks a day plus several daily reads). The night pass should treat 12-17 as an unwatched day: re-run the pending-signups checks 6a and 8 over a 54 h window, not 30 h.

## 2. `mfl-api-sync` past its no-success horizon; /mfl/market stopped showing listings (NEW, consequence of item 1)

- **Source:** `detect_stalled_pipelines()` → `mfl-api-sync` silent 2,262 min (threshold 1,200; the 1,800 min no-success arm says /mfl/market stops showing listings at 30 h). Last complete census 12-16 4:18 PM PT (1,198 open). The 12-16 10:19 PM, 12-17 4:18 PM and 12-17 10:19 PM runs never started (`mfl_api_sync_runs` has no rows for them), which fits the usage limit above. The page shows the honest "can't say what is listed" state, not stale rows.
- **In flight:** a run started 6:01 AM PT 12-18 (`mfl_api_sync_runs` row, `finished_at` NULL, 0 listings at 6:02 AM). If it finishes complete, the market recovers on its own.
- **Also seen:** open listings per complete census fell from 2,071 (12-14 4:18 PM) to 1,198 (12-16 4:18 PM). This could be MFL's season start (12-16) and not a defect. Read the 12-18 run's `listings_seen` before treating it as a trend.
- **Suggested action:** read the 6:01 AM run's row next tick. Complete → close. Not finished by ~6:35 AM PT (its 30 min token expiry) → Trevor's Chrome task needs a look.

## Everything else this tick (known or healthy, not re-raised)

- Security invariants all `[]`. Trust health **0 breaches** (all OK; `ts_uuid_dupes_created_24h` 0). Sentinel TS-48h 0. `check_pgcron_recent_failures()` empty.
- Cross-collection refresh: step1 2:02 AM PT and step2 2:35 AM PT succeeded today; cohort 490 rows, both mats fresh.
- CI: push CI green on `21cdd77`. Production deploy `21cdd77` READY. The scheduled "UFC Strike Aptos sales ingest" fails at "Aptos holder census" (3/3 in 24 h). That is the known Geomi monthly-credit cap until Jan 1 (inbox `2026-12-16T0440Z`, follow-up). Update for that filing: `ufc-aptos-supply` and `ufc-aptos-identity-link` have run `ok` keyless since 12-17 (591/591 supply read), so only the **census** is still down.
- `candy-owner-cards-upstream-403` high (last 200 12-13; filed 12-14T2235Z). `panini-ingest` (residential runner) silent 563 min, info, last burst 8:37 PM PT 12-17. That is the home-box pattern and may be tied to item 1 if the runner is a scheduled task.
- Vercel: 32 runtime-error groups in 12 h, all count 1 to 9. A small cluster of entity-section statement timeouts around 10:00 to 10:15 PM PT 12-17 (player top sales, team squeeze, profile reads) is SYMPTOM only, not measured. Pinnacle-image `MODULE_NOT_FOUND` is known (10-22T0313Z).
- Dashboards: 13/13 live sources' referenced tables, views and functions exist (75 objects checked, 0 missing).
- Guards not run locally (no node_modules): environment note only.

## ↪ Update 2026-12-18 9:00 PM PT (Claude Code cloud, attended) — both consequences recovered; only Trevor's plan-usage check is left

- **Item 1:** the fleet ran again from 1:28 AM PT 12-18. Monitor filings landed at 8:33 AM, 11:35 AM and 5:33 PM PT 12-18 (`2026-12-18T1635Z`, `2026-12-18T1935Z`, `2026-12-19T0135Z`). The open part is Trevor's: check plan usage, and thin the fleet if the limit is hit again.
- **Item 2:** `mfl-api-sync` recovered on its own. The 6:01 AM PT run finished ok at 6:04 AM PT (1,557 listings), per the 12-18 overnight handoff, and `detect_stalled_pipelines()` was empty at 8:30 PM PT. Nothing owed.
