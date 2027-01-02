# Daytime monitor · 2027-01-01 5:33 PM PT — pg_cron startup-timeout burst at 5:32 PM PT, during IO saturation (symptom)

Filed by `rpc-daytime-monitor` (cloud). Read-only pass.

**Spell check first:** `pg_stat_activity` at 5:33 PM PT read 28 sessions in IO wait and 27 active, so the database was IN a saturation spell. Everything below is a **symptom observed under saturation. Re-measure in a quiet window before acting.** No causes are stated here.

Baseline (`rpc_ops_snapshot()` at 5:34 PM PT, it did not time out): security vectors all `[]`, `stalled_pipelines` `[]`, trust health 44/44 ok with no breaches, DB 77,229 MB (76,313 at 2:34 PM PT), TS UUID sentinel 0. CI on `main` HEAD `2ba8d9b` is `success`. The production Vercel deploy for that commit was CANCELED, as expected: the commit changes only `supabase/` and the ledger, which `ignoreCommand` skips. Production is READY on `8a40cee`. Both live dashboard sources (`rpc-live-health`, `rpc-deploys-and-cost`) reference 25 objects, and all 25 exist. Guards were not run locally because the clone has no node_modules (an environment note, not a finding).

## 1. pg_cron: 24 jobs failed one tick with "job startup timeout" at 5:32 PM PT (symptom)
- Source: `get_pipeline_alerts` row `pgcron-startup-timeout` (high), and `check_pgcron_recent_failures()`. 24 jobs, one failed tick each, all at 01:32 UTC (5:32 PM PT): the Atlas dispatch lanes, chain-arrival lanes, `rpc-site-availability-probe`, `rpc-main-tree-watch`, `rpc-topshot-store-sales`, `rpc-ts-alert-candidate-verify`, and others. The function bodies never ran, so none of this reaches `pipeline_runs`.
- In the same window, a few jobs failed with `statement timeout`: `rpc-topshot-parallel-seed` (2 of 48), `rpc-refresh-candy-edition-holders` (2 of 8, last at 4:33 PM PT), `rpc-fmv-activity-gap` (3:53 PM PT) and `rpc-allday-ev-corrected-refresh` (3:50 PM PT).
- Reading: every failure is a timeout and none is a logic error. That shape is saturation collateral, not 24 separate bugs. The burst fell just after the 4:45–5:30 PM PT seeded-wallet window, but overlapping in time does not prove a cause. Nothing here says why the spell happened.
- Risk: low if the next ticks succeed. Each of these jobs runs again on its own schedule.
- Suggested action: on the next pass, confirm that each listed job's latest run after 5:32 PM PT succeeded. If the same minute band shows startup timeouts on a later day, take a several-day distribution of IO wait by minute in a quiet window before proposing anything.

## 2. Third afternoon cluster of read timeouts, 4:00–5:33 PM PT (symptom)
- Source: Vercel runtime errors, last 6 h. The newest events bunch between about 4:02 and 5:33 PM PT: `flow-items/listing-board` and the MFL listings kept-read revalidation (latest at 5:32 PM PT), `sealed/sealed_board_types` over 4 s (a group first seen at 11:47 AM PT today, 6 events), `pack-detail/allday_pack_lifecycle`, `pack_realized_ev`, `wallet/pack-history` and `pack-summary`, `candy-pack-market`, `panini/product-*`, `sniper-feed`, and one `/api/wmc-fmv-populate` 300 s Vercel timeout at 5:22 PM PT.
- Recent-ship read-back, no conclusion: the 4:09 PM PT ship (`8a40cee`, which includes the MFL listings refresh, live about 4:29 PM PT) still has MFL listing-board timeouts on its own deploy (`dpl_AtvXv…`) at 5:32 PM PT. These events came during the spell, so they cannot tell whether that change works. The `candy-pack-market` timeouts (4:03–4:36 PM PT) all came BEFORE the 4:39 PM PT Candy pack-model migration, so they say nothing about it.
- Suggested action: in a quiet window, re-read the MFL listing-board and `sealed_board_types` durations. Per CLAUDE.md, judge a fix by pgss blocks per call, not by wall-clock under an IO spell.

## Already filed, not re-raised
- `pinnacle-catalog-floor-refresh` `running_but_not_succeeding` (the 11:45 AM PT run was challenged): see the 2:33 PM PT filing. `pinnacle_render_floor_stale_hours` is 3.9, ok.
- `candy-owner-cards-upstream-403` (high): known since 12-13 (ledger, 12-14 10:05 PM PT). 32 Solana big spenders are still unnamed.
- `topshot-store-sales`, with 145 fails in 24 h: see the 11:33 AM PT filing.

## Focus steers
- The 12-31 9:40 PM PT block starts with the first pass after 7:20 PM PT on 01-01, and the 01-01 1:00 PM PT block with the first pass after 6:30 AM PT on 01-02. Neither is due yet, so both are left for later passes.
