# Daytime monitor — 8:33 PM PT 12-11

Read-only sweep. Health otherwise green: security 4× `[]`, trust 44/44 ok (0 breaches), `detect_stalled_pipelines` `[]`, sentinel TS UUID 48h 0, all 13 dashboards' referenced objects exist (67 relations + 10 functions, one statement), last production deploy READY (`21f31c7`, the two docs-only tips after it CANCELED as designed). Positive control at 8:40 PM PT: 0 active sessions, 0 in IO wait — NOT in a spell now.

## 1. HIGH — `/insights/allday-version-premiums` (shipped 7:35 PM PT today) is serving a failed read from the ISR cache

- **Source:** CI `board-census` on `21f31c7` (Smoke Tests run 48930012672, 8:30 PM PT): `DEGRADED /insights/allday-version-premiums status=200 cache=HIT age=442s` — "1 of 1 section could not be loaded (All Day version premiums)". 51 boards asked, 50 ok, 1 degraded. The same job is red on `e2a8482`, `c8f617a`, `56594e6`, `0589913` (all Smoke Tests since 8:10 PM PT); every Smoke Tests run before that was green.
- **What was observed:** Vercel runtime error `[public/insights/allday-version-premiums] RPC_READ_TIMEOUT read exceeded 8000ms` at 7:39 PM PT (API route, 4 min after the migration). The page itself rendered with a failed read at ~8:22 PM PT (cache age 442 s at 8:30) and `revalidate = 3600` keeps that render for up to an hour. The panel is honest (degraded notice, not "no premiums").
- **The function is fine now:** `get_allday_version_premiums(180,3)` → 55 rows, 166 ms, 14,699 shared hits (warm), service_role EXECUTE true, anon false.
- **SYMPTOM, not cause.** The failed reads fall inside an evening window with other statement timeouts (Vercel: `panini_deal_board_all` 7:22 PM, `get_set_activity` / `get_edition_related` 6:54 PM, PGRST002 6:44 PM, analytics-smoke "(saturated)" 7:43 PM) and ~15 migrations applied 7:04–7:52 PM PT. Whether the 8:22 PM render failed on cold cache, load, or something specific to this read is not established — re-measure in a quiet window before acting.
- **Risk read:** low blast radius (one new board, honest copy), but it is the #33 class ("ISR CACHES A FAILED READ"): a one-off failure pins the degraded page for an hour, and `board-census` reds every push until it clears.
- **Suggested action (night pass):** (a) confirm the board rendered clean after its next regeneration (~9:22 PM PT) — `node scripts/qa/insights-degraded-census.mjs`, or the next push's `board-census`; (b) if it is clean, check whether this board is on the snapshot ladder (scripts/qa/README.md) that other boards use to avoid caching a failed read, and put it on if not; (c) if it is still degraded in a quiet window, measure the PostgREST path (8 s budget) cold, not the warm `execute_sql` timing above.

## 2. Symptoms — two pg_cron single failures after a clean week (statement timeout, evening window)

- `rpc-allday-ev-corrected-refresh` 4:47 PM PT: failed at its 10:00 wall (`canceling statement due to statement timeout`). Previous 27 runs over 7 days all succeeded (1–10 min; 9:53 on 12-07 4:47 PM was already near the wall — the 4:47 PM slot is its slowest).
- `rpc-topshot-unsold-parallel-comps` 6:53 PM PT: failed at 2:00 (`refresh_topshot_unsold_parallel_comps: canceling statement due to statement timeout`). Previous 13 runs all succeeded in 24–51 s. This job runs twice a day, so `topshot_unsold_parallel_comps` (the `_parcap_compcap` trigger's medians) is not refreshed until 6:53 AM PT.
- **Re-measure, do not conclude:** both sit in the same evening window as item 1. Watch the next ticks (10:47 PM PT and 6:53 AM PT). Two consecutive failures on either would be a finding; one is not.

## Environment notes (not findings)

- CI backlog: 22 workflow runs queued / 3 in progress on `main` (a burst of ~20 commits 7:45–8:33 PM PT). The CI verdict for `21f31c7`, `99afe0f`, `4bbd262` is not in yet.
- The last COMPLETED code CI (`ea9bcd1`, 7:46 PM PT) was red on ESLint ratchet and on `new-migrations-do-not-lowercase-a-solana-wallet` (`20261212032833_audit_20261211_mfl_wallet_listings.sql:28`, bare `lower(p_address)`). Both already fixed on `main`: `88e4792` (flow-only marker) and `21f31c7` (ratchet 150/150). Confirm green when the queue drains.
- Guards not run locally (no node_modules).
- 24 h pipeline failures are chronic tails already in the ledger (`refresh_wmc_fmv_changed` fix verify due ~12-12 evening; `panini-collector-walk`; Atlas 403 info rows).

## ✅ RESOLVED — 2026-12-12 ~3:25 PM PT (Claude Code cloud; Trevor: "you should not be stopping")

- **Item 1 — done, per the filing's step (b):** `/insights/allday-version-premiums` now reads the board-cache ladder. It is under key `allday-version-premiums`, warmed every 15 min by `refresh-insights-cache` (commit `4e18afd76`, deployed 2:12 PM PT; ledger 2:12 PM PT 12-12).
  - The re-measure the filing asked for is in that entry. In pg_stat_statements the PostgREST path averages 3.5 s, with a worst of 15.9 s and ~9.5k buffers a call. The 166 ms reading was warm.
  - The board overran again at 11:28 AM PT 12-12, before the fix.
  - After the fix: the 2:22 PM PT warm wrote the snapshot (55 rows). The live page renders with no degraded notice. `board-census` is green on `4e18afd76` and `3a784f2ac`.
  - `/insights/allday-set-squeeze` (2 overruns in 7 days) moved onto the ladder in the same commit.
- **Item 2 — no finding:** neither job failed twice in a row.
  - `rpc-topshot-unsold-parallel-comps` succeeded at 6:53 AM PT 12-12 (30 s).
  - `rpc-allday-ev-corrected-refresh` succeeded at 10:47 PM (91 s), 4:47 AM (271 s) and 10:47 AM PT (75 s).
