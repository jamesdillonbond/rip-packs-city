# Daytime monitor — 12-20 11:33 PM PT tick

**Filed by:** rpc-daytime-monitor (cloud, read-only). **Positive control at filing:** 1 active session, 1 in IO wait — NOT in a spell now. Both items below were observed from Vercel runtime-error groups that sit in the past; they are **SYMPTOMS — re-measure in a quiet window before acting.**

Baseline this tick: security invariants all `[]`; `detect_stalled_pipelines` `[]`; trust health 44/44 ok; sentinel TS UUID 48h = 0; client_error beacon 0 in 6 h (7-day avg ~0.1 per 6 h); CI on `9e95941` all green, production deploy READY. Not re-filed (already owned): `ufc-aptos-census` 7/7 (Geomi credit cap, ledger), `candy-chain-sales` rate-limited (inbox `2026-12-21T0135Z`), `rpc-chain-arrivals-seed` 3:13 AM PT timeout (inbox `2026-12-20T1635Z`), the 4:11 PM PT startup-timeout minute, `fast-break-predictions` 9:41 PM PT failure (fixed by `5262b84`).

## 1. A one-minute burst of user-facing statement timeouts at 10:05 PM PT 12-20 (06:05Z), with no pg_cron failure in it

- **Source:** Vercel `get_runtime_errors` (6 h window). At 06:05:04–06:05:31Z: franchise-hub panels (`nba_top_shot:new-york-knicks`, `franchise-panini-editions:NBA:knicks`, 10 s bound), three Candy `get_set_activity` ISR revalidations (`palm-garden-inklings`, `2022-all-star-tricons`, `the-bat-cowl-collection`), `get_player_top_sales` (Candy `yordan-alvarez`, plus a `/character/` page), pack-detail `ev_contributors` + `get_pack_contents` (5 s bound), edition `market_bundle`. About 12 timeouts across ~7 route families inside 30 s. `sold-pack-opener-names` then failed with `canceling statement due to statement timeout` at 10:17 PM PT.
- **What is NOT there:** `cron.job_run_details` has **no failed job** between 4:16 PM and now, so this is not the pg_cron collision shape.
- **Related filing:** inbox `2026-12-19T0735Z-…second-timeout-window-10pm-pt-12-18…` saw a 10 PM PT window on 12-18. This is the same clock hour two nights later.
- **Risk read:** user-facing, but each surface degraded honestly (the entity sections log "degrading to empty"; check that none of those empties renders as a conclusion — see CLAUDE.md "an empty state that CONCLUDES"). Many distinct entity pages revalidating in the same 30 s reads like a crawler sweep; that is a hypothesis, not a finding.
- **Suggested action:** quiet-window re-measure. (a) Pull Vercel runtime logs for 06:04–06:06Z 12-21 and count requests by user agent, to tell a crawler burst from real visitors. (b) Read `pg_stat_activity` history / Supabase logs for that minute to see whether the DB was in IO wait. (c) If 10 PM PT recurs a third night, check the schedule for any non-pg_cron caller (GHA, cron-job.org) firing near 10:00–10:05 PM PT. Do not conclude a cause from this filing.

## 2. `/api/public/insights/tc-report` — `get_wallet_tc_report` hit its 8 s read bound 5 times for 5 visitors in ~28 h

- **Source:** Vercel runtime-error group `[public/insights/tc-report] code=timeout detail=RPC_READ_TIMEOUT … read exceeded 8000ms`, count 5, users 5, first 12-19 6:14 PM PT, last 12-20 10:47 PM PT. Not in any earlier inbox filing or the ledger (grep of `tc-report` / `get_wallet_tc_report`).
- **Risk read:** low–medium. Route answers an honest timeout (it goes through the `RPC_READ_TIMEOUT` path), so no false claim, but every affected visitor got no report. 5 of 5 distinct users means it is not one heavy wallet retried.
- **Suggested action:** quiet-window re-measure: run `get_wallet_tc_report` for a few wallets (a large Top Shot wallet and a small one) with `EXPLAIN (ANALYZE, BUFFERS)` and read blocks touched, not wall-clock. Compare the timeouts' times with the IO windows already on file (3–5:30 AM, 1–2:30 PM, ~4 PM, ~10 PM PT) before treating it as a slow function rather than a symptom of those windows.

