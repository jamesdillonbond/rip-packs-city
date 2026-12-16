# Daytime monitor — 12-16 11:30 AM PT

**Overall: AMBER, nothing broken.** Security clean (all four arrays empty), no stalled pipelines, no pg_cron failures, not in a spell (0 active / 0 IO-wait sessions). All 13 live dashboards' referenced tables, views and functions exist. Production is READY on `777eb172` (the 11:31 AM PT audit ship). CI on that commit was still running at 11:34 AM PT; CI on the previous commit, `e02371e`, is green.

Already known, so not re-filed here: `public_board_slow_count` = 1 (`candy_offer_spread_board`, inbox `2026-12-16T1635Z` item 2), the `dapper-atlas-ondemand-upstream-404 · high` false page (same filing, item 1), and the Dune 402s (credits used up; the 402 latch and `paused=true` shipped 11:13 AM PT, so the `stage-topshot-acquisitions-dune-reveals` failures should stop now).

## 1. `dapper-pack-pulls-upstream-404` is raised at **high** for 2 base-rate 404s among 24 200s, the same defect as the on-demand arm in `2026-12-16T1635Z` item 1

- **Source:** `rpc_ops_snapshot().pipeline_alerts` → `check_edge_fn_http_failures()`, lane `dapper-pack-pulls`.
- **Observed (11:34 AM PT, 2 h window):** `pack_pull_requests` holds 2 × `http_404` (LaLiga `kind=wallet`, last at 11:14 AM PT), 6 × `http_403` (NFL, challenge base rate, raised as info), and 22 × 200 (8 LaLiga, 14 NFL). The rule "any other 4xx → high" pages on the 404s even though the lane is delivering.
- **Risk read:** low. The problem is how the alarm is graded. No data is affected.
- **Suggested action:** fix this arm in the same change as the on-demand arm. Treat a 404 whose body is `404 page not found` like the Atlas market and editions lanes do: info, unless no 200 lands in the window. Pin both arms with a planted 404 among 200s, and assert that the alert is info. Re-read the live `prosrc` before the `CREATE OR REPLACE`.

## ✅ RESOLVED — 2026-12-16 12:48 PM PT (Claude Code)

`20261216204843_audit_20261216_atlas_404_route_miss_is_base_rate_on_ondemand_and_pack_pulls`: in the
atlas-ondemand and pack-pulls arms of `check_edge_fn_http_failures()`, a 404 whose body starts
`404 page not found` now follows the 403/429 rule (info unless the lane got no 200 and 3+ 4xx in the
window). Same-minute read, 2 h window: both `-404` rows **high → info**; the `-403` rows unchanged.
