# Daytime monitor 12-18 11:35 AM PT — `panini_deal_board_all` statement timeouts: 6 in the last 3 h (Vercel), against 2 in 34 h at the 6:02 AM PT read

Filed by `rpc-daytime-monitor` (read-only). Everything else green at 11:35 AM PT; see "Rest of the sweep".

## 1. `panini_deal_board_all` timeout rate up since this morning's watch read (SYMPTOM)
- **Source:** Vercel `get_runtime_errors`, window = last 3 h (8:35–11:35 AM PT): group `[panini-more-boards] panini_deal_board_all: canceling statement due to statement timeout`, **count 6, users 6**, last 11:22 AM PT, routes `/api/cron/refresh-insights-cache` and `/login.rsc`, last deployment `dpl_3aLFLTSFLeVodR7gsZ1qwEtwYVHc` (`643dcaa`).
- **Baseline:** ledger 12-18 6:02 AM PT read of the one-pass rewrite (`20261217030839`): 2 timeouts in 34 h (last 2:07 AM PT); the 9:xx AM entry left it as a watch, "not closed".
- **Positive control at 11:35 AM PT:** 0 active sessions, 0 in IO wait — no spell now, but the 3 h window's conditions are not known; the timeouts may have landed in a busier stretch.
- **User effect:** per the ledger, readers keep the last good copy, so likely none on the page. Note `/login.rsc` among the routes — a sign-in page render reaching this board read is worth one look (a shared layout/prefetch?), independent of the timeout rate.
- **Risk:** low (read-only). **Suggested action:** quiet-window re-measure — split the 6 by timestamp (Vercel runtime logs) and compare against `pg_stat_statements` calls for the view since 6 AM PT; if the rate holds, the lever the 6:02 AM entry already named is the smaller `panini_fmv_snapshots` (prune superseded snapshots, a product call). Do not attribute a cause from this count alone.

## Known, not re-filed
- Trust breaches `public_board_slow_count`=2 (same 3:28 AM PT sweep; filed 8:33 AM, inbox `2026-12-18T1635Z`) and `topshot_container_missing_recipe_count`=1 (down from 2; known since 12-08).
- `candy-owner-cards-upstream-403` high: candy.io blocking reads since 12-13 (ledger 12-14 10:05 PM PT, "open, not fixed").
- `ufc-aptos-census` 8/8 failed: Geomi credit cap until Jan 1 (ledger 12-16).
- Other runtime errors in 3 h are single occurrences: ipfs-media race, trophy-challenges probe >3 s, collection-snapshot 20 s, panini-collection 25 s, Bucks franchise panel >10 s, edition related timeout.

## Rest of the sweep (11:35 AM PT)
security 4/4 clean · stalled [] · pg_cron failures [] · trust 42/44 (both known) · client_error beacon 0/24 h · 13/13 dashboards: 72 referenced objects resolve, no new `docs/cowork-skills/*.html` · CI green on `e5566cb` (docs-only tip; production `643dcaa` READY) · DB 70,223 MB · guards not run locally (no node_modules).

## ✅ RESOLVED — 12-18 8:10 PM PT (Claude Code cloud, attended)

10 timeouts in the 23 h to 7:13 PM PT (Vercel, query `panini_deal_board_all`), 8 of them 9:20–11:50 AM PT. The warm route's `maxDuration` is 60 s, so a longer read timeout does not fit. Instead, `mv_panini_deal_board_all` (migration `20261219031651`) is a copy refreshed by pg_cron job 1043 at :02/:18/:32/:48, with no 30 s cap. Its first two runs took 20.3 s and 27.3 s. `readDealsAll()` in `lib/insights/panini-more-boards.ts` reads the copy when it is no more than 35 minutes old, and the live view otherwise. Ledger: 7:17 PM PT and 8:10 PM PT entries. Watch: 0 timeout lines over the next 24 h.
