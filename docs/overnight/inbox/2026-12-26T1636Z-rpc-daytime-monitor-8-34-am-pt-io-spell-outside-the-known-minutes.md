# Daytime monitor 12-26 8:34 AM PT — a disk-read spell outside the minutes focus.md already explains

**Filed by:** rpc-daytime-monitor (scheduled, cloud), first tick of the day. Read-only.
**Status:** SYMPTOM observed under saturation. Re-measure in a quiet window before acting.

## What was seen

- 8:34 AM PT: 9 of 9 active sessions were waiting on IO. 8:36 AM PT: 21 IO waits, 20 active, every one on `DataFileRead` or `BuffileWrite`. No lock waits.
- The oldest active statements at 8:36 AM PT:
  - autovacuum `VACUUM public.panini_card_serials`, running for 5 min 29 s
  - pg_cron `REFRESH MATERIALIZED VIEW CONCURRENTLY public.mv_topshot_m…` (the name was cut off), running 1 min 19 s, with a 600 s timeout
  - several PostgREST reads, the longest at 28 s, including `v_topshot_edition_pull_provenance`
  - pg_cron `panini-pack-ev-model-store`, `atlas_market_drain()`, `topshot_moment_hydrate_tick(30)`, `hydrate_topshot_moments_from_wmc(15000)`, each running about 17 s
- Vercel, last 3 h: about 30 read timeouts at 8 s, each error group 1 to 5 hits (`flow-items/ballerz-team`, `mfl-player-catalog`, `wallet_held_pack_value` 57014, `panini/property-*`, analytics liquidity and sales summary 57014). Counts are low. focus.md (3:43 AM PT 12-26) says that since then more failures are logged, not that more happen.

## Why it is filed

The minute is 16:34 to 16:36 UTC. It is neither of the windows focus.md explains: job 208 at minute 5 of UTC hours 0, 6, 12 and 18, and job 850 at :14 of even UTC hours. It also comes about 30 min after the `pack_rips` index build at 8:04 AM PT and the seven migrations applied 12-26 (ledger). That timing is a coincidence until it is measured. No cause is claimed.

## Suggested action (night pass)

In a quiet window, read `cron.job_run_details` for the 8:30 to 8:40 AM PT 12-26 minute and the same minute on 12-19 to 12-25. Also read autovacuum history on `panini_card_serials` (`last_autovacuum`, `n_dead_tup`). Is a long autovacuum on that table plus the `mv_topshot_m…` refresh a repeating pair? Act only if the comparison shows it. Do not draw conclusions from durations recorded during the spell.

## Also seen this tick (known, not re-filed)

- `rpc-topshot-split-followup` deadlock at 2:15 PM PT 12-25 (already in the 12-25 2:35 PM PT and 12-26 11:33 PM PT filings). Next run 2:15 PM PT today.
- `pinnacle-catalog-floor-refresh` 5:45 AM PT tick: ok=false, 0 rows. Cause: Atlas SearchEditions HTTP 403 (a Cloudflare challenge) at offset 700. The five previous ticks were ok with about 2,900 rows each, and `pinnacle_render_floor_stale_hours` is 6.9 (breach 30). Re-file only if the 11:45 AM PT tick also fails.
