# Owed checks from the 12-03 evening thread: derive FAIL (1 tick, arm B), heartbeats PASS, kills PASS

Filed 12-04 ~9:15 AM PT by the one-shot verification pass. Read-only on prod; nothing changed. Follows `2026-12-04T0705Z` (derive fix `20261204071537`).

## 1) Pinnacle derive — ❌ FAIL (1 of 9 ticks), otherwise healthy

`pipeline_runs` `pinnacle-wmc-render-id`, ticks after the migration (PT):

| tick | ok | duration | resolved | derived | derive_error |
|---|---|---|---|---|---|
| 12-03 11:37 PM | ✅ | 95.3 s | 1000 | 1000 | — |
| 12-04 12:37 AM | ✅ | 64.7 s | 1000 | 1003 | — |
| **1:37 AM** | ❌ | 153.0 s | 1000 | **0** | **canceling statement due to statement timeout** |
| 2:37 AM | — | — | — | — | **no row at all (neither heartbeat nor terminal)** |
| 3:37 AM | ✅ | 141.4 s | 1000 | 1038 | — |
| 4:37 AM | ✅ | 194.2 s | 1000 | 1045 | — |
| 5:37 AM | ✅ | 96.3 s | 1000 | 1060 | — |
| 6:37 AM | ✅ | 85.8 s | 1000 | 1091 | — |
| 7:37 AM | ✅ | 95.4 s | 1000 | 1026 | — |
| 8:37 AM | ✅ | 102.0 s | 1000 | 1029 | — |

- **Backlog** (`render_id is not null and character_name is null`, Pinnacle): **0** (was 0 at 11:15 PM PT). Well under ~1,000.
- **Killed statement (1:37 AM PT = 09:37 UTC, `postgres_logs`, sql_state 57014):** `derive_pinnacle_wmc_from_catalog()` **line 85**, the `UPDATE wallet_moments_cache w … FROM pinnacle_catalog c … AND abs(hashtext(c.render_id)) % 24 = v_slot AND (… IS DISTINCT FROM …)` — **ARM B, the drift slot.** It ran un-chunked after arm A and was killed at ~09:39:42 UTC. Concurrent MCP `pgstatindex` probe on `idx_wmc_lock_wallet_coll_cover` also hit 57014 in the same minute, so the DB was loaded by other readers/writers. Arm A did not report (`derived` 0), because the error discards the tick's count.
- **Reading:** the 45 s budget guards arm A's chunk loop and only gates *entry* to arm B; arm B itself is one unbounded statement. Same class as the 10:39 PM kill the migration note describes. Arm B's drift slot has not died again in the 7 later ticks, but 1 in 9 is not a pass.
- **2:37 AM gap:** no heartbeat row either, so this is not a `maxDuration` kill (a heartbeat would exist). The scheduler tick did not reach the route (shed or not fired). Not investigated.
- **Not changed.** Candidate for the next attended session: chunk arm B like arm A, or give it its own budget/slot split.

## 2) Buyer-backfill heartbeats — ✅ PASS

Since 12-03 5 PM PT (commit `a32b8241a`), per-minute pairing in `pipeline_runs`:
- `topshot-buyer-backfill-heartbeat`: every :04 and :34 tick from 12-03 5:04 PM to 12-04 9:04 AM has its terminal `topshot-buyer-backfill` row in the same minute (33 heartbeats in the 24 h window, all paired). Longest terminal: 250.5 s at 12-04 2:34 AM, ok, inside maxDuration.
- `allday-buyer-backfill-heartbeat`: 5 of 5 (12-03 7:15 PM, 10:15 PM, 12-04 1:15, 4:15, 7:15 AM) each with its terminal, ok, 0.3–10.3 s. Cadence 3 h at :15 confirmed.
- `golazos-buyer-backfill-heartbeat`: 1 of 1 (12-03 10:25 PM) with terminal, 0.4 s.

## 3) E5 24 h falsifier — ✅ PASS (kills named, none silent)

Method: for every `%-heartbeat` row in the last 24 h (excluding the last 16 min, still in flight), look for a same-named terminal row (name minus `-heartbeat`) from 2 min before to 15 min after. 75 heartbeat pipelines (about 10,900 heartbeats) checked. **Heartbeats with no terminal: 94, all in two pipelines that have no same-named terminal by design, so not `maxDuration` kills:**
- `gha-schedule-heartbeat` — 85 (written by `migration-parity.yml` per workflow; its liveness consumer is `gha-schedule-watchdog`, 48 rows in 24 h).
- `dead-lane-backstop-heartbeat` — 9 (written by the `dead-lane-backstop.yml` shell; no terminal row exists for it).
- **Every `after()`-route pipeline (all the rest): 0 unpaired heartbeats.** Net count mismatches seen in the first pass (`allday-storefront-reconcile` 12/11, `candy-chain-sales` 24/23, `pinnacle-events-ingest` 105/104) vanish under per-heartbeat pairing — they are window-edge and multi-row-terminal effects, not kills.
- `npm run pipelines:kills` was not run (no `npm ci` in this pass); this was SQL only.
- **Caveat:** the pinnacle 2:37 AM tick has no heartbeat, so a missing tick is invisible to this check by construction (it needs a schedule-side alarm).

## ✅ RESOLVED 12-04 ~11:05 AM PT (Claude Code cloud, the 12-04 overnight→morning thread) — item 1 was already answered; decision recorded

- **The 1:37 AM PT kill in arm B is the kill `20261204145649` was written for** (applied 6:56 AM PT, before this filing; its header quotes the same line 85 and time). Since then a `statement_timeout` kill inside the drift arm discards that arm only: the underived arm's rows are kept, the tick reports its count, and the miss is logged as a failed `pinnacle-wmc-drift-arm` run. The missed slot is checked again 24 hours later.
- **Read at 10:40 AM PT:** 4 of 4 ticks ok since the migration (7:37, 8:37, 9:37, 10:37 AM PT), 0 `pinnacle-wmc-drift-arm` rows, backlog 0.
- **Decision (Trevor: "make decisions on these yourself"): arm B is not chunked now.** Chunking it adds a loop and a cursor to a statement that is fast warm (25 ms) and reads about 3,440 cold blocks; with the kill contained and recorded, the cost of a miss is one slot's drift waiting a day. Chunk it if `pinnacle-wmc-drift-arm` logs more than 2 failures in 7 days. That threshold is in the 12-04 steer in `docs/overnight/focus.md` and in the 12-05 morning read.
- **The 2:37 AM tick with no row** stays unexplained (no heartbeat, so the scheduler did not reach the route). One missed hourly tick; the 12-05 read reports any other hour with no row.
- Items 2 and 3 passed as filed.