## ⚠ Item 2 — re-measured 2026-12-21 ~11:45 AM PT (Claude Code cloud): the cost is HEAP FETCHES on cold pages, not the plan

- **10:12 AM PT fix (ledger):** the function now reads the wallet's Top Shot rows once (was four passes). pgss since 10:05 AM PT: 52 calls, **14.5k buffers/call** (was ~35k), 1.46 s mean. It helped the median, not the tail: 2 more 8 s timeouts at 10:54 and 11:29 AM PT.
- **Largest wallet in `wallet_backfill_state` (61,905 Top Shot moments), same function, back to back:** cold **44.0 s** — 110,662 buffers, **20,625 read** at ~2.1 ms each (42.9 s of the 44 s is read IO). Warm: **0.58 s**, same 110k buffers, 1 read. The plan is not the problem; cold pages are.
- **Where the reads go:** the main `agg` pass is an Index Only Scan on `idx_wmc_wallet_coll_ek_fmv_tier`, but **Heap Fetches 28,178 of 61,905** (45 %). `wallet_moments_cache` is **61.8 % all-visible** (184,624 / 298,674 pages) despite autovacuum at 10:44 AM PT (3,663 runs; scale factor 0.02): the table takes steady non-HOT updates (264 M updates, 3.6 % HOT), so the visibility map never stays set. A big wallet pays one random heap read per unset page. The rookie section (Section 2) costs 4k buffers and is not the problem.
- **What would move it (NOT done — each is a decision, not a patch):** (a) a per-wallet report snapshot read first (helps repeat visitors only; 5 of 5 timeouts were distinct visitors); (b) fewer non-HOT wmc updates (every `fmv_usd` write touches the 1.1 GB covering index, so it can never be HOT) — find the dominant writer first, `pg_stat_statements` tracks top-level only here; (c) let the route wait longer than 8 s for a large wallet with a loading state. A timeout raise alone does not reach a 44 s cold read.
- **Honesty check:** the route answers the timeout as `RPC_READ_TIMEOUT` (no false report), so no user saw a wrong number.

## Item 1 — pg_cron side read 2026-12-21 ~12:00 PM PT (Claude Code cloud): what runs at 10:02–10:07 PM PT, and what it rules out

- **Jobs running in 06:02–06:07 UTC on ≥4 of the 7 nights 12-15..12-21 (>15 s each):** 984 `rpc-panini-sales-analytics-refresh` (`2,32 * * * *`, cron_heavy), 633 `rpc-pack-pulls-id-neighbours` (`4 */3`), 946 `rpc-sold-container-open-search` (`3-59/5`), 76 `rpc-recover-null-serial-sales` (`5 * * * *`), 427 `rpc-pgss-snapshot` (`5 */2`), 969 atlas listing sync, 208 `rpc-refresh-topshot-pack-rip-values` (`5 */6`), 603, 463, 738, 302, 834 and others. The same set runs at 12:0x and 18:0x UTC except that 302/738/1017 appear less often.
- **Ruled out as the single cause:** job 984 ran **544 s** at 10:02 PM PT on 12-18 (a burst night), but **47 s** at 10:02 PM PT on 12-20 (the other burst night), so it does not explain both. Job 208 runs at :05 every 6 h, including 4 AM / 10 AM / 4 PM PT, so it does not explain why 10 PM is special either.
- **Corroborating signal:** job 633 (id-neighbours, 120 s cap) fails mostly at 4:04 PM PT (4 of 10 runs since 12-11) and 10:04 PM PT (3 of 11); 1 of 11 at each other slot. The 4 PM slot is a known IO window; 10 PM now looks like a second one, not a pg_cron collision.
- **Still open:** the user-agent split of the 06:04–06:06Z requests (crawler or people). Vercel keeps about 1 day of runtime logs, so it can only be read the night it happens.

## Item 2, cont. — WHO rewrites `wallet_moments_cache` (2026-12-21 ~12:30 PM PT, Claude Code cloud). Decision options; nothing changed.

