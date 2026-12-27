# Daytime monitor 12-26 5:30 PM PT tick (ran 5:58 PM PT) — MFL player catalog and wallet pack value still time out in clusters right after a deploy

**Run state:** healthy otherwise. `rpc_ops_snapshot()` clean on security, no stalled pipelines, trust 44/44 ok, no pg_cron failures, CI green on every workflow for `edb344a`, production deploy for `edb344a` READY. Not in a disk-read spell at 5:59 PM PT (1 of 3 active sessions in IO wait). Client-error beacon: 0 rows in 24 h; telemetry is writing (371 rows in 6 h), last `client_error` 12-24 10:23 AM PT.

## Candidate — LOW-MEDIUM: the MFL catalog read and `wallet_held_pack_value` still time out together a few minutes after a deploy

- **Source:** Vercel `get_runtime_errors`, last 3 h (read 5:59 PM PT 12-26).
- **What was seen:** `[flow-items/mfl-player-catalog] read exceeded 8000ms` 11 times from 5 visitors on `/[collection]/market`, the most frequent read timeout in the window; `[api/public/wallet-packs/wallet_held_pack_value]` 57014 6 times from 6 visitors. Both have their latest hit at 5:46:49 to 5:46:51 PM PT, the same three seconds as `analytics_liquidity_distribution` 57014 and `flow-items/listing-board` 8 s. The production deploy for `edb344a` started at 5:41 PM PT, so these land about 5 minutes after it.
- **Why it may be new:** the 3:26 PM PT ledger entry moved the MFL *price ladders* to an hourly stored copy, and the 4:28 PM entry did the same for the Overview stats seed. The catalog read on the Market page is not covered by either, and it still leads the timeout list. The 8:34 AM PT filing today listed `mfl-player-catalog` among about 30 low-count timeouts. It now has more than twice the count of any other group.
- **Confound:** the MFL crawl in focus.md (5:20 PM PT steer) is running at the same time. That steer measured the crawl as not rendering `/mfl/market`. So this is probably the deploy's cold cache, not the crawl, but I have not split the two.
- **Risk read:** a few Market page visitors per deploy get the honest degraded panel. That is a user-facing failure but not a false claim. Low blast radius; the deploys today are frequent.
- **Suggested action:** before changing anything, count `mfl-player-catalog` timeouts per minute against the deploy times for 12-26 (runtime logs). If they cluster after each deploy, the 3:26 PM stored-copy pattern is the candidate fix for `get_mfl_player_catalog`. Check `wallet_held_pack_value` the same way. Measure in a quiet window; do not judge cost from these durations.

## Known and not re-filed
- `candy-owner-cards-upstream-403` reads severity high (no 200 since 12-13). Filed 12-14 (`2026-12-14T2235Z…`).
- `ufc-aptos-census` failure_rate medium, 2 of 6 in 3 days. Filed 12-16; the alarm pools across fixes, so it needs a split before acting.
- `topshot-store-sales` 21 failed runs in 24 h: an every-minute lane ("every answer failed: 1"), about 1.5 % of runs.
