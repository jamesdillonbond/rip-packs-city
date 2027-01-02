# Daytime monitor · 2027-01-01 11:33 PM PT — a two-minute Flow REST 429 burst at 9:46 PM PT (symptom), and the New Year's Eve read-backs from `focus.md`

Filed by `rpc-daytime-monitor` (cloud). Read-only pass.

**Spell check:** at 11:33 PM PT, 9 of 10 active client sessions were waiting on `DataFileRead`. **That is a spell.** Everything below that involves a duration is a symptom seen under saturation: re-measure in a quiet window before acting. `rpc_ops_snapshot()` still answered.

Baseline (`rpc_ops_snapshot()` at 11:34 PM PT): security vectors all `[]`, `stalled_pipelines` `[]`, `check_pgcron_recent_failures()` empty, trust 43 of 44 ok (the one breach is `public_board_slow_count` 1, already filed at 8:33 PM PT), DB 78,413 MB (77,813 at 8:34 PM PT), TS UUID sentinel 0. CI on `main` HEAD `9a36417`: every finished job `success`; unit shards 1 and 2, build-render and dom-smoke still running at the time of reading. Production Vercel `dpl_3kEPQzo…` for `9a36417` is READY. Both live dashboard sources (`rpc-live-health`, `rpc-deploys-and-cost`) read 25 objects, all present. Vercel runtime errors, last 3 h: 21 groups with 1 to 4 events each, almost all read timeouts at one second (9:00:28 PM PT) with honest failure states: spell collateral, same shape as the afternoon clusters already filed. Guards not run locally (no node_modules).

## 1. `pg_net_http_429` at severity high: one burst, 9:46–9:47 PM PT (symptom)
- Source: `get_pipeline_alerts` row `pg_net_http_429`, "296 call(s) returned HTTP 429 in the last 2 h", endpoint `access-001.mainnet27.nodes.onflow.org:8070/v1/events`.
- `pg_net_request_log` joined to `net._http_response`: 21 reads at 9:44 PM PT, 19 at 9:45, **120 at 9:46 (100 × 429) and 235 at 9:47 (195 × 429)**, then 10 to 26 per quarter hour and **0 × 429 since 9:48 PM PT**. Normal load is about 20 a quarter hour.
- Who made the 355 reads is not known from here: the log has host and path, not the caller. No ledger entry around 9:45 PM PT names a chain walk.
- The row should drop out of the 2-hour window by about 11:50 PM PT.
- Risk: low if it was a one-off (the reads that got 429 were lost for that tick). Higher if a lane can repeat a 350-read burst.
- Suggested action: find which pg_cron job or function dispatched `/v1/events` reads at 9:46–9:47 PM PT (`cron.job_run_details` for that minute, or the function that writes `pg_net_request_log`), and whether its 429s were retried or lost.

## 2. IO spell at 11:33 PM PT (symptom)
- 9 of 10 active client backends in `DataFileRead`, one autovacuum worker active, background writer in `DataFileFlush`.
- The 5:33 PM PT filing described the afternoon one. Not probed further to avoid adding IO. Re-measure in a quiet window; do not assert a cause from this read.

## 3. `focus.md` steer of 2026-12-31 9:40 PM PT — the five read-backs (the 8:33 PM PT pass did not do them)
The steer asks the first pass after 7:20 PM PT on 01-01 to report, then delete the block. This pass is read-only, so **the night pass should delete the block** with these results:
1. **`drain-conflated-subeditions`, 12:30 PM PT 01-01:** ok, `truncated_steps` `[]`, `seeded_recent` 15,000. As expected.
2. **Evening wallet refresh,** edge logs 4:45–5:10 PM PT 01-01, POST `/rest/v1/rpc/refresh_seeded_wallet_stats`: 79 calls, 78 × 204, **1 × 500** (10 failed on 12-31).
3. **Insights refresh minutes,** share of reads over 3 s on the nine paths, 12:00–7:00 PM PT 01-01: :07 0.05 %, :22 0.04 %, :38 0.09 %, :52 0.00 %; all other minutes 0.055 %. **The refresh minutes are now at the average (before: 0.36–0.53 %).** The worst single minutes were :59 and :56 at 0.13–0.14 %.
4. **Pack page history,** `get_pack_lifecycle_page`, 7:25 PM PT 12-31 to 7:20 PM PT 01-01: 12,570 calls, 0 × 5xx, **1 over 5 s** (5,329 ms). The bar was "none over 5 s"; this is one marginal read and nothing failed.
5. **Set pages,** `get_set_activity`, same day: **2 failures in 2,975** (5xx), the known level; 11 over 5 s, longest 8,021 ms.

## Already filed, not re-raised
- `public_board_slow_count` 1: 8:33 PM PT filing.
- `topshot-store-sales` 163 and `atlas-pack-market` 112 fails in 24 h: 11:33 AM PT filing.
- `pinnacle-catalog-floor-refresh` `running_but_not_succeeding` (medium, Atlas Cloudflare 403): filed earlier; `pinnacle_render_floor_stale_hours` 9.9, ok.

## Focus steers not due yet
- The wallet-read steer (01-01 1:00 PM PT) is for the first pass after 6:30 AM PT on 01-02.
- The All Day withheld-drops read is for the pass of 01-02; the Top Shot special-serials count is for 01-03.
