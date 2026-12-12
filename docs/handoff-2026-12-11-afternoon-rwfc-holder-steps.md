# Handoff — 2026-12-11 afternoon pass (Claude Code cloud, Trevor: "work autonomously for the next 8 hours")

Verdict: **GREEN · 1 shipped (`refresh_wmc_fmv_changed` steps by holder rows) · oldest routed: board-census ladder rule, 9 nights (a standing rule with nothing named yet).** These items have been routed for 3 or more nights, all P3 or watches and none broken: board-census ladder (9), `get_set_activity` #266 (7), unsold-tier-comps (7), Candy Sunday prune 12-13 (7), `candy-tier-median-fmv` (7), `/nba-top-shot/collection` rejection (6), Candy Market cold read (4), job 886/990 (5), UFC "Hype" series (4).

> ⚠ Environment note, scoped to **this cloud session**: `git push` to `main` worked from the cloud clone. Trevor's machine and Claude Code push normally. **Commit these files as usual.**

## Shipped

- **Migration `20261211222320`, ~2:23 PM PT.** `refresh_wmc_fmv_changed` now sizes each step by **holder rows**: a step holds at most 500 rows, and an edition larger than that goes alone. The loop also stops before a step that, at the slowest per-row rate measured so far in that run, would cross the route's 30 s kill. Before: 22 statement-timeout kills between 12-10 and 2 PM PT 12-11. A 5-edition step could hold up to 2,896 holder rows at about 5 ms a row. Ledger entry at 2:23 PM PT carries the revert. CI, Smoke Tests and E2E DOM Smoke are green on `4683a1541`.
- **First runs on the new body:** 2:23 PM PT 18 rows in 657 ms · 2:28 PM PT 0 rows · **2:33 PM PT 2,835 rows in 11.2 s, ok.** A queue that size is the kind that hit the 30 s kill before.

## Health (2:07–2:50 PM PT)

