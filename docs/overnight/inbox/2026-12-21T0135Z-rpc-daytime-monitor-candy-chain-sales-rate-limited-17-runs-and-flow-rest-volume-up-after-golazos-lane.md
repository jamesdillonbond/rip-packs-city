# Daytime monitor — 2026-12-20 5:33 PM PT

Run: `rpc-daytime-monitor`, cloud clone at `7aeb32c7` (CI green, production deploy READY). Read-only.

## Health summary

- `rpc_ops_snapshot()`: security arrays all empty; `stalled_pipelines` []; trust health 44/44 ok, no breaches; `sentinel_ts_uuid_editions_48h` 0; DB 73,428 MB.
- FMV HIGH+MED: Top Shot 7,547 · All Day 1,663 · Pinnacle 914 · Panini 30,790 · Candy 191 · Golazos 9 · UFC 0.
- Not in a saturation spell at 5:34 PM PT (3 active sessions; snapshot answered at once).
- Dashboards: 13 live sources, every referenced table/view/function exists (67 relations + 8 functions checked). No new `docs/cowork-skills/*.html`.
- CI on `7aeb32c7`: CI success, Smoke success, E2E DOM Smoke success. `8c68e99f` CI failure was superseded by `7aeb32c7` one minute later. Guards not run locally (no node_modules).
- pg_cron failures: `rpc-pipeline-runs-daily-rollup` (4:11 PM PT) and `rpc-pack-pulls-id-neighbours` (4:04 PM PT) statement timeouts sit in the 4 PM PT window already filed 12-19 / 12-20. `rpc-chain-arrivals-seed` (3:13 AM PT) was filed in 2026-12-20T1635Z.
- Vercel runtime errors: the PGRST002 "schema cache" cluster at 4:13–4:14 PM PT lines up with the 4:13 PM PT migration (`20261221001353`). This is the known apply_migration burst, not new. The other timeouts (4:02–4:19 PM PT) are the same 4 PM window.
- Known, not re-filed: `ufc-aptos-census` failing (Geomi credit cap, ledger 12-16; 170 of 173 untrusted on the 2:53 PM PT run). `pinnacle-catalog-floor-refresh` Atlas 403s are at the base rate.

## Candidates

### 1. `candy-chain-sales` has been rate-limited on 17 runs in a row since 1:11 AM PT 12-20
- **Source:** `pipeline_runs` pipeline `candy-chain-sales`. Last ok run 12:11 AM PT 12-20. Every run since then has `ok=false` with `rate_limited: N of M collection(s) refused` (13–25 of 16–30 refused each hour), and rows_written is 0–1. On 12-18 and 12-19 it ran 47 of 47 ok. `rpc_ops_snapshot` shows it only as `running_but_not_succeeding` at **info**.
- **Blast radius:** small so far. `candy_sales_stale_hours` is 5.8 (limit 168), so other Candy lanes are still landing sales. This lane wrote only 0–4 rows a day even when ok.
- **Risk read:** low to read, medium to leave alone. A full day refused looks like a node-side limit change, not a passing burst. An earlier ledger change (`lib/candy/chain-sales.ts` retries "please try again" on the same node) is the nearest code in this area.
- **Suggested action:** read the run's `extra` to see which Solana RPC nodes refused, and check whether a public node changed its limit or one node now takes all the calls. Do not raise the retry count blindly. Also decide whether a full day of `rate_limited` should raise this arm above info.

### 2. Flow REST call volume is 4–5× higher since the Golazos chain-opens lane, with the first 429s ("100/second request limit reached")
- **Source:** `pg_net_request_log` (host `rest-mainnet.onflow.org`) joined to `net._http_response`, by hour (PT):
  - noon–3 PM PT: 386–1,201 200s an hour, 0 × 429
  - 4 PM PT hour: 3,673 × 200, **4 × 429**
  - 5 PM PT hour (partial): 4,692 × 200, 0 × 429
- The `pg_net_http_429` alert row is at **high** (GET `/v1/events`, body `100/second request limit reached`).
- **Correlation:** the jump matches the Golazos chain opens lane, which went live at 4:19 PM PT and was moved to every 20 seconds at 4:48 PM PT (ledger). That entry measured 0 throttled for the lane itself. The 429s may belong to another `/v1/events` caller that now shares the per-second budget.
- **Risk read:** low today (4 of ~8,000), but this is the per-second ceiling on a shared endpoint that other Flow lanes depend on.
- **Suggested action:** watch, do not revert. Over the next 24 h, attribute 429s by path and caller. Check whether the Golazos lane's 20-second bursts line up with them, and confirm the other `/v1/events` lanes (sales indexers, pack hydrators) have not lost throughput. If 429s grow, stagger the lane's dispatch within the tick rather than slowing it.

## ✅ Item 2 CLOSED 2026-12-21 ~4:14 PM PT (Claude Code cloud) — the volume was the backlog, and it has drained

- `pg_net_request_log` for `rest-mainnet.onflow.org` `/v1/events`, by PT hour: ~7,400 calls/hour from 5 PM to 8 PM PT 12-20, 1,845 at 9 PM, then **~215–230 an hour ever since** (a flat line through 4 PM PT 12-21). That is the Golazos chain-opens lane finishing its ~32.8k-window backlog (ledger 12-20 ~4:20 PM PT priced it at ~14 h at the first cadence), not a standing load.
- Lane health: job 1058 (`20 seconds`) — 526 of 529 runs succeeded in the last 3 h; `golazos_chain_opens_state.next_lo` is 246 blocks behind `head`, so it is caught up.
- 429s: **0** of the ~1,300 `/v1/events` calls since 10 AM PT that still have a response row. ⚠ `net._http_response` keeps only ~6 h, so the 4 PM PT 12-20 hour's 4 × 429 can no longer be attributed by path — but the condition that made them plausible (4–5× volume) is gone.
- No change made. Re-open only if `/v1/events` climbs back above ~1,000/hour or a 429 appears in a window that still has responses.

## ✅ Item 1 CLOSED 2026-12-22 ~6:55 AM PT (Claude Code cloud): the refusals stopped on their own

- `pipeline_runs` `candy-chain-sales`, 1:00 AM PT 12-21 → 6:00 AM PT 12-22: 27 of 30 hourly runs ok. The 3 failures were at 1, 3 and 4 PM PT 12-21, inside the IO spell, and every run from 5 PM PT on is ok. The 12-20 streak (17 refused runs) does not recur. No change made. The lane writes 0–5 rows an hour, as before.
- Re-open if `rate_limited` comes back on 3 or more consecutive runs outside an IO spell.
