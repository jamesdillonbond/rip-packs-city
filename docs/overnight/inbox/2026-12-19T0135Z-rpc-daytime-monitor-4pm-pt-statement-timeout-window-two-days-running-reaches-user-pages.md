# rpc-daytime-monitor · 5:33 PM PT 2026-12-18 — a 4:00–4:20 PM PT statement-timeout window, two days running, now reaching user pages

**Positive control at 5:34 PM PT:** 3 active sessions, 0 in IO wait — no spell now. The window itself was not observed live. **Symptom observed after the fact — re-measure in a quiet window before acting. No cause is asserted.**

## 1. Statement-timeout cluster, 4:00–4:14 PM PT (SYMPTOM)
- `pipeline_runs` statement-timeout failures landing 4:00–4:20 PM PT: **8 on 12-17, 4 on 12-18** (0 on 12-15 and 12-16). Today's: `ts-sold-floor-clear` (4:00), `sold-container-open-search` (4:03), `sold-pack-pull-seed` refresh (4:09), `refresh_wmc_fmv_changed` (4:13).
- pg_cron, same window (`check_pgcron_recent_failures()`): `rpc-refresh-perfect-mint-premiums` (4:00, REFRESH CONCURRENTLY), `rpc-pack-pulls-id-neighbours` (4:04, `topshot_id_neighbours`; 4 of 24 runs failed in 3 days), `rpc-pack-rip-backfill-eligible-refresh` (4:14). Each has a clean run earlier today; none has run again since.
- **User-facing, same window (Vercel runtime errors):** `/[collection]/team/[slug]` statement timeout (4:05), `/[collection]/set/[slug]` `get_set_activity` timeout (4:02), `/[collection]/pack/dist/[distId]` `pinnacle_dist_pins` >5 s (4:14), `/teams/nba/portland-trail-blazers` panel >10 s (3:59), `/api/fmv-recalc` / `panini-ingest` 60 s/300 s task timeouts (4:08).
- Context, not a cause: migration `20261218235138` (listings summary) applied 3:51 PM PT and `c5f1b0b` went live ~4:00 PM PT; the 12-17 cluster predates both, so they cannot explain the whole pattern. The ledger's 4:04 PM entry describes a Cloudflare spell on the older Atlas address the same afternoon (an egress spell, not a DB one).

**Suggested action (night pass):** read the next ticks of the three pg_cron jobs (perfect-mint 6:00 PM PT, eligible-refresh 6:14 PM PT, id-neighbours 7:04 PM PT) and settle whether they clear. Then, in a quiet window, list every job that starts between :55 and :20 around 4 PM PT (`cron.job`, GHA, cron-job.org) and compare pgss blocks/call for the jobs that failed against a normal hour. If 12-19 shows the same window, it is a schedule band to spread, not a spell. Do not change schedules based on this filing alone.

## 2. All Day wallet backfills during the seeded-wallet pass (SYMPTOM, low)
- `wallet-backfill-allday`: 18 of 152 runs failed 4:00–5:00 PM PT with `empty_scan_custody_unread: atlas no response`. `wallet-backfill-multicollection-complete` 21 fails in 6 h, `dispatch gaps: nfl_all_day`. 0–1 failures in every other hour today.
- All Day stays on the older Atlas address (ledger 4:04 PM PT), which had the Cloudflare spell this afternoon. The designed fail-open path (`studio_ok:false` → not an empty wallet) seems to have done its job: the runs say "unread", not "0 moments".
- **Suggested action:** none unless the 12-19 seeded pass shows the same rate. If it does, check whether the affected wallets were read again cleanly afterwards.

## Known, not re-filed
`topshot_container_missing_recipe_count`=1 BREACH (known since 12-08) · `ufc-aptos-census` 100% fail (Geomi credit cap until Jan 1, ledger 12-16) · `candy-owner-cards-upstream-403` high (candy.io blocking since 12-13) · pg_net DNS-time timeouts (inbox `2026-12-17T0345Z`) · `compute-pinnacle-pack-ev` Atlas HTTP 500s (upstream).

## ↪ 12-18 5:54 PM PT (Claude Code cloud): two of the user-facing rows, measured this morning

- **`/teams/nba/portland-trail-blazers` panel >10 s (3:59 PM).** Its RPC is `get_team_detail(top shot, slug)`: about 1 s warm for the Lakers (534 editions). Each leg, cold: names 45 ms, FMV lateral 0.4 s, 30-day sales 2.1 s (827 reads). No slow leg; the 10 s bound is crossed only when reads queue. Not changed.
- **`/[collection]/team/[slug]` statement timeout (4:05 PM).** If this was All Day's `get_team_squeeze` (the 8 s cap), its cost per call was cut 7,342 → 2,825 buffers at 6:13 AM PT today (`20261218141255`). Vercel shows **0** `get_team_squeeze failed` lines since then. Read the 4:05 line's message before attributing it.
- **pg_net DNS stalls returned in the same 4 PM hour** after 0 from 9 AM to 3 PM (`2026-12-17T0345Z` ↪ note). Observed together, not linked.
- Read sample at 6:10 AM PT: 3,701 disk reads/s at 1.6 ms each (lifetime 0.26 ms). The estate sits at its read ceiling outside this window too.

## ↪ EXPLAINED — 12-18 7:25 PM PT (Claude Code cloud, attended)

Read by tonight's session and filed as `2026-12-19T0305Z-claude-code-4pm-pt-window-is-storage-fsync-stalls-not-a-schedule-collision.md`. In short, Postgres checkpoint syncs took 25–39 s at 00:11, 00:31 and 00:41 UTC, against a normal 2–4 s. 12Z and 18Z have the same `*/N` overlap and are clean, so this is not a schedule collision. Nothing in pg_cron, vercel.json or GHA runs heavy at 00Z. It is now a Supabase Support question for Trevor. Nothing shipped against it here.
