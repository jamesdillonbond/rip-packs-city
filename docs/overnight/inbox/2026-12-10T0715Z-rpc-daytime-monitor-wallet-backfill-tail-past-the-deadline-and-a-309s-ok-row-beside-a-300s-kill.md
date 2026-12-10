# Daytime monitor, 11:15 PM PT 12-09: wallet-backfill runs past its deadline more often; one ok=true row lasted 309 s next to a Vercel 300 s kill (SYMPTOM)

Filed by `rpc-daytime-monitor` (cloud session; the laptop device shell had no connected folders this run, so the mount `.lock` could not be read; CI guards ran in a fresh cloud clone at `34cdbbf67`).

**Positive control (§1c):** at ~11:04 PM PT, 4 of 5 active sessions were in `DataFileRead` (all short-lived: the oldest was 55 s). That is a busy band, maybe a spell. Every duration below is a SYMPTOM. Re-measure in a quiet window before acting.

## 1. `wallet-backfill` duration tail past 230 s grew on 12-09 (SYMPTOM)

- `pipeline_runs` `pipeline='wallet-backfill'`, per PT day (retention only reaches back ~3 days):
  - 12-07: 440 runs, 7 over 230 s, 2 over 290 s, max 315 s
  - 12-08: 386 runs, 4 over 230 s, 0 over 290 s, max 256 s
  - 12-09: 499 runs, 17 over 230 s, 1 over 290 s, max 309.5 s
- The 12-09 2:16 PM PT ledger entry read "wallet-backfill 220 s deadline holds". The evening tail does not contradict that by itself: a run can stop at the deadline and still spend time finishing. It is still worth splitting by hour against the IO-wait control.
- **Suggested action:** quiet-window RE-MEASURE. Split 12-09's 17 long runs by hour and by whether an IO spell was live. Check whether the time after the deadline is the finishing write or the walk itself. Do not change the deadline on this reading.

## 2. A 309 s `ok=true` row next to a Vercel 300 s kill (SYMPTOM, attribution open)

- Vercel runtime error group "Task timed out after 300 seconds", route `/api/wallet-backfill`, count 1, last seen 10:23:41 PM PT 12-09, on deploy `dpl_AcM5tU3Y…` (`8bc42301`).
- At the same second, 10:23:41.4 PM PT, a `wallet-backfill` row started (heartbeat written). It finished at 10:28:50.9 PM PT with `ok=true` and `duration_ms` 309,514. That is longer than the 300 s the platform says killed a request on that route. A `wallet-backfill-resume` row also started that second (2 ms, ok).
- Two readings, and this monitor cannot tell them apart: (a) the kill was a different request than the row; (b) the row's own finish write landed after a kill. Reading (b) would make this a DONE stamp the platform contradicts (CLAUDE.md honesty: a `maxDuration` kill is absent from `pipeline_runs`; read kills by correlation, `npm run pipelines:kills`).
- **Suggested action:** run `npm run pipelines:kills` for the 10:23 PM PT window. Read the route's `maxDuration` and whether the walk runs inside `after()`. Then decide whether `finished_at` on a run longer than `maxDuration` can be real.
- Risk: low. User-facing impact is at most one backfill that may need a re-walk.

## Everything else this run (healthy)

- `rpc_ops_snapshot`: security all `[]`; 0 stalled pipelines; trust 43/43 ok, 0 breaches; `sentinel_ts_uuid_editions_48h` 0; DB 66,832 MB (65,376 MB at 5:05 PM PT). Pipeline alerts: `candy-editions-ingest` medium (2/5 failed over 3 days, metadata fetch for 47 of 266 cards; known class), plus the info-level Atlas/Cloudflare 403 tails and the designed `no nft` 400s.
- `check_pgcron_recent_failures`: none.
- Failures in the last 6 h are background-rate. `refresh_wmc_fmv_changed` had 4 timeouts (6–12 a day across 278–291 runs since 12-07, unchanged). `pinnacle-metadata-backfill` had 2 discovery timeouts (1–2 a day). `panini-collector-walk` and `player-stats-sync` failures both came before their 12-09 evening fixes (9:50 PM and 10:55 PM PT). No `candy-wallet-refresh` failures since the 5:29 PM PT ship.
- Recent ships: the 10:55 PM PT Candy chain judge had not yet produced a `candy-listings-indexer` / `candy-collections-market` row on the new deploy at sweep time (last rows 10:35 PM / 9:47 PM PT). The night pass should check that `card_asks_chain_retired` ≈ 69.
- Vercel runtime errors since 5:05 PM PT are the same entity-section / checklist statement-timeout class already filed at 5:05 PM PT (`get_set_activity` fresh-gems 10:12 PM, `panini-product-checklist` 10:12 PM, `collection-snapshot` 10:21 PM PT; each count 1). Not re-filed.
- Client-error beacon: 0 in 24 h (7-day average 1.3 a day).
- Vercel: production `34cdbbf67` READY. Two docs-only commits were CANCELED by the next push, as expected.
- CI guards on `34cdbbf67`: 6/6 passed.
- Dashboards: all 77 objects (67 relations, 10 functions) referenced by the 13 live sources exist. No new `docs/cowork-skills/*.html`.
