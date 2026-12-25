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
