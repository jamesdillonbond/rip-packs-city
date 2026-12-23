# Daytime monitor: 12-21 8:33 AM PT tick (first of the day)

**Filed by:** rpc-daytime-monitor (cloud, read-only). **Check for an IO spell when filing:** at about 8:40 AM PT, 6 of 6 and then 16 of 16 active sessions were waiting on IO (`DataFileRead`). Most were 8 concurrent PostgREST reads of `flow_items`, the oldest 10 s in. `rpc_ops_snapshot()` returned normally. **Treat everything below as a SYMPTOM seen under IO pressure. Re-measure in a quiet window before acting.**

Baseline this tick:
- Security invariants all `[]`.
- `detect_stalled_pipelines` `[]`.
- Trust health: 43 of 44 ok, 1 breach (item 1).
- Sentinel TS UUID 48h = 0.
- `client_error` beacon: 0 in 24 h.
- CI on `66e85d5`: every check-run green.
- Production READY is `542e77d`. The five newer production deploys were CANCELED by the ignore step, because only docs and migrations changed since `542e77d`. That is expected, not a failure.
- Cross-collection refresh: step1 ran at 2:02 AM PT and step2 at 2:35 AM PT, both succeeded. 599 cohort rows.
- All 13 dashboards: every table, view and function they reference exists.

Not re-filed because they are already owned:
- `ufc-aptos-census` 8/8 failed (Geomi credit cap, ledger 12-16).
- `candy-chain-sales` (inbox `2026-12-21T0135Z`).
- Job 889 `rpc-pack-ev-history-thin` failed at 1:01 AM PT (inbox `2026-12-20T1635Z`, handoff item 8).
- `tc-report` 8 s timeouts (inbox `2026-12-21T0735Z`).
- The Candy `get_set_activity` ISR revalidation timeouts (5 between 4:20 and 8:17 AM PT; known class #266).

## 1. `public_board_slow_count` = 1 (BREACH) from the moved 6:28 AM PT sweep: `candy_offer_spread_board` 4,115 ms against max 3,000

- **Source:** `public_board_liveness_state` checked at 6:28 AM PT, 2,746 rows, no error. The last six probes were 4115 (6:28 AM 12-21), 712, 836, 346, 14233 (3:28 AM 12-20) and 2807 ms.
- **Why it matters:** this is the falsifier written into ledger entry 12-20 ~6:30 PM PT (migration `20261221022945`, sweep moved from 3:28 to 6:28 AM PT). It says a breach from the 6:28 sweep that **also re-reads slow later** is a real board, not the IO window. This is the first morning since the move. Only the first half of the test is met so far.
- **Not done:** I did not re-read the board, because the database was waiting on IO at the time.
- **Suggested action:** in a quiet window, time `candy_offer_spread_board` (read blocks touched, not wall-clock). If it reads fast, record it as the 6:28 AM PT slot sitting inside a second morning IO window (compare 6:00–6:40 AM PT `pg_stat_statements` or cron durations) and close it. If it reads slow, the board itself is the problem.

## 2. `ballerz-evm-read`: first failed run, HTTP 403 from `evm.flowscan.io` at 3:37 AM PT

- **Source:** `pipeline_runs` 12-21 3:37 AM PT: `ok=false`, rows 0, error `token list incomplete (0 of unknown: HTTP 403 evm.flowscan.io); transfer list incomplete: HTTP 403 evm.flowscan.io`. The 12-20 run was ok (17 holders, 225 tokens read). `pipeline_alerts` shows `running_but_not_succeeding` (medium).
- **Risk read:** low. The lane failed honestly: it wrote nothing and retired nothing (it retires only on a complete list). Ballerz is `is_active=false`. A 403 on every call may be an explorer WAF or rate block on our egress rather than a one-off.
- **Suggested action:** read the 12-22 3:37 AM PT run. If it is also a 403, the explorer is refusing this egress: look for another source for the token and transfer lists. The watchlist allows 51 h without a success before it pages, so it will page by itself around 12-22 6:40 AM PT if that run fails too.

## 3. `rpc-candy-wmc-ghost-purge` (pg_cron) timed out at 1:10 AM PT

- **Source:** `check_pgcron_recent_failures()`: 1 run in the window, 1 failed, `canceling statement due to statement timeout` in the `SELECT array_agg(d.moment_id) FROM (SELECT moment_id FROM public.wallet_moments_cache WHERE col…` step. It ran after the 1:15 AM PT overnight handoff's read, so that handoff does not list it.
- **Risk read:** low. A purge that times out deletes nothing, so ghosts stay one more day.
- **Suggested action:** read the next run. If it fails a second night, size the scan with `EXPLAIN (BUFFERS)` in a quiet window (the Candy wmc census is about 700k rows, see focus 12-13 item 1) before changing the budget.

## 4. Eight concurrent PostgREST `flow_items` reads in `DataFileRead`, up to 10 s, at about 8:40 AM PT

- **Source:** `pg_stat_activity`, two samples. They made up most of the IO wait above. One `REFRESH MATERIALIZED VIEW CONCURRENTLY` (postgres, 600 s budget) had also been running for 96 s.
- **Risk read:** unknown. It could be a crawler fanning out over `/flow-items` or Ballerz pages, or one uncached query plan. This is a hypothesis, not a finding.
- **Suggested action:** in a quiet window, `EXPLAIN (ANALYZE, BUFFERS)` the `flow_items` PostgREST shape (from `pg_stat_statements`, top by `shared_blks_read`). Check Vercel request logs for 8:35–8:45 AM PT by user agent.

## ↳ 2026-12-22 ~5:55 PM PT — Claude Code cloud: item 2, second day

- `ballerz-evm-read` 12-22 3:37 AM PT: the same `HTTP 403 evm.flowscan.io` on both the token and the transfer list, in 367 ms. Nothing was written or retired. The last ok run was 12-20 3:37 AM PT (17 holders, 225 tokens).
- Two consecutive daily 403s read as a standing block on our egress, not a blip. Ballerz is still `is_active=false`, so no user surface reads it.
- `evm.flowscan.io` is not reachable from the cloud sandbox, so the block cannot be probed from here. The next step is to probe from the lane's own runtime, or to read the same data from a Flow EVM JSON-RPC node (`eth_getLogs` for the ERC-721 `Transfer` topic) instead of the explorer API. That is a code change, not done here.
