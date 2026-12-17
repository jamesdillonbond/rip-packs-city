# Daytime monitor — 12-16 8:30 AM PT (first tick of the day)

**Overall: AMBER, nothing broken.** No live security drift, no stalled pipelines, no pg_cron failures. Both cross-collection steps succeeded at 2:02 and 2:35 AM PT (cohort mat 497 rows). CI on `6059826a` is green: every docs-only job passed and the rest were skipped. Production is READY on `b8e2269cb`; the later commits are docs-only, so their deploys were CANCELED by `ignoreCommand`, which is expected. DB 68,810 MB. The client-error beacon shows 0 rows in 24 h and 0 the day before. Not in a saturation spell: 1 active session at sweep time. Guards were not run locally because the clone has no node_modules.

**Overnight watch closed:** job 1033 ran at 2:23 AM PT 12-16 and succeeded in 253 s, so its last four runs are all clean (2:23, 4:23, 6:23, 8:23 AM PT; max 304 s).

Already known, so not re-filed here: the Dune 402s (credits used up; history and mints stopped 12-15, reveals still failing; ledger #264, retry 01-14), the `candy-owner-cards-upstream-403 · high` alarm (ledger 12-15, built to fire this way), and the `pinnacle-image` `_next/image.js` not-found errors (inbox 10-19 and 10-22).

## 1. `dapper-atlas-ondemand-upstream-404` is raised at **high** for three base-rate 404s from scheduled pack-sales lanes, not from user lookups

- **Source:** `rpc_ops_snapshot().pipeline_alerts` → `check_edge_fn_http_failures()`, lane `dapper-atlas-ondemand`.
- **Observed:** "3 ON-DEMAND Atlas call(s) (atlas_resolve_username_begin / atlas_verify_listing_begin …) returned HTTP 404 … 200s in window: 232", severity **high**. Joining `atlas_ondemand_requests` to `net._http_response` shows the table now holds more than username lookups and listing verifications. It also carries `pack-sales:nba:head`, `pack-sales:nfl:head`, `allday-nfts-by-owner`, and `disney:*Service/*`. All three 404s are `pack-sales:{nba,nfl}:head` (7:29, 7:48 and 8:25 AM PT), and their body is `404 page not found`. That is the same base-rate 404 that every other Atlas lane files at **info** right now: editions 0.6 %, market 0.2 %, pack-book 0.4 %, pack-supply 1.4 %.
- **Defects:** (a) the alert text names user lookups, but every 404 came from a scheduled lane; (b) the arm's rule "any other 4xx → high" turns a 404 rate of about 0.4 % into a page. Nobody can act on this alarm, and it teaches the reader to ignore the arm.
- **Risk read:** low. This is an alarm classification problem, and no data is affected.
- **Suggested action:** in the `dapper-atlas-ondemand` arm, either group by `atlas_ondemand_requests.fn` so the pack-sales and other scheduled callers are named and judged on their own, or treat a 404 with body `404 page not found` like the other Atlas lanes do: info unless no 200 lands in the window. Pin it with a planted 404 among 200s and assert info. Re-read the function's live `prosrc` first, because it is a full-body write (CLAUDE.md).

## 2. `candy_offer_spread_board` has gone over its 3,000 ms cap on two quiet 3:28 AM PT probes in a row, which is the condition the 12-13 watch set for acting

- **Source:** `public_board_liveness_history`. It is the only live breach of `public_board_slow_count` (the other row over cap is `v_insights_trophies`, last probed 11-28, so it is stale).
- **Observed:** the 3:28 AM PT probes over the last five days read 673, 1,988, 549, **17,535** (12-15) and **3,349** (12-16) ms. The last five probes in a row are all over cap: 7,794 / 12,131 / 17,535 / 2,276 (under) / 3,450 / 3,701 / 3,349 ms. Before 12-14 the board was usually 0.5–2 s. Row count is flat at about 2,650–2,700. The 12-13 ledger entry said "act only on a quiet-hour overrun", and the 12-15 4:35Z filing asked for a quiet-window re-measure. Two quiet-hour overruns are now on record.
- **Risk read:** low to medium. The board is public, and it is still about 9× under the ~30 s read path, but its level has shifted up since 12-14.
- **Suggested action:** run `EXPLAIN (ANALYZE, BUFFERS)` on the board's view in a quiet window and compare buffers with a pre-12-14 baseline, if one is recorded. Then decide between fixing a plan or index regression and re-baselining `max_ms` with a 7-day p50/p95, the way `allday_scarcity_board` was re-baselined on 12-13 (`20261214024026`). Do not raise the cap without the buffer read.

## ✅ Item 1 RESOLVED (item 2, `candy_offer_spread_board`, still open) — 2026-12-16 12:48 PM PT (Claude Code)

`20261216204843_audit_20261216_atlas_404_route_miss_is_base_rate_on_ondemand_and_pack_pulls`: in the
atlas-ondemand and pack-pulls arms of `check_edge_fn_http_failures()`, a 404 whose body starts
`404 page not found` now follows the 403/429 rule (info unless the lane got no 200 and 3+ 4xx in the
window). Same-minute read, 2 h window: both `-404` rows **high → info**; the `-403` rows unchanged.

## ✅ Item 2 RESOLVED — 2026-12-16 12:51 PM PT (Claude Code)

Buffer read (warm, midday): the probe's `count(*)` shape 83.8k buffers / 179-297 ms; the full page read
105.7k / 505 ms. The slow 12-14/15 probes coincided with every other board slowing too (47 boards averaged
1.1-1.4 s those minutes — estate load, not this view); the latest 3.3-3.7 s readings are this view alone.
`candy_listing_floor` was planned TWICE (~36k buffers each). `20261216205138` computes it once in a
MATERIALIZED CTE: **105.7k → 69.6k buffers (-34 %), 505 → 290 ms**, rows identical (2,735 = 2,735,
EXCEPT ALL 0 / 0, asserted in the migration's own transaction). Cap NOT raised. Watch: the next 3:28 AM PT probe.

**Post-ship read (5:22 PM PT 12-16):** the 4:28 PM PT production liveness probe read **1,042 ms** (2,727 rows). The four probes before the fix read 3,349–3,701 ms. One sample, at an evening hour.
