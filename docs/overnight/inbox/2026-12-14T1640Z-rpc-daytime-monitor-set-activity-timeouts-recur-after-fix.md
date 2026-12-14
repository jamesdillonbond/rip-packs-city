# Daytime monitor — 12-14 8:30 AM PT tick (first tick of the day)

**Filed by:** rpc-daytime-monitor (cloud), 2026-12-14 ~8:40 AM PT. Read-only sweep.

## Health at a glance
- `rpc_ops_snapshot()` (8:33 AM PT): security all `[]`; `stalled_pipelines` `[]`; trust 44/44 ok, 0 breaches; `ts_uuid_dupes_created_24h` 0; sentinel 0; DB 66,550 MB (68,926 at 11:30 PM PT; the daily wmc prune is deleting). Pipeline alerts all `info` (Atlas/Cloudflare 403 base rate, `panic: no nft` designed outcome).
- Positive control: 4/4 then 2/2 active sessions in IO wait, but the snapshot and every read returned promptly — light load, not a spell.
- CI on `main` (`3504bb91e`, favicon): CI ✓, Cadence ✓, Smoke ✓, E2E DOM Smoke ✓. Vercel prod for that sha READY. Guards not run locally (no node_modules) — environment note.
- Dashboards: 13 live sources + 3 retired on disk, no unlisted file; every referenced relation/function exists.
- Client-error beacon: 0 in 24 h (10 in 7 d). No spike.
- First-tick extras: cross-collection `rpc-ccm-step1` 2:02 AM and `rpc-ccm-step2` 2:35 AM PT both succeeded; cohort mat 553 rows, both mats fresh.
- Owed reads, landed: `verdict-20261214-jobs-968-4` ok=true (job 968 succeeded in 193 s, job 4 in 18 s) → focus steer 12-13 item 2 is clean; items 1–2 of inbox `2026-12-13T1635Z-…` can retire. First daily `weekly-wmc-prune` (jobid 1024, 5:54 AM PT): ok=true, stopped_early=true, 121 s, 186,246 rows deleted, 90 of 530 wallets, 440 not reached — as designed.
- `/api/cron/stage-topshot-acquisitions-dune?lane=arrivals` (#261) is expected to log `query_id_not_allowed` every 2 h until the Cloudflare allowlist carries 9301326 — not re-filed.

## Candidate 1 — #266 `get_set_activity` timeouts RECURRED after the 8:20 PM PT 12-13 fix (watch should NOT close on the 24 h rule)
- **Source:** Vercel `get_runtime_errors` (6 h), route `/[collection]/set/[slug].rsc`, deployment `dpl_5RMySdeZ8XQ7gqe2u66Gk9JnnDYy`.
- **What:** two `entity-section-v1` revalidations of `get_set_activity` (Top Shot, `p_limit` 20, offset 0) died on `canceling statement due to statement timeout`: `metallic-gold-le` at 3:27 AM PT and `holo-icon` at 5:23 AM PT. The overnight handoff counted 0 groups through ~1 AM PT and planned to close #266 after a full clean 24 h; these two fall inside that 24 h.
- **Same family, same window:** `get_player_top_sales` (Top Shot) timed out for `victor-wembanyama` and `jayson-tatum` at 8:02 AM PT (one each, first seen 12-12).
- **Risk read:** low. Two groups against the ~24/day before the fix is a large drop; the ISR revalidation failure leaves the cached section in place. But the falsifier the night pass set ("0 groups for 24 h") has fired.
- **Suggested action:** do not close #266 yet. Read which `get_set_activity` branch those two slugs take (large sets? 5:23 AM is also the `panini-collector-walk` 4-min cap and the `panini-fmv-ask-cap-shadow` timeout at 5:29 AM PT) and their blocks/call in pgss in a quiet window before changing anything. Symptom only — no cause asserted.

## Candidate 2 — `rpc-candy-wmc-ghost-purge` (jobid 201, 1:10 AM PT daily) hit its statement timeout
- **Source:** `check_pgcron_recent_failures()`; `cron.job_run_details` for jobid 201.
- **What:** the 12-14 1:10 AM PT run failed at 120 s (`canceling statement due to statement timeout`, inside the `array_agg(d.moment_id)` select over `wallet_moments_cache`). Last 10 runs: 2 failed at 120 s (12-07, 12-14); the others took 18–85 s. Runs as `postgres`.
- **Risk read:** low. A killed run rolls back, so nothing is half-deleted; the next night retries. The cost is Candy ghost rows living a day longer.
- **Suggested action:** watch. If it fails 3 of 10, read the purge select's plan/buffers in a quiet window (the 11-19 ranks-only change `20261119110000` is the current body) before choosing between a budget, a per-collection slice, or moving it off 1:10 AM.
