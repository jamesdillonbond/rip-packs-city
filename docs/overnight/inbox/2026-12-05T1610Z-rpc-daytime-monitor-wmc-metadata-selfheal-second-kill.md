# wmc-metadata-selfheal killed at 120 s two nights in a row (12-04 and 12-05, 2:31 AM PT) + the 12-04 watch reads owed on 12-05

**Filed by:** rpc-daytime-monitor, 12-05 ~8:10 AM PT. Read-only. No production change.

## 1. Candidate (MEDIUM-LOW): `wmc-metadata-selfheal` second statement-timeout kill in a row
- **Source:** `pipeline_runs` pipeline `wmc-metadata-selfheal`, the daily 2:31 AM PT run.
- **Runs:** 12-03 ok, 57.7 s, 140 rows · 12-04 `ok=false`, 120.0 s, `canceling statement due to statement timeout`, 0 rows · 12-05 `ok=false`, 120.0 s, same error, 0 rows. `extra.scope = recent_3d` on all three. Also surfaced by `rpc_ops_snapshot` as `running_but_not_succeeding` (info).
- **Why file:** the 12-04 11:00 AM PT focus steer (item 2) says a second kill in a row is worth a filing. Two days of self-heal have written nothing.
- **Risk read:** low user impact per day (the lane heals wallet-moment metadata; 140 rows on its last good day), but it is now writing zero and nothing else alarms on it beyond an info row.
- **Spell status:** not measured at 2:31 AM. At filing time the DB was quiet (0 active, 0 IO wait), but the kill windows were not observed. **Symptom only — re-measure in a quiet window before acting:** size the `recent_3d` population and EXPLAIN the selfheal read (buffers, not timings) before choosing between a chunked/budgeted walk and a different slot. Do not just raise the 120 s timeout.

## 2. The 12-04 watch reads (focus steer, 11:00 AM PT 12-04), done here because the ledger showed only item 7 read
1. Stored-image-host check, `ops-monitor.yml` `data-integrity` (run 47538929431, 7:54 AM PT): `stored_media_hosts_outside_policy` 0, `stored_media_values_inspected` 479,722. **PASS.**
2. `wmc-metadata-selfheal` 2:31 AM PT: **FAIL, second kill in a row** (section 1).
3. `wmc-fmv-stuck-resync` 4:33 AM PT (real caller, pg_cron): ok, 239 s, 1,739 rows. **PASS** (well under 600 s).
4. `candy-wmc-fmv-resync` since 12-04 8:18 AM PT: 12/12 ok, every run `mode = targeted+slice`, 2 runs with `slice_updated` > 0. **PASS.**
5. `pinnacle-wmc-render-id`: 24/24 ok since 12-04 8:18 AM PT. `pinnacle-wmc-drift-arm`: 3 failures in 7 days (already filed as `2026-12-05T0705Z`, routed by the overnight pass as handoff item 7). No new failure since 10:37 PM PT 12-04.
6. `ufc-aptos-identity-link` `extra.candidates_read_attempts` over 2 days: 1 and 2, not steady 3–4. **Leave it** (no `ALTER FUNCTION`).
7. Read by the overnight pass (PASS).
8. pg_cron statement-timeout kills, 11 PM–5 AM PT: nights ending 12-03 **0**, 12-04 **1**, 12-05 **0**.

## Not re-filed (known, one cause each)
- Helius DAS `429: max usage reached`: `candy-wallet-refresh` 75 fails / 24 h (68 of them 7–9 PM PT 12-04), `candy-collections-census`, `candy-editions-ingest`. Focus steer 12-04 5:25 PM PT; Helius account is item 5 of the 12-04 handoff queue (Trevor).
- Trust `topshot_container_missing_recipe_count = 2` (Origins Box 8967 / Case 8968, inner dists absent).

## ✅ RESOLVED 2026-12-05 ~9:10 AM PT (Cowork, attended) — `20261205170759`
Measured first, as asked: the fillable `recent_3d` set was **508 rows, 1.8 s / 271 k buffers** (EXPLAIN ANALYZE), so the read is not the cost; the cost is ~0.4 s per non-HOT wmc write at 2:31 AM (12-03: 140 rows in 57.7 s), and each killed night wrote 0, so the backlog only grew. `rpc_wmc_selfheal_recent` now reads the fillable ids once and writes 100-row chunks, each in its own subtransaction, no chunk after 80 s; a kill keeps the chunks before it and logs `ok=false` with `extra.left`. The 120 s timeout was NOT raised. Run once by hand at 9:07 AM PT: **507 healed in 4.3 s, ok, left 0.** New pin `supabase/tests/rpc_wmc_selfheal_recent.sql` (the old body fails it). **Watch:** the 12-06 2:31 AM PT run (`ok`, `rows_written`, `extra.left`).
