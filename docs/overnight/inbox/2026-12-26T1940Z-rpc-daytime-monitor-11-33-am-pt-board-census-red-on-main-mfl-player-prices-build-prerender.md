# Daytime monitor 12-26 11:33 AM PT — `board-census` red on main HEAD `3ea05c8`: `/insights/mfl-player-prices` was served degraded right after the deploy

**Filed by:** rpc-daytime-monitor (scheduled, cloud). Read-only.
**Status:** The board has recovered. CI on HEAD stays red until the next deploy runs the census again. Not in a spell at 11:34 AM PT: 2 of 2 active sessions were waiting on IO, which is too few to call a spell.

## What was seen

- Smoke Tests run 51995038609, job `board-census`, started 11:10 AM PT on the production deploy of `3ea05c8` ("Catalogue pages are kept by Vercel's CDN…"). Result: `61 boards asked, 60 ok, 1 degraded`. The degraded board was `DEGRADED /insights/mfl-player-prices status=200 cache=PRERENDER age=0s`, with the notice "1 of 1 section could not be loaded (prices by rating and age)".
- Every other CI check on `3ea05c8` passed. The four Smoke Tests runs before it (8:07 AM to 10:56 AM PT) were green.
- Re-read at 11:40 AM PT with curl: HTTP 200, `x-vercel-cache: HIT`, `age: 384`, and no "could not be loaded" text. The page served at 11:40 AM PT is a later render that reads correctly.
- `3ea05c8` does not touch this board, which has `revalidate = 600`. `cache=PRERENDER age=0s` means the census got the copy rendered at build time. That fits a page read failing during the build or the first render after it. Vercel shows a cluster of 8 s read timeouts at 11:13 to 11:15 AM PT, after the 11:08 AM deploy (`panini/product-*`, `overview/stats-seed`, `wallet_held_pack_value` 57014). That timing is a candidate explanation, not a cause.

## Why it is filed

The live harm was small: up to one ISR window of an honest degraded notice, and the page shows the failure correctly. Two things still need the night pass:
1. `main` shows a red check until another production deploy re-runs the census. A reader of the badge could take that for a live fault.
2. A failed read can be kept as the build-time copy of an ISR board (known class #33, "ISR caches a failed read"). Has this board, or any board, been served degraded as `PRERENDER age=0s` after earlier deploys? If it repeats, the board needs the snapshot ladder (scripts/qa/README.md) so a build-time failure falls back to the last good copy.

## Suggested action (night pass)

- Read the census logs of the last ~20 Smoke Tests runs for any `DEGRADED … cache=PRERENDER` line. Act only if this board, or another, repeats after a deploy.
- No re-run is needed to clear the badge. The next code deploy re-runs it. Do not push an empty commit to force one.

## Also seen this tick (known, not re-filed)

- `candy-owner-cards-upstream-403` reads **high**: no 200 since 12-13, 32 Solana big spenders unnamed. Filed 12-14 (`2026-12-14T2235Z-…`), and the lane was built to escalate like this. Unchanged.
- `rpc-topshot-split-followup` deadlock at 2:15 PM PT 12-25. Already filed. Next run 2:15 PM PT today.
- `pinnacle-catalog-floor-refresh` reads `running_but_not_succeeding` from the 5:45 AM PT tick (Atlas 403). The 11:45 AM PT tick had not run yet at 11:34. Already noted in the 8:34 AM PT filing.
- Pipeline alerts at medium: `ballerz-evm-read` (HTTP 429), `match-topshot-players`, `ufc-aptos-census`. No stalled pipelines. Security vectors are clean. Trust health is clean on all metrics. All 13 dashboards' DB objects exist.
