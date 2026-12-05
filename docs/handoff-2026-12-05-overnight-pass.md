# RPC overnight pass — 2026-12-05 (~1:05 AM PT)

**Verdict: GREEN · 0 shipped · idle: routed-to-claude-code (the one new item, the Pinnacle drift-arm chunking, is a full-body `CREATE OR REPLACE` of a wallet-cache writer and goes to an attended session) · oldest routed: Helius dashboard read (Trevor, P2) 1 night.**

> ⚠ **Scope:** the lock, the mount `docs/FREEZE.md` and the stranded-output sweep could not be done because **this cloud session** had no laptop folders connected (`get_device_info.connectedFolders` = []). That is a fact about this session, not about the repo: Trevor's machine and Claude Code push normally. Push worked from the cloud clone (repo attached; `git push --dry-run` exit 0).

Genuine overnight run: DB `now()` 09:02 UTC = **1:02 AM PT**; newest sale ingest 8 minutes earlier, no clock skew. `docs/FREEZE.md` absent on origin/main. `origin/main` = `0455e40` at start.

## What was reviewed
- **Inbox:** one filing since the last pass, `0455e40` (monitor 12-04 11:05 PM PT): `pinnacle-wmc-drift-arm` logged 3 kills in 7 days, past the 12-04 "more than 2" threshold for reopening chunking. Disposition: diagnosed below, routed as queue item 7. Inbox not edited (append-only).
- **Ready-queue:** 6 items from the 12-04 overnight handoff; all still open, carried below at +1 night. Item 6 (`pack-index-mints`) has a ledger note since (paused, re-check on or after 12-07), not due.
- **Dashboards:** none flagged; none touched. The monitor counted 13/13 live sources with every referenced relation present.
- **Stranded-output sweep:** not possible, no mount this run.

## Post-ship watch (last 24–48 h)
- **12-04 evening Cowork pass** (set trackers, team-nickname 308, sign-up CTAs, unit labels): production `991a8d1` deploy `dpl_9PVJtm5rdgrEWXomPEeaXUyNWXVx` READY; the newer `0455e40` deploy is CANCELED because it is a docs-only tip (expected). No new Vercel error group in 8 h.
- **Cadence watches re-armed (`20261205031622`):** `detect_stalled_pipelines()` `[]`, no alert rows for the three lanes.
- **UFC price withdrawal (`20261204184349` + `20261204184705`), DB half of focus item 7:** after the 10:45 PM PT recalc, the newest snapshots for `STIPE-MIOCIC-UFC-241-KO-TKO-1` and `AMANDA-NUNES-UFC-232-KO-TKO-10` are both `NULL` / `NO_DATA` / `ultimate-v1_silent`. UFC current FMV: 72 `NO_DATA`, 553 priced (551 `STALE` + 2 `SALES_ONLY`), matching the expected ~72 / ~552. **PASS.** The page render half stays with the 5:17 AM PT task.
- **Pinnacle derive time-bound (`20261204071537`):** underived arm ok on every tick since 12-04 3:37 AM PT (1,000 rows each, 42–194 s). The drift arm is the open part: item 7.
- **Not yet readable at 1 AM:** `wmc-metadata-selfheal` (2:31 AM), `wmc-fmv-stuck-resync` (4:33 AM) and the night's kill count. Those belong to the 5:17 AM PT task / the first monitor pass after 8 AM PT. The 10:41 PM PT image-host check log answered 404 to `gh api …/jobs/<id>/logs` from this session, so that read stays with the task too.

## Health (GREEN)
- **Security:** all 4 arms `[]`. R118 `check_when_others_timeout_blind()` = 0.
- **Trust:** 42/43 ok; 1 breach `topshot_container_missing_recipe_count` = 2 (Origins Box/Case inner packs not out, focus steer 12-02). trust_precompute age 5.3 h.
- **Pipelines:** `stalled_pipelines` `[]`. Failures all known-class: Candy lanes on Helius 429 (steer 12-04 5:25 PM PT, do not re-file), `pack-index-mints` paused upstream, Atlas Cloudflare 403s at base rate (re-asked), `panini-collector-walk` per-walk cap, `pinnacle-wmc-drift-arm` 3 (item 7). Statement-timeout rows in the last 2 h: 0.
- **Vercel runtime errors (8 h):** 4 groups, 1 hit each, all chronic degrade-honestly timeouts (edition related, pack lifecycle, profile hero-moment ×2).
- **Client-error beacon:** 1 in 24 h (not a spike).
- **FMV accuracy (R125, Top Shot 7 d):** published ALL median_ratio **1.000**, median abs err 12.5 %, within-25 **70.0 %** against naive last3 67.8 %; HIGH within-25 77.9 %. On the market.
- **Deltas vs 12-04:** FMV HIGH+MED — nba 6,920 → 7,255, panini 25,901 → 25,795, nfl 1,699 → 1,793, pinnacle 710 → 739, candy MED 132 → 137, golazos 1, UFC 0. Editions: nba +343, panini +255, candy +2. DB 64,887 → 65,224 MB (+0.5 %, the +2 %/day pace of the two days before did not continue). Open `unmapped_sales` 1,058.

