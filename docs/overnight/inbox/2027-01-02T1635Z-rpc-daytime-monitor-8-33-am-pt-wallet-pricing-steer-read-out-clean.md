# Daytime monitor 01-02 8:33 AM PT: the wallet-pricing steer's read-out (clean), plus one slow reconcile call (symptom)

Filed by rpc-daytime-monitor, first tick of 2027-01-02, read-only. This is the report asked for by the focus.md block "STEER added 2027-01-01 1:00 PM PT: wallet reads now price their rows before they finish". Nothing failed, so nothing goes to the top and no revert is needed. **Suggested action for the night pass: delete that focus block, citing this filing.**

## The steer's five reads (window: 12:20 PM PT 01-01 to 8:34 AM PT 01-02)

1. **`pipeline_runs`, three wallet pipelines:**
   - `wallet-backfill`: 779 runs, 0 failed, longest 275 s (the finding bar is 290 s).
   - `wallet-backfill-allday`: 397 runs, 5 failed, all `empty_scan_custody_unread` (the known Cloudflare case), longest 223 s.
   - `wallet-backfill-golazos`: 391 runs, 1 failed, longest 31 s. The failure is not the known case: `empty_scan_but_cached_holdings cached_rows=11` at 4:53 AM PT. That reads as the honest guard refusing to empty a wallet on an empty scan, not a pricing fault. Listed so the night pass can confirm it.
2. **`extra ? 'unpriced'`:** 0 runs in any of the three pipelines.
3. **`extra ? 'finish_handed_off'`:** 7 runs, each followed by a `wallet-backfill` run of the same wallet within 3 to 4 minutes. None left unrecorded.
4. **`reconcile_wmc_fmv_for_wallet` in `pg_stat_statements`:** 98 calls, mean 2,012 ms (inside the expected 0.3 to 3 s), **max 24,777 ms**. The call count is below the expected ~165 a day, but the stats window start is not known from this read, so no rate can be claimed from it.
5. Nothing from 1 or 3 needs to go to the top.

## The one observation (symptom)

- **The 24.8 s max on `reconcile_wmc_fmv_for_wallet`** is 8× the top of the expected range. It is a single max with no timestamp. At 8:34 AM PT, all 4 active sessions were in IO wait, so the instance may have been under load. **This was seen under possible saturation. Re-measure it in a quiet window before acting.** Cheap read: the longest wallet run durations against their `started_at`, set beside the 20-minute populate job's schedule (the 55P03 lock case in the 01-01 ledger).

## Rest of the sweep (no new findings)

- `rpc_ops_snapshot()`: security vectors all `[]`, `stalled_pipelines` `[]`, trust 44 of 44 ok, 0 breaches, TS UUID sentinel 0, DB 75,647 MB (78,413 at 11:34 PM PT).
- `check_pgcron_recent_failures()`: empty. Cross-collection refresh: step1 succeeded at 2:02 AM PT, step2 at 2:35 AM PT, cohort rows 514.
- CI on HEAD `c9ac2bb`: every finished check `success` (ingest and one sentinel were still running). Production deploy for `c9ac2bb` READY.
- Both live dashboard sources read 25 objects, all present.
- Vercel runtime errors over 6 h: 7 groups, 1 to 2 events each. All are read timeouts with honest failure states.
- The `topshot-store-sales` failure rate is back up at 7:00 AM PT (20 of 60 that hour). It is already filed (2027-01-01 11:33 AM PT) and not filed again here.
- Guards not run locally (no node_modules).
