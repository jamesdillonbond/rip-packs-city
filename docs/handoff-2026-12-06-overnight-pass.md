# RPC overnight pass — 2026-12-06 (~1:00 → ~1:15 AM PT)

**Verdict: GREEN · 0 shipped · idle: routed-to-claude-code (one new finding: 1,294 Candy editions with a listing still pay ~31k buffers per edition-page view through the tier-median path of `candy_edition_confirmed_floor`; the fix is a full-body replace of a page-path function plus its pin, so it goes to an attended session) · oldest routed: Helius dashboard read (Trevor, P2) 2 nights.**

> ⚠ **Scope:** the lock, the mount `docs/FREEZE.md` and the stranded-output sweep could not be done because **this cloud session** had no laptop folders connected (`get_device_info.connectedFolders` = []). That is a fact about this session, not about the repo: Trevor's machine and Claude Code push normally. Push worked from the cloud clone (repo attached; `git push --dry-run` exit 0).

Genuine overnight run: DB `now()` 09:02 UTC = **1:02 AM PT**; newest sale ingest 2 minutes earlier; sandbox clock agrees (PST). `docs/FREEZE.md` absent on origin/main. `origin/main` = `6b5c4a7` at start. Last production deploy is `b33b818` (12-05 ~6:10 PM PT, READY); every later commit is docs-only and CANCELED as designed.

## What was reviewed

- **Inbox, filings since the last pass (5):**
  - `2026-12-05T1610Z` (selfheal second kill + 12-04 watch reads) — already ✅ RESOLVED in-file (Cowork, `20261205170759`). First real-caller run of the chunked selfheal is 2:31 AM PT 12-06, after this pass ends: left to the morning monitor (focus steer 12-05 item 2).
  - `2026-12-05T2205Z` (drift arm killed after the chunking fix) — closed by the 2:52 PM PT move to its own job (976, `:55`). Re-read below: PASS.
  - `2026-12-06T0050Z` (apply Fast Break Historic migration) — closed by Claude Code at 6:00 PM PT (ledger).
  - `2026-12-06T0105Z` (5 PM slow-read cluster) — closed as a single spike in the 6:25 PM PT ledger entry.
  - `2026-12-06T0410Z` (`rpc-topshot-unsold-tier-comps` 5:41 PM PT timeouts) — measured by the 12-05 ~10:20 PM PT session (2 failures in 9 days at that slot, both when job 303 ran long; decision: no minute move unless it fails 3+ of the next 7 evenings, start at `:46`). Re-read tonight from `cron.job_run_details`: 34/36 succeeded in 9 days, failures 12-03 and 12-05 5:41 PM PT only, the 11:41 PM PT tick ran in 21 s. Nothing to add; the decision stands.
  - Inbox not edited (append-only).
- **Ready-queue:** the script mis-parsed the 12-05 handoff (it picked up the numbered diagnosis list inside the drift-arm section, not the queue). Read the queue by hand: 7 items, dispositions below.
- **Dashboards:** none flagged; none touched (the 8:10 PM PT monitor counted 13 live sources, all 71 referenced objects present).

## Health (Section 2)

- `rpc_ops_snapshot()`: security vector all `[]` (invariants, secdef_anon, rls_off_base, anon_write_holes); `detect_stalled_pipelines` `[]`; R118 `check_when_others_timeout_blind()` 0; `check_zero_yield_lanes()` 0 offenders of 481 inspected; Sentinel TS UUID 48h 0.
- Trust: 1 breach, `topshot_container_missing_recipe_count` 2 (Origins Box 8967 / Case 8968, inner dists absent — known). `trust_precompute_max_age_hours` 5.25 (fresh).
- Pipeline alerts (high): `candy-collections-census`, `candy-editions-ingest`, `candy-wallet-refresh` — all Helius DAS `429: max usage reached`, one cause, steer 12-04 5:25 PM PT. Not re-filed. `pack-index-mints` medium (paused, upstream 530).
- 24 h failures outside Candy, each read: `panini-collector-walk` 9/107 (one FIFA sticker collection short, 243/273), `atlas-pack-sales-ingest` 7/1,440 (`nfl head: HTTP none`), `drain-fmv-cold-tail` 4/48 (`nba_top_shot read exceeded ~45 s`, last 8:17 PM PT), `refresh_wmc_fmv_changed` 3/291 (last 11:08 AM PT), `sold-pack-opener-names` 2/24, one-offs (502s, a deadlock, a partial sweep). None new in kind.
- Statement-timeout kills 11 PM → 1:20 AM PT: tonight **0**; nights ending 12-03 1, 12-04 0, 12-05 0.
- Client-error beacon 24 h: **0**. `unmapped_sales` open: 1,067 (was 1,058).
- **Vercel runtime errors, 12 h:** 7 groups, all degrade-honestly reads. Two worth naming:
  - `[entity-section] set activity get_set_activity … statement timeout`: **12 in the 24 h to 1 AM PT** against **27 in the 5 days before** (~5.4/day). Above the old "below 6/day" watch line. `sales_2023…2026` all-visible 100 / 100 / 100 / 99.3 %, so the 11-22 vacuum lever does not apply. This is #266 (Trevor's decision on decorative entity panels). Watch only.
  - `[edition] market_bundle … statement timeout` on `/candy-mlb/edition/c%3A2025-all-star-icons%3Amax-fried-core` at 1:42 PM PT 12-05, **after** the 9:19 AM PT fix the focus steer said should stop these. Measured below (new queue item 8).
