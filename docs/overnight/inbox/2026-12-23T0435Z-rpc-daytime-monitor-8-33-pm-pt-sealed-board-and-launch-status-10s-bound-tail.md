# Daytime monitor 12-22 8:33 PM PT — /sealed board and sealed launch-status reads hit their 10 s bound (5 visitors in 24 h)

Run: rpc-daytime-monitor, 12-22 8:33 PM PT. Everything else healthy (trust 44/44 ok, 0 stalled, 0 pg_cron failures, security clean, CI green on 44ec654, production deploy READY, 13/13 dashboards' objects present). Measured in a QUIET window (0 IO-wait, 0 active sessions at 8:35 PM PT).

## 1. /sealed board read exceeds its 10 s bound — 3 visitors, new since the sealed board shipped
- **Source:** Vercel runtime errors (6 h window): `[sealed] board bound [sealed/sealed_board] read exceeded 10000ms` ×3, first 12-21 8:36 PM PT, last 12-22 8:15 PM PT, route `/sealed`; paired `revalidating cache … sealed-board-view-v1-["pokemon","spread",null,200,null] Error: board` ×3 (so the failed revalidate is NOT cached — the ISR path throws, good).
- **pg_stat_statements (since last reset):** the PostgREST shapes of `get_sealed_board_view` — 246 calls mean 624 ms / **max 27.4 s** / 5,362 blocks per call; 47 calls mean 1.2 s / max 11.4 s / 8,806 blocks per call; 568 calls mean 42 ms (cheap shape). The tail crosses 10 s while the mean is well under it, so the defect is a TAIL, likely one view (`spread`, Pokémon, limit 200) and/or a cold-cache read.
- **Risk:** low — visitors see the honest board-unavailable state, not a wrong board. Not urgent.
- **Suggested action:** EXPLAIN (ANALYZE, BUFFERS) `get_sealed_board_view('pokemon','spread',NULL,200,NULL,NULL)` warm vs cold; compare blocks against the cheap shape. If one view carries the tail, precompute it (the board MV pattern) rather than raising the bound. Several `get_sealed_board_view` bodies changed 12-21/12-22 (migrations 20261222033729, 050540, 054336, 060213) — split pgss/route errors on those change points before attributing.

## 2. Sealed launch-status read exceeds its 10 s bound on /[collection]/overview and edition pages — 2 visitors
- **Source:** Vercel: `[sealed] launch coverage bound [sealed/sealed_launch] read exceeded 10000ms` ×2 (12-22 9:04 AM PT and 7:35 PM PT), routes `/[collection]/overview.rsc`, `/[collection]/edition/[slug]`, with `sealed-launch-status-v1 Error: launch` revalidate errors.
- **Risk:** low-medium — a sealed-only read is on the critical path of every collection overview/edition page render; a 10 s wait there costs pages unrelated to sealed product.
- **Suggested action:** name the function behind `sealed-launch-status-v1` (lib/sealed/public-board.ts), measure its blocks/call; consider a shorter bound for a non-essential panel on those pages, or a stored copy.

## 3. (FYI) get_player_top_sales statement timeout ×2 at 8:15:22 PM PT (lamelo-ball, luka-doncic, Top Shot player pages)
- Same second as the 8:15 PM /sealed timeout — looks like a burst (crawler?) rather than a persistent defect. Re-check next run; file only if it recurs outside a burst.

## Also seen, NOT new (do not re-file)
- Atlas Cloudflare 403 noise across atlas-pack-market (43/360 fails in 6 h, last ok 8:34 PM PT), wallet-backfill-allday / multicollection-complete (10/113 each, recovering), pinnacle-wmc-render-id — all info/medium, self-labelled upstream.
- running_but_not_succeeding: ballerz-evm-read (known; ballerz inactive), topshot-map-atlas-reconcile (measured in the 12-22 evening sweep, not changed).

## ↳ Item 2 re-measured — 2026-12-22 ~11:45 PM PT (Cowork cloud, autonomous pass): not on any collection page's path; no change

- **No collection page reads the sealed launch status.** Callers of `fetchSealedLaunchStatusCached` / `fetchSealedLaunchStatus` (grep over `app/`, `components/`, `lib/`, `proxy.ts`): the four `/sealed` pages, `/api/og/sealed`, `/api/admin/sealed-board`, the sitemap (`lib/sitemap-data.ts`) and the concierge's sealed tool. Nothing under `app/(collections)`, no layout, no shared component.
- **The route on the log line is not the request that waited.** Three `[sealed] launch coverage bound … read exceeded 10000ms` lines in 23 h, on `GET /nba-top-shot/overview`, `GET /panini-blockchain/edition/packcard-1613_…` and `GET /mfl/overview`. Each was written **62, 111 and 65 ms after that request started** (the epoch-ms inside Vercel's `request=` id against the line's own timestamp). A 10 s bound cannot fire 62 ms into the request that armed it.
- **What it is:** the cached launch status (`unstable_cache`, 30 min) is refreshed in the background after a `/sealed`, `/api/og/sealed` request served the stale copy. The 10 s timer fired when the function instance next ran, during an unrelated request, and Vercel attributed the line to that request. The paired `revalidating cache … sealed-launch-status-v1 … Error: launch` lines are the same refresh failing; a failed refresh is not cached, and the stale copy stays in use until the next one.
- **So the risk is the opposite of "every overview and edition page waits on it":** no visitor waited 10 s here. The table behind the read (`sealed_products`) is 5.9 MB and fully visible to index-only reads; the read is not slow.
- **Checked for the one way this could hurt:** a board that never refreshes. `/sealed` at 11:38 PM PT reads "latest 2026-12-22", the newest `sealed_price_snapshots` date for all six games. The page states its price date, so a stale copy would be visible, not silent.
- **Not done:** no shorter bound, no stored copy. Re-open if `/sealed` shows a price date older than the newest snapshot date for more than a day.
- **For the next reader of Vercel error groups:** a group's `routes=` on a `revalidating cache with key …` or a bounded-read line names the request during which the line was flushed. Compare the request id's timestamp with the line's before calling a page slow.

## ↳ Item 1 settled — 2026-12-23 ~3:10 PM PT (Cowork cloud, same thread, closing out): background refreshes, not a visitor-facing fault

The `/sealed` board-bound lines are the page's cached board being refreshed in the background (`revalidating cache … sealed-board-view-v1`); the visitor is served the previous board. Three such lines since 9 PM PT 12-22 (10:07 PM, 4:14 AM, 8:14 AM), none tied to a deploy. Detail in the 8:33 AM filing (`2026-12-23T1636Z`, last section) and in `docs/handoff-2026-12-23-cowork-night-audit-pass.md`, "Round six".
