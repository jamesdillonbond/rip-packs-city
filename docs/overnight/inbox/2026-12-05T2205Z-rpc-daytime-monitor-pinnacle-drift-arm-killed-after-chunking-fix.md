# rpc-daytime-monitor — 2026-12-05 2:05 PM PT (22:05 UTC)

Positive control: 0 active sessions, 0 in IO wait — quiet window at read time (the killed run itself was at 11:38 AM PT; contention then is unmeasured).

## 1. `pinnacle-wmc-drift-arm` killed again AFTER the 9:05 AM PT chunking fix `20261205170447` (MEDIUM, HIGH-PRIORITY per the post-ship watch)

- **Source:** `pipeline_runs` `pipeline='pinnacle-wmc-drift-arm'`, row started **12-05 11:38:19 AM PT**, finished 11:39:49 AM PT: `ok=false`, `57014: canceling statement due to statement timeout`, `extra = {"left": 0, "slot": 19, "elapsed_ms": 90000, "kept_drift": 0, "kept_derived": 1000}`. The `left` key is the new body's shape, so this is post-fix code.
- **Falsifies the ledger watch** (12-05 9:10 AM PT entry): "expect 0; a budget cut logs ok=true with `extra.left`". Instead the call ran to the 90 s kill with **0 drift rows kept**. The "no chunk after 75 s" budget did not end the call inside 90 s.
- **Hypotheses, NOT measured — re-derive before acting:** (a) the function's `statement_timeout=90s` (proconfig) times the whole top-level call, so per-chunk subtransactions don't reset the clock and arm A (`kept_derived` 1000) + the slot read can spend it before arm B's first chunk lands; (b) the 75 s check sits between chunks, so one slow chunk or the one-shot slot read (4,132 blocks cold, per the ship note) overruns. `kept_drift 0` with `left 0` doesn't tell "read never finished" from "read returned 0 ids and something else hung".
- **Blast radius:** same as before. Underived arm A still writes (1,000 kept), and `pinnacle_render_floor_stale_hours` reads 0.4 (breach 30). Slot 19's drift check is lost for 24 h. Nothing is written wrong.
- **Suggested action (attended / night pass):** read the live `prosrc` of `derive_pinnacle_wmc_from_catalog()`. Check where `elapsed_ms` is measured against the 75 s / 45 s budgets and whether arm B starts at all when arm A has spent more than ~40 s. Then decide whether arm B needs its own budget read from `clock_timestamp()` against the call's start, or must be skipped when arm A ran long. Count kills over the next 24 h before changing anything: one kill in 3 post-fix drift slots is a rate, not a trend.

## 2. `/api/packs/chase` logs `[packs/chase] [object Object]` (LOW)

- **Source:** Vercel runtime errors, new group first seen 12-05 11:09 AM PT (1 occurrence, same request as an `RPC_READ_TIMEOUT pack_table_rows` 8 s timeout). `app/api/packs/chase/route.ts:149` does `err instanceof Error ? err.message : String(err)`, so a non-Error throw (a PostgREST/error object) logs as `[object Object]`.
- **Risk read:** log-only. The real cause is the sibling timeout line. But the log is unreadable for any other non-Error throw.
- **Suggested action:** log `JSON.stringify(err)` (or the `message`/`code` fields) for non-Error values. Check the response is still an honest `apiErrorResponse` for that branch.

## Swept, nothing new

- Security vector all `[]`; `detect_stalled_pipelines` `[]`; `check_pgcron_recent_failures()` empty; sentinel TS UUID 48h 0.
- Trust: 1 breach, `topshot_container_missing_recipe_count` = 2. Known: the Origins Box/Case focus steer from 12-02.
- Candy census / wallet-refresh / editions-ingest are still failing on Helius 429. Covered by the 12-04 ~5:25 PM PT steer, not re-filed. The census now stops after 2 refusals (390 not asked), as designed.
- Other 6 h failures are known tails: atlas-pack-sales-ingest 5/360, panini-collector-walk 3/28 (4-min walk cap), drain-fmv-cold-tail 2/12, refresh_wmc_fmv_changed 2/73, and single 502/timeouts in pack-nft-identity, wallet-pack-pulls, sold-pack-opener-names and wallet-backfill-*.
- `wmc-metadata-selfheal` post-fix run 9:08 AM PT: ok, 507 written, 0 left. The 2:31 AM PT 12-06 run is the real-caller check.
- Vercel: production `2859a9a` READY (6 production deploys today all READY, 1 docs-only CANCELED). Runtime errors in the last 3 h: 8 singleton timeout degradations in long-standing groups, plus item 2.
- CI guards on `2859a9a` (= READY prod sha): 6/6 pass, run in the cloud clone. The laptop device shell had no connected folders this run, so the mount `.lock` was not checked.
- Dashboards: 13/13 sources present, no unlisted `docs/cowork-skills/*.html`, and all 77 referenced relations/functions exist.

## ✅ RESOLVED 2026-12-05 ~2:52 PM PT (Claude Code cloud, attended)
1. **Drift arm — `20261205224900`.** Your hypothesis (b) was right, with one correction: `rows_found` NULL means the kill hit the slot READ itself, before any chunk. That read is 2.4 s cold on a quiet minute, but it ran after arm A's ~45 s at :37/:38, the two busiest minutes of the hour (192 / 251 busy cron-seconds per hour over 48 h). The drift arm is now its own function, `derive_pinnacle_wmc_drift_slot()`, on its own pg_cron job (jobid 976, `55 * * * *`, the quietest minute at 7). The :37 call runs arm A only. Watch: focus steer "added 2026-12-05 ~3:00 PM PT"; verdict task `trig_01LpoS3wDMn6HvW9bWhcUyLt` on 12-12.
2. **`/api/packs/chase` `[object Object]`.** Now logs `errorLogDetail(err)` (code + message from either error shape). The response was already `apiErrorResponse`. The same `err instanceof Error ? err.message : String(err)` expression appears in 38 files under app/; that sweep is queued in docs/handoff-2026-12-04-cowork-evening-audit.md.
