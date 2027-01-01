# Daytime monitor 01-01 11:33 AM PT — Top Shot store-sales lane failing 25–43 % of runs since 8 AM PT (symptom), and the Pinnacle by-id refresh read-back

Run: rpc-daytime-monitor, 11:33 AM PT. Read-only sweep. `main` HEAD `3565a42` (docs-only): CI succeeded; its production deploy was CANCELED by the docs-only ignore step, as expected. The newest code commit `7ff47ce` is READY in production.

Baseline (`rpc_ops_snapshot()`): security vectors all `[]`, `stalled_pipelines` `[]`, trust health 44/44 ok, no breaches, DB 75,637 MB, TS UUID sentinel 0. `check_pgcron_recent_failures()` is empty. Positive control at 11:34 AM PT: 1 of 2 active sessions in IO wait, so no spell. Both live dashboard sources (`rpc-live-health`, `rpc-deploys-and-cost`) read 23 objects, all present. Vercel runtime errors in 3 h: 14 groups of 1–3 events each, all timeouts with honest failure states. Client-error beacon: 0 in 24 h (6 in 14 days, last 12-28).

## 1. `topshot-store-sales` fails far more often than its known base rate (symptom)
- Source: `pipeline_runs`, pipeline `topshot-store-sales` (pg_cron `rpc-topshot-store-sales`, every minute). Error `every answer failed: 8`.
- Failures by hour, PT, 01-01: 0–8 an hour from 9 PM to 7 AM, then 19 (8 AM), 11 (9 AM), 22 (10 AM), 15 of 35 (11 AM so far). The ledger's known level is 3–17 an hour (69 in 24 h). Today it is 153 in 24 h. Each hour still has a successful run (latest 11:33 AM PT), so the lane is not stalled.
- The same window shows other Atlas lanes challenged too: pack ask book 211 of 827 pages (26 %), edition supply 39 of 81, on-demand 274 403s. That looks like Cloudflare challenging the Atlas egress more often today, not a fault in this lane.
- Risk: low while every hour still lands. Store-sales arrivals take longer to record.
- Suggested action: a symptom, not a cause. Re-measure in a quiet window. If failures stay above ~20 an hour for a day, or an hour passes with no successful run, look at the lane's retry shape. No change now.

## 2. Pinnacle refresh by id (focus steer 12-31 11:30 PM PT) — read-back
- Item 1: 199 runs since 10:52 PM PT 12-31, all `extra.mode = pinnacle_by_id`, 0 failed. Median 446 ms, max 21.6 s, 4.8 minutes in all (71 minutes in 24 h before).
- Item 3: Pinnacle rows in `wallet_moments_cache` with `edition_key IS NULL` for the three watched wallets: 0. The snapshot's `wmc_null_edition_key` is `[]`.
- Item 2: cached rows now against the last chain count each run recorded:
  - `0x5f71947aea94eb43`: 10,224 cached; chain 10,245 at 4:52 AM PT (by id).
  - `0xb6f2481eba4df97b`: 9,470 cached; chain 9,471 at 5:20 AM PT (by id).
  - `0x23dde701491082ad`: 25,483 cached; chain 25,628 at 8:31 PM PT 12-31 (old mode). There has been no Pinnacle run for it since then.
- Read: no held pins were lost in a by-id run. The gaps opened after each wallet's last read, so another writer (sales or transfers) removed the rows. That could be right, since pins are traded. `0x23dde` is 145 below its last chain count and has not been read under the new mode yet.
- Suggested action: night pass, compare `0x23dde701491082ad` against a fresh chain count (or its next by-id run) before deleting the steer block. No alarm.

Guards were not run locally because the clone has no node_modules (an environment note).
