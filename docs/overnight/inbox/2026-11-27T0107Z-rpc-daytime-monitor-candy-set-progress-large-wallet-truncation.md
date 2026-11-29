# Candy set-progress read truncates for large candy wallets (maxPages=20 / 57014 timeout)

**Filed:** 2026-11-27 ~01:07Z by `rpc-daytime-monitor` (read-only daytime pass). Written to the MOUNT — push route unavailable this run (VM `/sessions` disk 100% full, 0 bytes; same block as `2026-11-26T1936Z-rpc-daytime-monitor-vm-sessions-disk-full-blocks-push-route-1.md`). Night pass: sweep onto main and add the INDEX.md entry in that commit.
**Priority:** LOW
**Source:** Vercel runtime errors (production, last 18h), route `/api/candy-set-progress` — two facets of one event:
- `[candy-set-progress/owned] hit maxPages=20; result is partial` — count 3, 2 users, 2026-11-26T23:24:58Z → 2026-11-27T00:49:25Z, lastDeployment `dpl_gi5FJEZ1` (087eef75).
- `[api/candy-set-progress] code=timeout detail=57014 candy holdings read was truncated` — count 3, 2 users, same window/deploy.

**What it is:** a NEW-today cluster (both groups first seen 23:24Z 11-26). A large candy wallet's set-progress read either hits the route's 20-page pagination cap or the candy-holdings read hits statement_timeout (57014), and the route returns a PARTIAL / truncated set-progress to the user. Honest, logged degradation (returns partial) — not a crash, no write path, no data-integrity defect. candy_mlb now carries ~21,534 editions, so a whale candy wallet's full holdings walk is crossing the read budget.

**Risk read:** LOW. User-facing data-completeness degradation (set progress may undercount a very large candy wallet), confined to 2 users / 3 events in ~1.5h. Not attributable to a ship — the deploy on the rows is just the current prod and its change (pack sniper) is unrelated to this route.

**Suggested action (night pass):** identify the affected wallet(s) from the route's own log / `usage_events.metadata`, confirm it is whale-wallet-bound (one or two large candy wallets) vs a general regression, then consider a covering index or a budget raise on the per-wallet candy holdings scan, or a higher/removed `maxPages` for candy given edition-count growth. Verify any fix with EXPLAIN (the read actually index-binding), not wall-clock.

**Not a spell:** positive control at 01:05Z was io_wait 7 / active 6 with a fast `rpc_ops_snapshot()` and fresh trust health — no saturation, so this is a genuine per-wallet read-budget issue, not uninterpretable saturation collateral.

## ✅ RESOLVED — 2026-11-28 ~9:05 PM PT (Cowork, attended): not a collector, working as designed
- 5 of the 6 `candy-wallet-refresh` runs (11-26 3:23–4:48 PM PT) walked ONE wallet, which is on `candy_holder_board_exclusions` (holder_kind `candy_inventory`, decided 2026-11-08 under Trevor's request: "Candy inventory wallet … Not a collector"). It is in no saved wallet. Measured tonight: it holds **125,045** Candy MLB rows in `wallet_moments_cache` (9 % of all 1,370,942, across 15,920 wallets), 98,446 of them last seen > 7 days ago, 0 Candy MLB sales as buyer or seller in 30 days. The 6th run (a different, normal wallet) completed in 24 s.
- So the walk hitting its time budget / 20,000-asset cap, and set-progress refusing a partial count (its `owned` read caps at 20 pages; the route's own comment puts the largest real holder at ~1,900 rows), are the guards doing their job on Candy's own stock. INFERRED: the set-progress events (same window, 11-26 3:24–4:49 PM PT) are lookups of the same wallet; refuted if a collector wallet with > 20,000 Candy rows appears (`… group by wallet_address having count(*) > 20000`, excluding `candy_holder_board_exclusions`). No collector's numbers are affected.
- No change made. A possible saving later (not needed): skip `candy_holder_board_exclusions` wallets in the on-demand refresh.