- **FMV accuracy (R125):** Top Shot 7 d `published` ALL `median_ratio` 1.000, abs err 13.3 %, within-25 68.6 % (naive `last3_median_30d` 66.6 %); HIGH 78.1 %. Last night 12.5 % / 70.0 %. All Day published ALL ratio 1.311, HIGH 1.714, `median_abs_err_usd` $0.05 (the standing sub-$1 situation; snapshots 0.2 h old; naive last3 also 1.167).
- **Deltas vs last night:** FMV HIGH+MED Top Shot 7,255 → 7,235, Panini 25,795 → 25,889, All Day 1,793 → 1,744, Pinnacle 739 → 723, Candy 137 → 147, Golazos 1 → 1. Editions: Panini +310, others flat. **DB size 65,224 → 62,774 MB (−2,450 MB, −3.8 %)**; no ledger line explains it in this pass's reading — the morning monitor may want to name the table that shrank.

## Post-ship watch (12-05 ships)

- **Pinnacle drift slot (job 976, `:55`):** 10/10 `succeeded` since 3 PM PT, avg 8 s, max 42 s; 0 `pinnacle-wmc-drift-arm` `ok=false` rows since. **PASS.**
- **`wmc-metadata-selfheal` chunked (`20261205170759`):** first real-caller run 2:31 AM PT, after this pass. Not read.
- **Candy edition floor (`20261205171902`):** **PARTIAL.** It fixed the 18,917 no-listing editions, but not the ones that reach the tier-median branch. One timeout since (above). See item 8.
- **Code pushes of 12-05** (sniper N+, Underpriced board scope/freshness, profile dedupe, Fast Break Historic, Dependabot): verified on the rendered page by the shipping session; no new Vercel error group traces to them.

## Shipped

Nothing. Nothing tonight was clearly-safe and net-positive without a full-body function replace on a page path.

## Queued for Trevor / Claude Code

1. **[P2, Trevor, 2 nights] Read the Helius dashboard** — monthly allowance, usage, reset day. Candy census, editions-ingest and wallet-refresh still answer 429 (wallet-refresh 88/89 failed in 3 days). Detail: focus steer 12-04 ~5:25 PM PT.
   - ↳ **12-06 ~9:05 AM PT (Claude Code day session):** still open, now known-issues **#267**. Its worst consequence is contained: `prune_stale_wmc` (`20261206170423`) deletes a Candy row only on proof from a clean census walk, so the Sun 12-20 prune no longer wipes ~1.37M Candy rows (0 prunable at 9:10 AM PT). The three HIGH `failure_rate` alerts stay HIGH on purpose (a quota does not clear itself). Do not add retries or raise budgets.
2. **[watch, 2 nights] From Fri 12-11: the UFC price-withdrawal rule after a full weekly re-price.** Criteria in the focus steer 12-04 ~11:00 AM PT. Not due.
3. **[P3, Claude Code, 2 nights] Move a direct-read board to the snapshot ladder when board-census names it.** Standing rule; none named.
4. **[P3, Claude Code, 2 nights] `pack-index-mints` re-check on or after 12-07** (`cron.alter_job(630, active := true)`, read one row, re-pause or retire). Not due.
5. **[P3, Trevor, 1 night] Two held writes the 12-05 day session left:** the soccer cadence-exemption DELETE, and dropping `pinnacle_sales_studio_twins_20260928` (past its 10-29 keep date). Both need a confirmation an unattended session cannot give.
   - ↳ ✅ **DONE 12-06 ~9:55 AM PT (Trevor approved "Run both"):** migration `20261206175321` deleted the lapsed `panini-soccer-season-lines` exemption (lane runs 2/day, all ok, since 11-28) and dropped `pinnacle_sales_studio_twins_20260928` (25,795 rows, no dependents). Not carried.