- `detect_stalled_pipelines` `[]` · `check_when_others_timeout_blind` 0 · secdef-anon `[]` · `check_zero_yield_lanes`: 499 inspected, 0 offenders.
- Vercel, 12 h: 6 error groups, all low-count. ipfs-media "another gateway answered first" ×3, `get_set_activity` degrade ×2 (#266), rookies stats 8 s ×2 at 3:02 AM PT, Telegram timeout ×1, Panini market-cap tile ×1, rookie board ×1.
- pg_cron, 24 h:
  - Failures are the 12-10 evening spell: `job startup timeout` ×9 at 8:07 PM PT plus statement timeouts 4–5 PM PT.
  - `rpc-topshot-lock-events` was killed twice waiting on `wallet_moments_cache` tuple locks, at 10:19 PM and 7:01 AM PT.
  - One deadlock on `rpc-refresh-wmc-fmv-changed` at 12:17 PM PT.
  - Both wmc lock symptoms should ease now that rwfc holds its locks for a shorter run. Watch, below.
- `daily-portfolio-snapshot` was killed at 11:01 and 11:05 PM PT 12-10. The 3:17 AM PT retry wrote 66 rows, so the snapshot landed.
- **Accuracy, 7 d (`fmv_sales_backtest`):**
  - Top Shot published ALL: n 24,667, median abs err 15.8 %, 64.6 % within ±25 %, ratio 1.000.
  - All Day published ALL: n 3,299, 57.1 %, 34.0 % within ±25 %, ratio **1.375**, $0.07 abs err.
  - The naive `last3_median_30d` reads 1.286 on the same sales, so most of All Day's ratio is the sub-dollar market moving below its own recent sales, not the estimator.
  - All Day published LOW is the outlier: ratio 2.000 on n 862.
  - The All Day ratio has risen 1.18 (11-27) → 1.21 → 1.25 → 1.375. It is still the documented sub-dollar bias in dollar terms, but **watch it**.

## Queued for Trevor / Claude Code

1. **[watch, any session, 1 night] `refresh_wmc_fmv_changed` after `20261211222320`.** Read on ~12-12 evening. Pass: 0 statement-timeout rows since 2:23 PM PT 12-11 (was 22 in ~38 h), ok-run `duration_ms` max below ~20 s, `rwfc_state` lag below ~20 min. Also check that `rpc-topshot-lock-events` tuple-lock kills and rwfc deadlocks fall. A scheduled check-in for tonight's evening spell is set on this session.
   - **9:15 PM PT read: the route is fixed, jobid 303 regressed.** Route (`pipeline_runs`, the only caller that writes one): 83/83 ok since 2:23 PM PT, 0 kills, max 22.7 s, 55,040 rows. pg_cron jobid 303 (600 s, writes no `pipeline_runs` row) averaged 206–316 s in the 4–8 PM PT hours, mostly ending at its 360 s budget, against 69–157 s on 12-09/12-10 at the same hours. pg_stat_statements 4:50 → 9:15 PM PT: its 29 calls dirtied 3.07M blocks, 42 % of the instance's. Replaying the new step rule over a real 30-min queue: 323 steps vs 80 for the first 400 editions, 4.23 holder rows counted per row written. Estate kills 4:50–9:15 PM PT: 12-09 6, 12-10 15, 12-11 21 (refresh-insights-cache 7, rest 1–2 each).
   - **Fixed 10:19 PM PT by `20261212061946_audit_20261211_rwfc_cap_route_only_count_once`** (Trevor approved the apply): the 500-row cap applies only under a ≤60 s statement_timeout (the route), and each edition's holders are counted once. Live prosrc md5 `461af2c1db5edb1d1fff388b0ad37426` = the file; anon/authenticated EXECUTE false. Re-read 12-12 4–8 PM PT: jobid 303 avg back under ~160 s, dirtied blocks per call down, route kills still 0.
   - **1:05 AM PT 12-12 read (late window 9:15 PM → 1:05 AM PT, 3.84 h; the fix landed 10:19 PM PT inside it):** statement-timeout kills 10 PM–1 AM PT = **0**. pg_stat_statements per hour, late vs evening (4:50–9:15 PM PT): estate read 8.04M vs 11.76M blocks/h, dirtied 0.90M vs 1.59M. jobid 303's statement: read 150k vs 676k/h, dirtied 129k vs 623k/h; per call 25k read / 22k dirtied vs ~103k / ~95k (23 vs 29 calls) — share of the estate's dirtied blocks 14 % vs 39 %. ⚠ Confounded: the late window carries less FMV churn and the old code was already at 35–71 s after 9 PM, so this is NOT the verdict; the 12-12 4–8 PM PT read is. No single job dominates late: atlas_market_drain 442k read / 107k dirtied per h, atlas_listing_verify_tick 279k / 32k, topshot_index_unmapped_dispatch 230k read, then the Panini serial upsert, get_stored_media_hosts, topshot_moment_hydrate_tick, heal_wmc_player_names_from_catalog — each ≤ ~6 % of reads, all at evening levels. Nothing to ship.
   - **Cleanup pending:** `DROP TABLE IF EXISTS public.audit_20261211_pgss_snap_a, public.audit_20261211_pgss_snap_b, public.audit_20261211_pgss_snap_c;` was held for operator confirmation at ~1:10 AM PT and timed out. The three tables are RLS-on, anon/authenticated SELECT false, ~4.8k rows each — harmless until dropped.
2. **[watch, any session, 1 night] All Day backtest ratio 1.375 and rising** (LOW 2.000 on n 862). Re-read 12-12 with `fmv_sales_backtest('nfl_all_day', 7)`. Act only if the median abs err in dollars moves off ~$0.07, or the ratio of the naive estimator falls back toward 1.0 while published stays high (that would be the estimator lagging rather than the market falling).
3. **[P3, Claude Code, 6 nights] What rejects with a plain object on `/nba-top-shot/collection`?** New clue from the post-fix beacon (12-08 1:37 AM PT, our own headless smoke, `/nba-top-shot/packs`): the reason serialized as `{"code":"57014","details":null}`. That is a PostgREST-shaped object with no `message` and no `hint`, rejected unhandled in the browser. The 12-07 `[object Object]` rows on `/collection` are probably the same class.
   - Not found by grep this pass: no client `throw json.error` or `Promise.reject` on the packs tree, and no direct supabase client there.
   - Next step: find which client fetch rejects with a route's JSON error body.
   - Beacon base rate: about 1 row per 6 days; 0 since 12-08.
   - **Ruled out 12-11 ~5:00 PM PT (headless Chromium against production, `unhandledrejection` hooked before load):**
     - Plain loads: `/nba-top-shot/collection?wallet=0xbd94cade097e50ac` (the E2E wallet) and `/nba-top-shot/packs`, 3 rounds each, 25 s each. No rejection, no 4xx/5xx.
     - Fault injection: every `/api/**` call those pages make was failed in turn with a 500, using two bodies (a PostgREST error with a message, and `{error:{code:'57014',details:null}}`). That covers `profile/me`, `track-funnel`, `marketplace-status`, `collection-series`, `collection-moments`, `recent-sales`, `telemetry`, `packs` and `pack-listings`. **None produced an unhandled rejection**, so those fetches handle a failed response.
     - The browser Supabase client (`lib/auth/supabase-client.ts`) is used only for sign-in; no client file calls `.from()` or `.rpc()`. supabase-js 2.104 `PostgrestError.toJSON()` always includes `message`, so the beacon's `{code, details}` object was built by our own code or arrived through a path not exercised here.
     - Left to try: a call made after 9 s or on interaction (scroll, sort, tab change), or a server-to-client prop or promise. Script: rebuild from this note; the scratchpad copy is not durable.
4. Carried from `docs/handoff-2026-12-11-overnight-pass.md`, each +1 night, no change found this pass:
   - board-census ladder rule (9)
   - `get_set_activity` #266, whose 72 h read is the 12-12 1:17 PM PT scheduled task (7)
   - `rpc-topshot-unsold-tier-comps` (7)
   - Candy Sunday prune Sun 12-13 2:20 AM PT (7)
   - `candy-tier-median-fmv` job 977 (7)
   - Candy Market cold read (4)
   - job 886 / 990 (5)
   - UFC "Hype" series, Trevor's call (4)
   - Top Shot active-listings feeder on the desktop, Trevor (2)
   - DB growth and the two counts that went down (2)
   - kills 10:05 PM → 1:05 AM PT (2)
   - **Closed since, do not carry:** the UFC price-withdrawal watch (PASS, focus steer 16, 12-11 10:00 AM PT) and the Candy census REUSE port (shipped 10:43 AM PT, ledger).

## Checked, no action

- **wmc deadlocks, 7 d:** `rpc-wmc-metadata-reconcile` ×4 (12-09 → 12-10 2:15 PM PT), each against the API-called per-wallet `backfill_wmc_metadata_from_editions`. On 12-09 2:22 AM PT the API call was the victim. **Already fixed 12-11** (the live body takes its locks in id order with `FOR UPDATE … SKIP LOCKED`); none since.
  - `rpc-refresh-wmc-fmv-changed` ×1 (12:17 PM PT 12-11), against `run_candy_wmc_fmv_resync_job`.
  - ⚠ **Do NOT copy the SKIP LOCKED fix into rwfc.** Its `recorded` step writes `rwfc_applied` for every popped edition, so a skipped holder row would be recorded as applied and then dropped by the unchanged-price rule, a silent stale price. 1 a week retries on the next tick, so it is left alone.
- Applying the 1–3-sale min-N rule on Candy was measured on 12-06 and not shipped. Today's numbers do not change that verdict.

- **R125 weekly paired backtest, 4:20 PM PT** (recorded in `docs/strategy/features/fmv-pricing.md` item 4): Top Shot no reopen (largest gap MEDIUM −0.3). All Day LOW −2.6, the closest to the 3-pt bar. Candy MEDIUM −12.8 is the known min-N rule (inbox `2026-12-06T1845Z`). Candy ALL 41.6 % / 36.2 % already passes the 12-13 falsifier (44.4 % / 35.0 %); the scheduled 12-13 task owns the verdict.
- All Day HIGH+MED at 4:15 PM PT: 1,611 (HIGH 103, MEDIUM 1,508), up from the overnight's MEDIUM 1,477. Not a second day of decline.
- Rookie cohort stats view: 0.53 s cold (12.4k buffers). The 3 AM PT 8 s timeouts were load on the database, not the view.

- `refresh-insights-cache` parallel-premiums leg: about 3 % kills, falls back to last-good.
- `pinnacle-metadata-backfill`: 0 eligible on every run. Its kills fall in the evening spell, and discovery is cheap (2.4k buffers, 0.3 s).
- `panini-team-walk` 5 of 11 failed: Panini site page timeouts. The plan re-picks incomplete teams.
- `rpc-wmc-player-names-follow-catalog-daily` runs every 5 min despite its name. Runs take 0–1 s now, and the zero-yield check passes it.