## Shipped
Nothing. The only new candidate is a full-body rewrite of a function that writes `wallet_moments_cache` (22 indexes, shared minute with other writers); it is not urgent (a kill writes nothing wrong) and the pass prompt routes ingest-side logic changes to an attended session.

## Pinnacle drift-arm kills — diagnosis (for queue item 7)
- **What is killed:** `derive_pinnacle_wmc_from_catalog()` (`statement_timeout=90s`, hourly :37). The drift arm runs only when the underived arm finished inside 45 s, so it has at most ~45 s. Kills at 12-04 1:38 PM (slot 21), 7:37 PM (slot 3), 10:37 PM PT (slot 6); each tick's underived arm had derived the full 1,000 first (`kept_derived` 1,000).
- **Measured tonight (one read, wmc × catalog, Pinnacle only), drifted rows per slot:** most slots 1–25; the heavy ones are **slot 6: 76, slot 3: 72, slot 9: 68, slot 19: 44, slot 21: 41**, slot 22: 34. All three killed slots are among the five heaviest. About 90 % of the drift is `mint_count` (open editions still minting, so `total_minted` keeps rising); the rest is a few `set_name` / `character_name` rows. No `image_url` drift.
- **Falsifiable prediction:** slot 9 runs at 1:37 AM PT 12-05 (09:37 UTC). If it is killed too, the kills track slot weight and not only the evening band; if it passes, the evening :37 contention is the larger term.
- **Blast radius:** a killed slot's drift waits 24 h; the kill is caught in a subtransaction, so the underived arm's rows stay and nothing is written wrong. `pinnacle_render_floor_stale_hours` reads 1.3 (breach 30).

## Queued for Trevor / Claude Code

1. **[P2, Trevor, 1 night] Read the Helius dashboard** — monthly allowance, usage, reset day. Candy wallet reads, the editions read and the census still answer 429 (`candy-wallet-refresh` 67/68 failed in 3 days). Detail: focus steer 12-04 ~5:25 PM PT.
2. **[P3, Trevor, 1 night] Attach Supabase to the scheduled task `trig_01QMH8kL4Dh54amwLD3ELQzi`** (12-05 5:17 AM PT morning read). Without it the monitor passes read the 12-04 watches from the focus steer.
3. **[watch, 1 night] Morning reads on 12-05** — `wmc-metadata-selfheal` 2:31 AM, `wmc-fmv-stuck-resync` 4:33 AM, `candy-wmc-fmv-resync` mode, UFC identity-link `candidates_read_attempts`, the image-host check log, the UFC edition page render, the night's kill count. The UFC snapshot half is done above (PASS).
4. **[watch, 1 night] From Fri 12-11: the UFC price-withdrawal rule after a full weekly re-price.** Criteria in the focus steer.
5. **[P3, Claude Code, 1 night] Move a direct-read board to the snapshot ladder when board-census names it.** Standing rule; none named.
6. **[P3, Claude Code, 1 night] `pack-index-mints` re-check on or after 12-07** (`cron.alter_job(630, active := true)`, read one row, re-pause or retire). Not due.
7. **[P3, Claude Code (attended), 0 nights] Bound the Pinnacle drift arm (threshold met: 3 kills in 7 days).** Proposed change to `derive_pinnacle_wmc_from_catalog()` — two edits, both inside the drift block, re-read live `prosrc` first (md5 `78fa99b17a550b530b6d9549f5a9c9a0` at 1:05 AM PT 12-05):
   - start the drift arm only if `clock_timestamp() - v_t0 < interval '30 seconds'` (was: any time under 45 s), so it always gets ≥ 60 s;
   - cap it at 100 rows per call: add `AND w.id IN (SELECT u.id FROM wallet_moments_cache u JOIN pinnacle_catalog uc ON uc.render_id = u.render_id WHERE u.collection_id = '7dd9dd11-e8b6-45c4-ac99-71331f959714' AND uc.character_name IS NOT NULL AND abs(hashtext(uc.render_id)) % 24 = v_slot AND (<the same five drift predicates on u/uc>) LIMIT 100)`. The heaviest slot holds 76 rows today, so 100 heals every slot in one pass while bounding a future spike (a renamed pin with thousands of holders).
   - Verify: the next three ticks of each of slots 3, 6, 9 log no `pinnacle-wmc-drift-arm` row, and the per-slot drift count from the query above falls to ~0 for each slot after its tick. Revert: re-apply the current body (from `pg_proc.prosrc` above, or the `20261204145649` migration file). Commit the migration file with the version `apply_migration` records.
   - Why not shipped tonight: full-body `CREATE OR REPLACE` of a wmc writer at the shared :37/:38 minute, from a session that cannot run the DB-invariant suite on its own copy; nothing is written wrong while it waits.

## Failed / blocked / reverted
None. Mount-dependent steps (lock, FREEZE file on the laptop, stranded sweep) skipped as scoped above.
