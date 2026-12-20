# Daytime monitor 12-20 2:33 PM PT — an early-afternoon statement-timeout spell, 1:07–2:29 PM PT (cron and user reads), and `main` still shows red from a ledger test fixed one commit later

Health otherwise green: security invariants all `[]`, trust 44/44 ok, 0 stalled pipelines, sentinel 0, 13/13 dashboards' 77 referenced objects present, production READY on `2f7817b`.

## 1. Statement-timeout spell, ~1:07–2:29 PM PT 12-20 (SYMPTOM, observed after the fact)
- **pg_cron, all hit the 120 s cap and all ran clean earlier today:**
  - job 913 `rpc-wallet-pack-value-cache`: 1:16 PM and 2:16 PM PT failed. 1:16 AM–12:16 PM PT ran 91–98 s, all ok.
  - job 886 `rpc-saved-wallet-acquisition-fill`: 1:41 PM PT failed. 12:41 AM–12:41 PM PT ran 45–83 s, all ok.
  - job 850 `rpc-pack-rip-backfill-eligible-refresh`: 2:14 PM PT failed. Earlier today 36–91 s; the 12:14 PM PT run took 91 s.
  - job 846 `rpc-refresh-candy-special-serials-board`: 1:12 PM PT failed at 302 s. 2:12 PM PT ok in 58 s.
- **Durations on other jobs in the window were higher than their usual levels:** `rpc-refresh-wmc-fmv-changed` 246–454 s; `rpc-ts-listings-atlas-sync` 98–133 s (usually 35–60 s); `rpc-atlas-market-drain` 83–99 s at 1:15 and 2:01 PM PT; `rpc-ts-sold-floor-clear` 115 s at 2:00 PM PT.
- **User-facing reads (Vercel runtime errors), same window:**
  - `/api/wallet/pack-history` read past 20 s, 7 times (last 2:03 PM PT).
  - `/api/wallet/pack-summary` 57014 timeouts, 4 times.
  - Pack-detail `pack_lifecycle` / `ev_contributors` / `realized_ev` past 5 s.
  - `get_top_movers`, `get_wallet_collection_snapshot`, `get_wallet_transaction_history`, `get_wallet_summary`.
  - Set, player and team entity sections fell back to empty, 1:07–2:29 PM PT.
  - Mostly one user each; several were on one wallet around 2:02–2:04 PM PT.
- **By 2:34 PM PT the database was quiet:** 0 active sessions, 0 in IO wait. The cause was not measured during the spell.
- **Context, not a cause:**
  - The window starts ~15 min after migration `20261220205204` (pulls, applied ~12:52 PM PT).
  - It also falls on the job 889 move to 1:01 PM PT, but that run took 19 s, ok.
  - The 12-19 afternoon had the same shape at 2:41, 4:14, 4:41 and 5:41 PM PT. Inbox `2026-12-19T0305Z` attributes the ~4 PM PT window to storage fsync stalls.
  - Today's spell started earlier, ~1:07 PM PT.
- **Risk read:** medium. User-facing wallet and pack reads timed out for about 80 minutes. Every cron lane recovered on its next tick, except 913 and 850, which have not ticked again since.
- **Suggested action:** quiet-window re-measure, not a fix. Read the next 913 (3:16 PM PT) and 850 (4:14 PM PT) runs. If 913 keeps failing at 120 s outside a spell, its 91–98 s baseline is inside 30 s of the cap: size it then. Check whether the 12-19 and 12-20 afternoon windows line up with the same storage signal before attributing anything. Symptom observed after a saturation window: re-measure in a quiet window before acting.

## 2. `main` HEAD shows a red CI check that was already fixed
- `40c0b36` (docs-only) fails "Inherited main status (docs-only pushes)". It inherits CI #12684 on `c72b761`.
- In that run, vitest shard 2/4 (`__tests__/find-future-dated-ledger-headings.test.ts`, "has no future-dated heading right now") and the Ledger no-clobber guard both failed. The cause was a ledger heading stamped 1:35 PM PT and pushed at ~1:08 PM PT.
- `2f7817b` corrected the time. `node scripts/find-future-dated-ledger-headings.mjs` prints **0** at HEAD.
- **Risk read:** low. There is no code defect, but the badge stays red until the next non-docs push re-runs full CI. Anyone reading the badge before then sees a red that is already fixed.
- **Suggested action:** none needed beyond the next code push. If the night pass pushes docs only, note that the red is this one.

## Context (already known, not re-filed)
- `ufc-aptos-census` 9/9 failing: Geomi credit cap (ledger 12-16).
- `pinnacle-catalog-floor-refresh` 4/11 failing with "running but not succeeding": Atlas Cloudflare 403s, capped at medium by design.
- `rpc-chain-arrivals-seed` failure at 3:13 AM PT predates its 8:50 AM PT fix, so it is stale.
- Job 889 at 1:01 PM PT: ok in 19 s, the first run after the window change.