- **Rate:** `n_tup_upd` rose 116k in 38 min (11:40 → 12:18 PM PT) ≈ **4.4 M updates/day on a 7.0 M-row table**, 3.6 % HOT. A non-HOT update writes a new entry in **all 22 indexes (7.66 GB)** and clears the page's all-visible bit — which is what makes a big wallet's read cold (item 2 above).
- **1 % TABLESAMPLE, rows touched in the last 24 h, by column:**
  - **Candy MLB `last_seen_at`: 5,106 of 14,454 sampled (35 %, ≈ 510k rows/day).** `candy-wallet-refresh` (1,332 runs/day) and `candy_touch_wmc_seen` stamp it. `last_seen_at` is in no index, so these COULD be HOT, but the table's pages are full (default fillfactor 100), so almost none are.
  - **All Day `lock_checked_at`: 3,767 of 10,292 (37 %, ≈ 380k/day).** `allday-lock-refresh` stamps every examined row: e.g. 13,623 rows written for **26 real lock flips** at 11:23 AM PT (99.8 % stamp-only). `lock_checked_at` is in 4 indexes, so each stamp is non-HOT by construction. Already cut 6× on 10-04 (REVERIFY 24 h, route header).
  - Top Shot: 1,799 / 44,074 `last_seen_at`, 1,713 created, 498 lock — normal ingest.
- **Options, each a trade-off for Trevor, not a fix to ship blind:**
  1. **Candy: stamp `last_seen_at` only when it is older than N hours** (e.g. 24 h), in the touch path. Cuts ≈ 510k writes/day to ≈ 1 per row per day or less; the only reader of the stamp is the prune/staleness logic, which works in days. Lowest-risk of the three; needs the touch function's readers checked first.
  2. **All Day: REVERIFY 24 h → 72 h** (one constant in `app/api/cron/allday-lock-refresh-batch/route.ts`). ≈ 380k → ≈ 130k stamps/day; the readers' 7-day promise keeps 2.3× margin. Cost: a newly locked/unlocked All Day moment shows the old state up to 3 days instead of 1.
  3. **Structural: move the per-row check stamp out of the wide table** (a per-wallet `last_lock_walk_at` + stamp rows only on a flip). Removes ≈ 380k non-HOT writes/day with no freshness loss; touches the picker RPC, the readers' age check and the guard tests.
  - Not recommended: `ALTER TABLE … SET (fillfactor = 90)` — only new/rewritten pages get the space, so it needs a table rewrite (`VACUUM FULL`/`pg_repack`) of a 2.3 GB heap + 7.7 GB of indexes to take effect.

## Option 1 re-checked (~12:10 PM PT, 12-21) — NOT a code-only change; do not ship it as one

Two facts from the code rule out "only stamp Candy `last_seen_at` when it is older than N hours" as a drop-in:

1. **The stamp is the retirement's evidence of presence.** `candy_retire_wallet_unseen(p_wallet, p_walk_started_at)` (20261108204117) deletes every Candy row of the wallet with `last_seen_at < p_walk_started_at`. A held card whose stamp was skipped would be **deleted** by the same complete walk that saw it — the fail-OPEN rule inverted.
2. **The write is an upsert of the whole row** (`lib/candy/refresh-wallet.ts`, the `rows` map ~line 292 and the escrow rows ~343). `ON CONFLICT DO UPDATE` writes a new tuple even when every column is equal, so dropping `last_seen_at` from the payload alone saves no tuple and no index entries.

What a real fix needs, together: (a) retirement keyed on the walk's explicit seen-id set (pass `text[]`, `DELETE … AND NOT (moment_id = ANY(p_seen))`) instead of the timestamp — a migration plus a pinned-function change; (b) a differential write — read the wallet's existing Candy rows first, upsert only new/changed rows, touch `last_seen_at` only past a throttle; (c) re-check the other `last_seen_at` readers (`lib/candy/edition-floor-listing.ts:58` `.gte("last_seen_at", since)`, `prune_stale_wmc`) against a coarser stamp. That is a design change, not tonight's lever. Options 2 (All Day REVERIFY 24 h → 72 h) and 3 stand as filed.
