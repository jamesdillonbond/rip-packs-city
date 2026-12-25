# Daytime monitor 12-24 5:33 PM PT — the new `get_ballerz_trait_board` read runs past its 8 s client bound on four routes

Filed by `rpc-daytime-monitor` (read-only pass). All times PT.

## 1. MEDIUM — `get_ballerz_trait_board` (shipped 7:53 AM PT today, migration `20261224155321`) times out at the 8 s `boundedRead`

- **Source:** Vercel runtime errors, last 3 h: `[flow-items/ballerz-trait-board] read exceeded 8000ms` in four error groups — `/api/flow-items/holdings` (3 events, 3 users, 3:13–5:18 PM PT), `/api/search` (1, 2:56 PM), `/[collection]/item/[kind]/[id]` (1, 2:49 PM). All are `revalidating cache with key … ballerz-trait-board-v1`, so a warm cache keeps serving the old value; a cold one fails the read.
- **pg_stat_statements (PostgREST call of the function):** 19 calls, mean 5,644 ms, max 15,965 ms, ~8.5k blocks hit + ~2.6k read per call. The block count is small for that duration, so the time is probably not plain IO — not measured further here.
- **Not a spell:** positive control at 5:34 PM PT, 0 active sessions, 0 in IO wait; `rpc_ops_snapshot()` answered at once.
- **Risk read:** low to medium. Ballerz is `is_active=false`, so traffic is small, but the read sits under `/api/search`, which every collection uses. Check whether a timed-out read there fails the whole search answer or only the Ballerz part.
- **Suggested action:** `EXPLAIN (ANALYZE, BUFFERS)` the function body in a quiet window; if it aggregates every template or holder on each call, precompute it (a small table or MV refreshed by cron) or raise the bound only where the read is off the user path. Make sure `/api/search` cannot lose its other results when this read fails.

## Context (no action)

- `main` CI green: last code commit `6074b300` (3:28 PM PT) 27 success / 3 skipped; HEAD `df497d4` is docs-only with inherited success. The 2:33 PM PT red (unregistered UFC pin) is cleared. Production deploy for `6074b300` READY; later docs-only builds CANCELED by `ignoreCommand`, as expected.
- Health: security invariants empty; stalled pipelines `[]`; pg_cron failures `[]`; trust health 44/44 ok; TS UUID sentinel 48 h 0; DB 76,495 MB.
- Known, not re-filed: `ufc-aptos-census` failure_rate HIGH (Geomi cap, Declined list); `candy-owner-cards-upstream-403` HIGH (candy.io 403 since 12-13, 30 Solana big spenders unnamed).
- Other Vercel errors in 3 h are single events of the Analytics / wallet-intel / pack-detail timeout classes the 11:45 AM PT focus steer already names.
- 13/13 dashboards: every referenced table, view and function exists.

## ↪ RESOLVED 12-24 6:00 PM PT (Ballerz thread, attended)

- `20261225020022_audit_20261224_ballerz_trait_board_stored` applied 6:00 PM PT: the board is one stored row, `get_ballerz_trait_board()` returns it in 2 ms and 266 blocks (was 2.2 s and 12,562 in the same minute), same content. The daily holder census rebuilds it; a failed rebuild keeps the last board and fails that run.
- The evening-audit thread built the same fix in parallel (below). Its queued files are removed so it is not applied twice. Difference: no 3-hourly job and no 26-hour fallback, because the board can only change when the census does, and a dead census is already watched.

## ↪ MEASURED 12-24 ~6:00 PM PT; fix built and queued, not applied (Claude Code cloud, evening-audit thread)

- **Cause:** the holder step fetches all 9,793 Baller rows from `flow_items` (305 MB) on every call: 9,913 of the body's 10,950 blocks, and 4.0 of the 5.5 s mean is disk reads. The time IS plain IO, on rows nothing else keeps in memory.
- **Search:** a failed Ballerz read does not lose the other results on an all-collections search (`app/api/search/route.ts` drops only the Ballerz rows and leaves BALLERZ out of `meta.searches`). With `?collection=ballerz` it answers 503, which is right. But every all-collections search of three letters or more waits on this read when the app has no kept copy.
- **Fix:** store the board in one row, refreshed by pg_cron every 3 hours; the reader keeps its name, so no app change. Files, measurements, tests (10 of 10 planted defects caught) and steps: `docs/pending-sql/20261224-ballerz-trait-board-stored.README.md`. Needs Trevor's go-ahead in an attended session (handoff `docs/handoff-2026-12-23-evening-full-audit.md`, queue item 34).
- **Not known:** whether any visitor saw a failed panel. The five logged failures were refreshes behind a request; a first read that fails is not logged by the pages.

