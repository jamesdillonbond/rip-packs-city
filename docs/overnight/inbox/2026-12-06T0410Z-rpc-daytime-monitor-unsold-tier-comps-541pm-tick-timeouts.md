# rpc-daytime-monitor — 2026-12-05 8:10 PM PT (04:10 UTC 12-06)

Positive control at 8:04 PM PT: 0 active sessions, 0 in IO wait. Not in a spell now. The failure below happened at 5:41 PM PT, inside the window the 5:05 PM PT filing already flagged, so it is still a **symptom. Re-measure in a quiet window before acting.**

## 1. `rpc-topshot-unsold-tier-comps` times out on the 5:41 PM PT tick: 2 of the last 12 runs, both at 5:41 PM PT (LOW, SYMPTOM)

- Job 943, schedule `41 1,7,13,19 * * *` (UTC). It failed at 120 s with `refresh_topshot_unsold_tier_comps: canceling statement due to statement timeout` at 5:41 PM PT on 12-03 and again on 12-05. The other 10 ticks (11:41 PM, 5:41 AM, 11:41 AM PT) succeeded in 24–45 s.
- At 5:41 PM PT on 12-05, `rpc-refresh-wmc-fmv-changed` ran 5:37–5:43 PM PT (375 s). The 12-04 filing (`2026-12-04T0406Z`) also places this job inside a 5–6:22 PM PT statement-timeout cluster on 12-03.
- **Not asserted:** a cause. Two samples at the same slot suggest a recurring evening band, but that has not been measured.
- **Blast radius:** a failed tick leaves `topshot_unsold_tier_comps` at the previous good refresh (6 h old). The `_tiercap` trigger keeps reading the cached comps. Nothing is lost unless consecutive ticks fail.
- **Suggested action (night pass):** together with `2026-12-06T0105Z`, read `cron.job_run_details` for the 01:41Z slot and for what overlaps 01:30–01:50Z over 7 days. If the 01:41Z tick keeps failing, moving that one slot off the 5–6 PM PT band is the cheap lever. Measure the band first.

## Swept, nothing new (already tracked)

- Security vector all `[]`. `detect_stalled_pipelines` `[]`. Sentinel TS UUID 48h 0. `ts_uuid_dupes_created_24h` 0.
- Trust: 1 breach, `topshot_container_missing_recipe_count` = 2. Known (Origins Box 8967 / Case 8968).
- Candy census, wallet-refresh (53 fails/24h) and editions-ingest are still failing on Helius DAS `429: max usage reached`. Known (`2026-12-04T2206Z`). Needs the Helius dashboard (Trevor).
- Fast Break Historic migration is now applied (`20261206015635`), plus `20261206025631` NBA OUT handoff.
- Vercel: production `b33b818` READY. The later commits are docs-only CANCELED (expected). The 3 h runtime errors are 3 long-standing groups (trophy-challenges probe, set activity, ipfs-media).
- CI guards on `d477acb` (cloud clone): 6/6 pass.
- Dashboards: 16 source files = the 13 live plus 3 retired. All 71 objects the 13 live sources read exist.

## ↳ 12-07 ~9:37 AM PT — FIXED: the cost was the read, not the 5:41 PM slot (Claude Code local, attended)

- **Overlap read (8 days of `cron.job_run_details`):** no heavy pg_cron job shares the 01:41Z slot. Every job overlapping it averages ≤ 38 s. So the slot was only where an expensive read crossed 120 s in a busy minute.
- **The read (EXPLAIN ANALYZE BUFFERS, quiet window ~9:33 AM PT):** the `s` CTE scanned all 529,552 Top Shot sales in 180 days (383,291 buffers, 46,064 from disk, 17.6 s) before joining the 2,106 LEGENDARY/ULTIMATE editions, to keep 5,280 sales.
- **Shipped** `20261207173657_audit_20261207_topshot_unsold_tier_comps_reads_only_lu_sales`: the same body plus `m.edition_id = ANY (ARRAY(<L/U ids>))`. The read is now 44,459 buffers in 1.0 s. Output equivalent: 63 = 63 rows, EXCEPT ALL 0 / 0. A real run at 9:37 AM PT: ok, 63 written, **1.8 s** (calm ticks were 21–43 s before).
- **Falsifier:** the 5:41 PM PT tick tonight and on the next evenings reads a few seconds. A timeout there now would mean contention, not this read.
