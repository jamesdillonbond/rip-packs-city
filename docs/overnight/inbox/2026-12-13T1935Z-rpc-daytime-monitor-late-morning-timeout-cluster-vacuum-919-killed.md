# Daytime monitor — Sun 12-13, 11:30 AM PT tick

Filed by `rpc-daytime-monitor` (cloud clone, read-only). Everything else healthy: security invariants all `[]`, `detect_stalled_pipelines` `[]`, 13/13 live dashboards' referenced tables/views/functions exist (no new `docs/cowork-skills/*.html`), CI green on `466605d` (E2E DOM Smoke still running at read time), production deploy READY on `466605d`. Trust health: 1 breach, `public_board_slow_count` = 1 (down from 2; already filed in `2026-12-13T0435Z` and `T1635Z` item 3, not re-filed).

⚠ **Spell control at 11:34 AM PT:** 3 of 6 active sessions in IO wait (not a majority, but not quiet either). Everything below is a SYMPTOM. Re-measure in a quiet window before acting.

## 1. SYMPTOM — job 919 `maint-vacuum-panini-card-serials` killed at the 600 s `cron_heavy` cap, 11:04 AM PT

- **Source:** `check_pgcron_recent_failures()`; `cron.job_run_details` for job 919 (`VACUUM (ANALYZE) public.panini_card_serials`, `4 11,19 * * *` UTC = 3:04 AM / 11:04 AM PT).
- 11:04 AM PT run: failed after 10:00 with `canceling statement due to statement timeout … while vacuuming block 870768`. First failure in at least 7 days; the 13 prior runs took 12 s to 5:02 (most 2–4 min). The 3:04 AM PT run today succeeded in 2:49.
- A killed VACUUM leaves the visibility map partly updated, so the next run should resume cheaply; the risk is only if it keeps dying.
- **Suggested action:** quiet-window RE-MEASURE. Read job 919's 3:04 AM PT 12-14 run. If it also dies, look at `pg_stat_user_tables` for `panini_card_serials` (n_dead_tup, last_vacuum, relallvisible/relpages) before changing the cap or the time. Do not conclude from this one run.

## 2. SYMPTOM — a statement-timeout cluster 11:02–11:30 AM PT, overlapping the vacuum above

- `rpc-wallet-pack-value-cache` (job 913) killed at 11:16 AM PT (2:00, `WITH buy_src` statement). With the 5:16 PM PT 12-12 startup timeout that is 2 failures in 24 runs; the 12-07 fix's stated baseline was ~2 kills a week.
- Vercel runtime errors 11:02–11:29 AM PT: `get_set_activity` statement timeouts (5 set pages, All Day + Golazos), `get_team_squeeze` timeout, `get_fb_eligible_players_v3` timeout (`/api/fast-break/tonight`, first-ever group), franchise-hub Top Shot panel past 10 s (Lakers, Cavaliers), pack-detail `ev_contributors` past 5 s, `panini_deal_board_all` timeout in `/api/cron/refresh-insights-cache` plus one 60 s task timeout on that route. Each 1–4 occurrences; all degrade honestly per their messages.
- Ledger 11:21 AM PT also notes Panini job 983 killed once this week.
- **Suggested action:** quiet-window RE-MEASURE. Check whether the 11:04 AM PT vacuum (only time it ran past ~5 min) lines up with an IO spike in that half hour, and whether the cluster repeats at 7:04 PM PT on 12-14 (next same-slot run is 3:04 AM PT). Do not name the vacuum as the cause from this overlap alone.

## Not filed (known or by design)

- pg_cron: `rpc-ccm-step2` (fixed 10:47 AM PT), `rpc-weekly-wmc-prune` (contained, ledger 10:51 AM PT), job 968 (open in `T1635Z` item 2). All are pre-fix or already filed.
- Pipeline alerts: Atlas/Cloudflare 403 info rows, Flow `no nft` 400s (designed), pack-identity 404s. All info, nothing lost.
- `pipeline_fails_24h` families (atlas-pack-market 8, panini-collector-walk 7, wallet backfills 5) are existing ones.
- Guards not run locally (no node_modules in the clone) — environment note.

## ✅ RESOLVED as a symptom — 2026-12-16 5:21 PM PT (Claude Code)

Job 919 since the filing: killed again 12-14 11:04 AM PT (618 s), then **4 of 4 succeeded** (12-15 3:04 AM 474 s, 11:04 AM 245 s; 12-16 3:04 AM 114 s, 11:04 AM 261 s). The ledger closed the 12-15 watch (1:53 PM PT entry). Both kills were the 11:04 AM PT slot inside the late-morning timeout clusters (item 2), and that slot has run clean twice since. Reopen on a new kill.
