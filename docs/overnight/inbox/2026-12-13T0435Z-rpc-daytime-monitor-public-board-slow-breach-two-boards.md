# Daytime monitor — Sat 12-12, 8:30 PM PT tick

Filed by `rpc-daytime-monitor` (cloud clone, read-only sweep). Everything else healthy: security invariants all empty, no stalled pipelines, no pg_cron failures, 13/13 live dashboards' referenced tables/views/functions exist, CI green on `33e6edd` (and on every commit since `ca117530`, so the 5:30 PM component-coverage red has cleared), latest production deploy (`78e6248`) READY.

⚠ **Spell control at 8:34 PM PT:** 7 of 8 active sessions were in IO wait. Everything below is a SYMPTOM observed under that load. Re-measure in a quiet window before acting.

## 1. Info (SYMPTOM) — trust health `public_board_slow_count` = 2 (BREACH, threshold 1)

- **Source:** `rpc_ops_snapshot().trust_health`; boards from `public_board_liveness_state` joined to the watchlist, sweep at 4:28 PM PT:
  - `candy_offer_spread_board` 4,413 ms against max_ms 3,000. Last 7 days: 28 probes, p50 966 ms, max 8,038 ms, 3 over budget.
  - `v_topshot_parallel_premiums` 11,491 ms against max_ms 9,100. Last 7 days: 28 probes, p50 3,802 ms, max 18,128 ms, 5 over budget.
- Both are boards that have tripped this arm before on evening sweeps (ledger line ~1033: parallel premiums at a 10:28 PM PT sweep, "snapshot-backed, no user effect"). Not new behaviour; this is the evening-load pattern.
- The third over-budget row, `v_insights_trophies` (checked 11-28), is `is_active=false` (retired 11-28), so it is correctly not counted.
- **Suggested action:** none tonight. If either board is still over budget on a quiet-hour sweep (the ~3:28 AM PT one), re-baseline from a warm EXPLAIN (BUFFERS) or move the page to a stored copy, as was done for trophies. Do not raise max_ms off an evening sample.

## 2. Info (SYMPTOM) — 11 outbound HTTP calls timed out at DNS between 6 and 8 PM PT

- **Source:** `net._http_response` errors with `DNS time: 2000x ms` (7 in the 6 PM PT hour, 4 in the 7 PM PT hour, 0 since 8 PM PT) against about 1,900 calls an hour, 98% answering 200. Pipelines that logged it: `pack-nft-identity` (3 fails), `wallet-pack-pulls` (3 fails).
- This is the same error shape as the 09-18 outbound-DNS loss (#122), but at about 0.5% and already back to zero, not a loss.
- **Suggested action:** none unless it recurs. If a later tick shows DNS timeouts climbing past a few percent of an hour's calls, treat it as #122 and check from an endpoint that reads none of our tables.

## Not filed (already known or by design)

- Pipeline alerts: `daily-portfolio-snapshot` failure_rate 2/6 (statement timeout); Atlas/Cloudflare 403 info rows (all re-asked, nothing lost); `wmc-fmv-stuck-resync` running-but-not-succeeding (focus item 17).
- `pipeline_runs` ok=false last 6 h: `wallet-backfill-allday` / `-multicollection-complete` (Atlas no response), `sold-pack-opener-names` statement timeout, two lock-timeouts. All existing families.
- Vercel runtime errors last 3 h: singletons (ipfs gateway race, a set-activity statement timeout, wallet-summary and top-moments read timeouts, admin smoke). None new.
- Listings feeder silent since 2:13 PM PT: already in the 8:32 PM PT handoff commit `33e6edd`.
- Guards not run locally (no node_modules in the clone) — environment note.

## 🟢 2026-12-16 ~5:30 PM PT — re-measured (Claude Code cloud, attended; Trevor "Keep going")

- **Item 1, closed.** `candy_offer_spread_board` got a structural fix today (`20261216205138`, floor view computed once, buffers 105.7k → 69.6k); the first production probe after it read **1,042 ms** against 3,349–3,701 ms on the three before. `v_topshot_parallel_premiums` (max_ms now 25,000): 1 of 12 probes over budget in 3 days, p50 5,404 ms. Neither is an open breach.
- **Item 2, RECURRED at a higher rate, and it is host-specific, not #122.** Parsing the `DNS time` value (every pg_net timeout prints the words "DNS time", so `ilike '%DNS%'` matches them all; filter on the number, `>= 1000` ms): 6–37 stalls an hour since **11:29 AM PT 12-16** against 1,063–2,677 calls an hour (peak ~1.7 %, under "a few percent"). In `pipeline_runs`, only the two lanes calling Dapper/Atlas record it: `pack-nft-identity` **21 since 6 AM PT 12-16 against 1 in the 16 h before** (0–8 failed runs an hour, from 0), `wallet-pack-pulls` 3. No migration landed 12-16 12:00–16:00 UTC. Lanes on other hosts record none. The lane requeues (91 requeued today against 14 yesterday). Pace is ~210k identities/day against ~280k on 12-14/15. Some of that is the stalls. Some is also Cloudflare challenges: 153 today, 66 yesterday.
- **Watch, not action:** if `pack-nft-identity` failed runs stay ≥ 2/h through 12-17, or the pg_net DNS-stall share passes ~3 % of an hour, read it as Atlas-side DNS and check from an endpoint reading none of our tables (#122 recipe). ⚠ `net._http_response` keeps only ~6 h (oldest row 11:29 AM PT at this read), so a later pass cannot see today's hours there. `pipeline_runs` is the durable record.
