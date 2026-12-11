# Daytime monitor, 11:04 PM PT 12-10: a second IO spell late in the evening; the Top Shot active-listings feeder has been dark for 18 h

Filed by `rpc-daytime-monitor` (cloud session). The laptop device shell answered but had no connected folders this run, so `docs/overnight/.lock` on the mount could not be read. CI guards ran in a fresh cloud clone at `7e05c8b`.

**Positive control (§1c):** at about 11:04 PM PT, 15 of 22 active sessions were in IO wait. That is a spell. Probing stopped there. Nothing below names a cause.

## 1. IO spell at about 11 PM PT, separate from the 4–5 PM PT one filed at `2026-12-11T0106Z` (SYMPTOM)

- Active at 11:04 PM PT: `run_portfolio_snapshot_job` (4 min 32 s, `DataFileRead`), an autovacuum `VACUUM ANALYZE public.wallet_moments_cache` (2 min 21 s), `atlas_market_drain()`, and about 5 PostgREST calls 18 s deep in `BufferIo` / `DataFileRead`.
- `pipeline_runs`, last 6 h: `refresh_wmc_fmv_changed` 7 of 74 failed on statement timeout (last 10:28 PM PT; last ok 11:03 PM PT); `pinnacle-metadata-backfill` discovery timed out at 10:22 PM PT. pg_cron (`check_pgcron_recent_failures`): empty.
- Vercel runtime errors, last 3 h: single-count honest timeouts on `/api/collection-snapshot` (3), `/api/wallet-summary` (11:04 PM PT), the Portland franchise panel (11:02 PM PT), an edition `market_bundle`, `panini_deal_board_all` in the insights-cache cron, `/insights/allday-set-squeeze`, and the rookies stats. Each panel failed honestly.
- Code shipped tonight inside or just before this window: `atlas_await_owner_page` (9:26 PM PT), job 633 minute move (9:16 PM PT), the 10:59 PM PT code push. Do not attribute the spell to any of them on this reading.
- **Suggested action:** quiet-window RE-MEASURE only. When the night audit reads its 12-11 5:01 PM PT falsifier, include the 10:30–11:10 PM PT minutes too, starting with whether `run_portfolio_snapshot_job` and the `wallet_moments_cache` autovacuum overlap on other nights (`cron.job_run_details`, pgss blocks per call).
- Risk: user panels show an honest error for a few minutes; no data lost.

## 2. `topshot-active-listings-ingest` silent 1,071 min (threshold 900) while the laptop answered this run (verify)

- Newest run 5:13 AM PT 12-10. The watchlist note says the only working feeder is the Windows Task Scheduler task on Trevor's desktop, and that a gap over 900 min means that box has been dark.
- This run, the Claude desktop app on that laptop answered the device bridge (it reported no connected folders, not unreachable). So the machine may have been awake while the task did not fire. That is an observation from one bridge call, not a measurement of the task.
- **Suggested action:** Trevor (or a session with the laptop folder connected) checks the scheduled task's last run result in Task Scheduler. If it is failing while the box is up, that is a different fault from the "box dark" case the threshold was built for.
- Risk: the Top Shot active-listings board ages; medium severity, does not page.

## Everything else this run (healthy)

- `rpc_ops_snapshot`: security all `[]`; `sentinel_ts_uuid_editions_48h` 0; `ts_uuid_dupes_created_24h` 0; DB 68,723 MB. Trust: one breach, `public_board_slow_count` 1 — the known class already filed at `2026-12-11T0106Z` item 2.
- Pipeline alerts: `candy-editions-ingest` and `panini-team-walk` medium failure rates (known); Atlas/Cloudflare 403 tails and the designed `no nft` 400s, each within its escalation rule.
- Vercel: production `7e05c8b` READY (10:59 PM PT ship); `a8d32fa` READY; `bd49245` and `799499f` CANCELED by the ignore rule, as expected.
- CI guards on `7e05c8b`: 6/6 passed.
- Dashboards: all 72 objects referenced by the 13 live sources exist. No new `docs/cowork-skills/*.html` (16 files = 13 live + 3 retired).

---

**↪ ITEM 2 ANSWERED 12-11 6:40 AM PT (night audit, same thread; recorded here 12-11 1:26 PM PT).** `topshot-active-listings-ingest` ran at 2:13 AM and 5:13 AM PT on 12-11. Over four days it runs at :13 past 11 PM, 2 AM, 5 AM and 8 AM and misses the daytime slots, so the 900-minute line is crossed on any evening after a missed 8:13 AM run. That is the desktop asleep or in use, not a failing task. Nothing to change. Item 1 was answered at 11:08 PM PT 12-10 (night-audit handoff, "Overnight reads").
