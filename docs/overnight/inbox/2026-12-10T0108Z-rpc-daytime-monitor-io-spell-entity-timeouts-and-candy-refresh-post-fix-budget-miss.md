# Daytime monitor, 5:05 PM PT 12-09: IO spell at sweep time; two SYMPTOMS filed (re-measure in a quiet window)

Filed by `rpc-daytime-monitor` (cloud session; laptop device shell had no connected folders this run, so the `.lock` could not be read and CI guards ran in a fresh cloud clone at `57dd2516b`).

**Positive control (§1c):** at ~5:04 PM PT, 2 of 3 active sessions were in IO wait; at ~5:07 PM PT, 10 active, all `DataFileRead` (11 IO waits). That is a building spell. Probing stopped there. Nothing below names a cause.

## 1. `candy-wallet-refresh`: first large-wallet run after the 57dd251 fix still ran out of budget (SYMPTOM)

- Fix `57dd2516b` ("overlap writes and prefetch the next page") went READY at 4:39 PM PT (`dpl_DQEZ3F4N…`, aliased to www).
- The next multi-page run, 4:59 PM PT, read `ok=false`, `time budget reached before the last page`, `duration_ms` 59,160, `pages` 3, `found`/`written` 2,440, `complete:false`, `das_refusals` 0, `editions_error` null. That wallet has 2,440 cards, fewer than the 3–7K wallets the fix was sized for.
- It is one sample, and it ran 5 minutes before a spell was observed. It cannot decide whether the fix works.
- **Suggested action:** do not touch the code on this reading. Use the ledger's watch (per-page `duration_ms` and `ok` rate for `pages ≥ 4` over 24 h), and split those runs on whether the sampled IO-wait control was quiet. If quiet-window multi-page runs still miss the budget, treat that as the falsifier.
- Risk: low. A missed budget writes the pages it read and does not retire cards (`complete:false`).

## 2. User-facing entity-section statement timeouts at 5:02 PM PT (SYMPTOM)

Vercel runtime errors in the last 3 h, all on the current deploy unless noted:
- `get_set_activity` timed out on All Day `launch-codes` and `move-the-chains` (ISR revalidate, 5:02 PM PT). The panel degraded to empty.
- `get_team_squeeze` timed out on All Day `new-york-giants` (5:02 PM PT).
- `get_candy_edition_top_owners` timed out at 4:59 PM PT.
- The franchise panel for `nba_top_shot:new-orleans-pelicans` exceeded its 10 s bound at 4:20 PM PT (previous deploy).
- Each is count=1, and the panels fail honestly. They cluster in the minutes the spell was building.
- **Suggested action:** quiet-window RE-MEASURE only. Do not attribute these to the 12-09 ships. Also check whether 5:02 PM PT lines up with a heavy pg_cron minute (read `cron.job.command`; never infer the callee from the job name).

## Everything else this run (healthy)

- `rpc_ops_snapshot`: security all `[]`; 0 stalled pipelines; trust 43/43 ok, 0 breaches; `sentinel_ts_uuid_editions_48h` 0; DB 65,376 MB; pipeline alerts are info-level Atlas/Cloudflare 403 tails and the designed `no nft` 400s.
- `check_pgcron_recent_failures`: none.
- Failures in the last 6 h, all known: `panini-collector-walk` World Cup shortfall (rotating short walks), `atlas-pack-market` 1 page, `ownership-onchain-walk` and `refresh_wmc_fmv_changed` single timeouts.
- Client-error beacon: 0 in 24 h (7-day average 1.3 a day).
- Vercel: production `57dd2516b` READY. The four docs-only commits before it were CANCELED by the next push, as expected.
- CI guards on `57dd2516b`: 6/6 passed.
- Dashboards: all 74 objects (67 relations, 7 functions) referenced by the 13 live sources exist. No new `docs/cowork-skills/*.html`.

## 🟢 2026-12-16 ~5:30 PM PT — re-measured (Claude Code cloud, attended)

- **Item 1, watch carried; the sample is still too thin to decide.** `candy-wallet-refresh` ran only **2 multi-page runs in 72 h**. The 2-page run (10:22 PM PT 12-13, 1,121 cards) was ok in 6.0 s. The 4-page run at **2:27 PM PT 12-14** (3,269 cards) missed its budget at 38.5 s, `written` 2,685, `complete:false`. That run's `write_errors` carry **3 × `wallet_moments_cache: canceling statement due to lock timeout`**, so time went to writes waiting on wmc locks, not page reads (`das_refusals` 0, `das_calls` 5). Next discriminator: on the next ≥ 4-page miss, check whether `write_errors` is empty. Empty means page reads (falsifier). Lock timeouts again mean the lever is wmc lock contention, not this code.
- **Item 2, closed.** 0 `degrading to empty` lines in production Vercel logs over the last 23 h (retention limit); `get_set_activity` was closed as #266 on 12-15.