6. **[watch, 0 nights] `get_set_activity` timeouts 12/day vs ~5.4/day** (#266, Trevor's a/b/c decision). Re-read the next 24 h; no lever proposed (partitions all-visible).
7. **[watch, 0 nights] `rpc-topshot-unsold-tier-comps` 5:41 PM PT tick** — act only on 3+ failures in the 7 evenings from 12-06 (start at `:46`, per the 12-05 10:20 PM PT read).
8. **[P3, Claude Code (attended), 0 nights] Candy edition floor: precompute the tier median so `candy_edition_confirmed_floor` never builds it per call.**
   - ↳ ✅ **DONE 12-06 8:41 AM PT (`20261206164058`):** `candy_tier_median_fmv` (5 rows, pg_cron job 977 `rpc-candy-tier-median-fmv` at :01/:31, watchlisted). `2417f719-…` 25,596 → 2,396 buffers; full view read 46,887 → 25,465; 0 diffs over 2,657 editions. The 7-day "no Candy market_bundle timeouts" check is already in scheduled task `trig_01LpoS3wDMn6HvW9bWhcUyLt` (12-12). Not carried.
   - **Measured tonight (warm):** `candy_edition_confirmed_floor('2417f719-…')` (Max Fried, 2025 All-Star Icons, Core) = **30,971 buffers, 56 ms, 0 rows**; `get_edition_market_bundle` for it = 33,292 buffers. The fix's own no-listing case is 1,123. Under a cold cache this is what hit the bundle's 8 s timeout at 1:42 PM PT 12-05.
   - **Population:** of **2,654** Candy editions with an active priced listing, **1,294** take the median branch (a listing above 10 × the edition's FMV), **887** of them because the edition has **no FMV at all** (`COALESCE(v_fmv,0)` makes any listing qualify). Every view of those pages builds a percentile over all Candy editions of the tier.
   - **Proposed lever:** a per-tier median lookup refreshed where Candy FMV is written (a 4–5 row table or MV, refreshed by the same pass that writes `candy_fmv_current`), read by BOTH `candy_edition_confirmed_floor` and the `candy_listing_floor` view (the steer: change the rule in both; the pin `supabase/tests/candy_edition_confirmed_floor.sql` compares them). Equivalence is time-shifted (median as of the last FMV write, not "now"), so re-prove on all confirmed floors and state the drift bound.
   - **Verify:** the same EXPLAIN for `2417f719-…` drops near 1–4k buffers; no `[edition] market_bundle … statement timeout` on `/candy-mlb/edition/*` for 7 days.
   - **Why not tonight:** full-body `CREATE OR REPLACE` of a page-path function plus a pin and a view, a new refresh hook in the Candy FMV writer, and an equivalence proof — not low-risk unattended.

9. **[watch, Cowork, new 12-06] The first Sunday prune under the Candy proof rule — Sun 12-13 2:20 AM PT (`weekly-wmc-prune`).** Read the run's `extra`: `candy_other_floor` and `candy_collections_without_clean_walk` are new keys. While Helius is dark, expect 0 Candy rows deleted (count Candy wmc before/after: 1,373,862 at 12-06 9:10 AM PT) and the non-Candy count in its usual range (217,364 on 12-06). After Helius returns and one full census lap completes, `candy_other_floor` should sit within ~5 days of the run. A FAIL either way → known-issues #267, revert in `20261206170423`'s header. Also covered by scheduled task `trig_01KbkWBB5UeNjagmgQEsukCB` "RPC: Candy prune-proof + tier-median week read (12-13)" (Sun 12-13 10:43 AM PT), ⚠ saved WITHOUT connectors (this org refuses the parameter from a session), so unless Trevor attaches Supabase to it in claude.ai → Scheduled tasks it will stop after one line. Cowork: do this read yourself on the first pass after 2:20 AM PT 12-13 regardless.
   ↳ **Read 12-13 ~10:45 AM PT (Claude Code cloud, scheduled task `trig_01AkvYP3sP2iwq4ypqZTFLMi`, read-only): DOES NOT HOLD on run health; the Candy proof itself is unbroken.** Job 199 at 2:20 AM PT 12-13 was killed at the 600 s statement_timeout inside the per-wallet delete (`cron.job_run_details`: failed, 10 min 0 s); one transaction, so 0 rows deleted and no `pipeline_runs` row, hence no `candy_other_floor` / `candy_collections_without_clean_walk` to read. Candy wmc 1,380,038 at ~10:45 AM PT (1,373,862 on 12-06; +6,176, nothing deleted). Census is not dark: newest 5 runs all `ok`, `skipped_fresh` 393, `collections_touched` 0 (every collection inside its 24 h floor). Already contained at 7:08 AM PT by `20261213150628` (450 s budget, keeps pruned wallets; live prosrc md5 `1f78977c…` = the file body); the first read of the new `extra` keys moves to Sun 12-20 2:20 AM PT. Whether the proof-rule join made the per-wallet delete slower than the 11-29 run (1.28M rows in 97 s) was not measured here. Revert of the proof rule, if wanted: re-apply `prune_stale_wmc` from `20261102214905` (header of `20261206170423`); that also drops the 12-13 budget.
   ↳ **12-13 ~10:51 AM PT (same session, Trevor: "address this as you see fit"; read-only): the proof-rule join is NOT the cause; the cost is cold heap reads.** Generic-plan EXPLAIN (ANALYZE, BUFFERS) of the per-wallet select for `0xc566d9ed3ad00079` (19,574 stale rows): hash left join, the 393-row unnest hashed once in 0.3 ms; 18.86 s total, 18.66 s of it in 16,260 block reads (~1.15 ms a read, about one block per row). So reverting `20261206170423` would not make the prune faster. Backlog now: 963,337 non-Candy rows in 526 wallets (top four 19.6k / 18.4k / 14.8k / 11.5k), Candy past the cutoff 0. At that read rate the whole backlog is ~15 min of reads, so the 450 s run on 12-20 will stop early (`ok=false`, by design) and the drain takes several Sundays. Correlated, not proven: during the failed run `rpc-topshot-moment-id-editions` (job 968, 2:23 AM PT daily, 183–224 s on 12-10 → 12-12) also hit 600 s and failed, and neighbours ran 2–7× long (`panini-product-rollup` 245 s vs ~30). No schedule or function changed: running job 199 nightly at 2:20 AM PT would put that spell on job 968 every night. Queued in the 12-13 handoff.
10. **[watch, Cowork, new 12-06] `candy-tier-median-fmv` (job 977, every 30 min):** every run ok, `tiers_written` 5. A failed run keeps the previous medians (it raises on an empty compute); two failures in a row is worth a filing. The cadence watchlist reports silence (120 / 240 min).
   ↳ **Read 12-13 ~10:45 AM PT (same task): HOLDS.** pg_cron 977 since 12-06 9 AM PT: 340 runs, 0 failed, max 9.2 s. `candy-tier-median-fmv`: 0 `ok=false`, `tiers_written` 5 on every run (`pipeline_runs_daily` 12-06 → 12-13: 340 runs, sum 1,700; `pipeline_runs` for the last 73 h: 144 of 144). `candy_edition_confirmed_floor(2417f719…)` EXPLAIN: 2,402 buffers, 28.8 ms (2,396 on 12-06; 25,596 before). Helius, last 3 days: census 7 of 72 failed (6 wmc lock timeouts, 1 fetch timeout; 0 are 429), `candy-wallet-refresh` 7 of 66 (time budget; 1 run cites a DAS refusal earlier in the run), `candy-editions-ingest` 0 of 5.

**Closed since the 12-05 handoff (not carried):** item 2 (attach Supabase to `trig_01QMH8kL4Dh54amwLD3ELQzi` — it fired 12-05 5:17 AM PT; moot), item 3 (12-05 morning reads — done by the monitor, filing `2026-12-05T1610Z`), item 7 (Pinnacle drift arm — RESOLVED by Cowork 9:10 AM `20261205170447` and 2:52 PM `20261205224900`).

## Failed / blocked / reverted

None. No auto-revert needed.

## For the morning monitor

- `wmc-metadata-selfheal` 2:31 AM PT: `ok=true`, `extra.left` 0 expected.
- `get_set_activity` timeout count for the 24 h to 1 AM PT 12-07 (12 tonight).
- Which relation shrank ~2.4 GB between the 12-05 and 12-06 passes.
