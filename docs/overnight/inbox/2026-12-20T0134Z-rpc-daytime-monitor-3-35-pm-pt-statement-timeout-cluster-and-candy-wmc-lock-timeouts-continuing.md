# Daytime monitor 12-19 5:33 PM PT: a 3:35–3:45 PM PT statement-timeout cluster (12 lanes) and Candy `wallet_moments_cache` lock timeouts still recurring

Not in a spell at read time (1 active session, 1 in IO wait at ~5:34 PM PT). Everything below is a SYMPTOM. Re-measure in a quiet window before acting.

## 1. A 10-minute statement-timeout cluster, 3:35–3:45 PM PT

- `pipeline_runs` `ok=false` with a statement timeout, 3:35–3:45 PM PT: `check-alerts` 3:35, `refresh_wmc_fmv_changed` 3:35 + 3:44, `price-recent-topshot-rips` 3:36, `topshot-misattrib-atlas-resolver` 3:37 + 3:42, `member-wallet-usernames-atlas` 3:38, `ts-sold-floor-clear` 3:40, `pinnacle-nft-resolver` 3:41, `pack-rips-chain-rekey` 3:43. `pinnacle-wmc-render-id` hit a lock timeout at 3:37. More followed at 3:55 (`pinnacle-wmc-drift-arm`), 4:21 (`ownership-onchain-walk`) and 4:41 PM PT (`topshot-parallel-sales-followup`).
- pg_cron, same evening: `rpc-allday-ev-corrected-refresh` 3:50, `rpc-fmv-activity-gap` 3:53, `rpc-pack-pulls-id-neighbours` 4:04, `rpc-pack-rip-backfill-eligible-refresh` 4:14, `rpc-market-cap-refresh` and `rpc-saved-wallet-acquisition-fill` 4:41 PM PT. All are `canceling statement due to statement timeout`, with no logic errors.
- User-facing in Vercel (last 3 h): `get_set_activity` ISR revalidations (palm-garden-inklings, wnba-rookie-revelation, genesis), rookies stats 8 s, sniper feed 8 s, franchise panels 10 s, edition pack provenance, `/api/panini-collection` 25 s. All are timeouts and all are reads.
- Possibly relevant writes in that window (from the ledger, not verified as the cause): the `fmv_clamp_disconnected_ask` migration at 3:21 PM PT, the Fast Break ingest migration at ~4:10 PM PT, and the 513 MB `CREATE INDEX CONCURRENTLY` on `wallet_moments_cache` before 4:45 PM PT. The two later ones may also account for the PGRST002 "schema cache" errors at 4:09 and 4:31 PM PT, since `apply_migration` causes known 10–20 s bursts. The 3:35 PM cluster comes BEFORE both.
- **Suggested action:** in a quiet window, read `pg_stat_activity` history / the Postgres log for 3:30–3:50 PM PT and find what held IO or locks. Compare with the same window on 12-18. Do not attribute the cluster to the index build or to a migration: the cluster starts before either. Risk: none (read-only).

## 2. Candy `wallet_moments_cache` lock timeouts are still happening (follow-up to `2026-12-19T1935Z` item 2)

- `candy-wallet-refresh` lock timeouts since the 11:33 AM filing: 2:58 PM PT ×3 runs, 4:20 PM, 4:32 PM PT. There were also "incomplete: time budget reached" runs at 2:49 and 4:14 PM PT. It has 22 failures in 24 h (14 at 11:33 AM).
- **Suggested action:** unchanged from `1935Z`: identify the two writers holding the row locks before changing either. The rising count is new information. Risk: low.

## 3. Sweep (nothing else new)

- Security `[]`; stalled `[]`; trust 45/45 ok (`public_board_slow_count` back to 0); sentinel TS UUID 48h 0; DB 74,770 MB.
- `ufc-aptos-census` 7/7 failing (Geomi credit cap, ledger 12-16, already known). `pinnacle-catalog-floor-refresh` 3/8 failing, Atlas Cloudflare 403s (base rate, capped at medium). `panini-rookie-board` "running but not succeeding" 1 run (info).
- CI: tip `e0e9fd6` (docs-only) green; `aae700c` and `b8b6ad7` green. Their production deploys were CANCELED by `ignoreCommand` (both commits are migration-only, which is expected). The last code deploy `ac96047` is READY. Guards were not run locally (no node_modules).
- Dashboards: roster unchanged (13 live + 3 retired sources). All 23 objects the live sources reference exist.
