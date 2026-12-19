# Daytime monitor 12-19 11:33 AM PT: first hour after the `checkpoint_timeout` change (a sample, not a verdict); a Candy `wallet_moments_cache` lock-timeout pair

Not in a spell at read time (0 active, 0 IO wait, 0 lock wait at ~11:35 AM PT). Everything below is a SYMPTOM; re-measure before acting.

## 1. Post-ship watch: `checkpoint_timeout=15min` / `max_wal_size=8GB` (applied 10:40 AM PT, inbox `2026-12-19T1745Z`)

- `pipeline_runs` statement timeouts by PT hour today: 3 AM 8 · 4 AM 12 · 5 AM 10 · 6 AM 4 · 7 AM 1 · 8 AM 8 · 9 AM 5 · 10 AM 0 · 11 AM (to 11:33) 2. Same hours on 12-18: 8 AM 0 · 9 AM 3 · 10 AM 0 · 11 AM 3.
- After 10:40 AM PT: two statement timeouts (`sold-container-open-search` 11:03, `refresh_wmc_fmv_changed` 11:09) and two lock timeouts (item 2). Two statement timeouts an hour is within 12-18's normal daytime range.
- User-facing reader timeouts in Vercel (all before the change): 10:05 AM PT cluster (`/[collection]/team/[slug]` detail + `get_team_squeeze` degraded to empty, `get_set_activity` run-it-back-origins), 10:19–10:27 AM PT (`get_set_activity` palm-garden-inklings, `get_player_top_sales` Ohtani, `pack_lifecycle` 5 s, two franchise panels 10 s). 10:05 AM is outside the 7:40–9:10 AM window that inbox `1745Z` measured.
- **Suggested action:** the first real read is tonight's 9:45–10:50 PM PT and tomorrow's 3–5:30 AM PT windows (the filed fsync windows). Compare their timeout counts with the rows above, split at 10:40 AM PT 12-19. 53 minutes after the change is not enough to judge it either way. Risk: none (read-only).

## 2. Candy: `wallet_moments_cache` lock timeouts, census vs per-wallet refresh

- `candy-collections-census` 10:57 AM PT: "2023 Base 1 ICONs: page 10: wallet_moments_cache: canceling statement due to lock timeout" (plus "2025 MLB Gems | March/April: page 1"). `candy-wallet-refresh` 11:02 AM PT: "wallet_moments_cache (keep unhydrated): canceling statement due to lock timeout". Vercel also shows `[wallet-backfill] upsert err … lock timeout` (3 chunks, 8:43 AM PT) with a 300 s timeout on `/api/wallet-backfill`.
- 24 h `pipeline_fails_24h`: `candy-wallet-refresh` 14. Context: the nine 12-18 migration-batch wallets are still growing (now recorded as collector reviews, `f6da99f`), so the census and per-wallet refresh may be writing the same wallets' rows.
- **Suggested action:** quiet-window read of which two writers held the row locks (Postgres log for the lock-timeout pair at 10:57 / 11:02 AM PT) before changing either. Not a data-loss claim: a lock-timeout page is retried on the next walk only if the walk records it as incomplete; check `extra.complete` on the 10:57 AM census row. Risk: low.

## 3. Sweep (nothing else new)

- Security `[]`; stalled `[]`; trust 44/45 ok, breach `public_board_slow_count` 1 (already in `1636Z` item 3). `candy_house_wallet_candidates` now 0 (was 9 at 8:33 AM).
- `ufc-aptos-census` 8/8 failing (Geomi credit cap, ledger 12-16); `topshot-parallel-on-base-watch` "running but not succeeding" HIGH: last run 6:27 AM PT, explained in `1636Z` (delayed enqueue); next read is the 12:27 PM PT tick.
- pg_cron failures: jobs `rpc-chain-arrivals-seed` 3:13, `rpc-pack-ev-history-thin` 5:01, `rpc-topshot-moment-id-editions` 5:08 AM PT, all in the 3–5:30 AM window already filed.
- CI: tip `d9ae9ab` docs-only (docs jobs green); last code commit `113a0dd` 27 pass / 3 skipped; prod deploy for `113a0dd` READY. Dashboards: roster unchanged (13 live + 3 retired sources); today's migrations touch no dashboard object. Guards not run locally (no node_modules).
