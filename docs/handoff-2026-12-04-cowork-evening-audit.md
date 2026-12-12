# RPC Cowork evening pass + estate audit — 2026-12-04 (6:45 PM PT →)

**Verdict: GREEN · 4 user-facing fixes + 1 DB monitoring fix shipped (one push) · audit of skills, artifacts, pipelines and scheduled tasks done · 9 items need Trevor (none urgent; the oldest is the Dune credit plan, due before 12-13 5 PM PT).**

> ⚠ Scope: scheduled-task edits were refused for **this cloud session** ("Cowork Scheduled Task Write"). Trevor's own sessions, and a Cowork session linked to his laptop, can make them. Everything else here was pushed from the cloud clone (repo attached with `add_repo`, `git push --dry-run` exit 0). **Commit and apply as usual.**

Trevor's asks (7:01 and 7:03 PM PT): audit skills, artifacts, pipelines and scheduled tasks for cohesion and fit with RPC's goals; full QA of every collection and the new-user path; security, marketing and SEO best practice.

## Shipped

| what | where | verified | revert |
|---|---|---|---|
| Set trackers: 100 % only when every piece is owned, 0 % only when none (389 / 390 read "100 %", green, on Trevor's Top Shot tracker) | `completionPercent()` in `lib/set-completion-tier.ts`; all 7 set routes + `TeamSeriesChecklists` | 135 set-route tests green; planted plain-rounding defect reds 4 | `git revert` "set trackers: …" |
| A set missing pieces never costs `$0.00` to finish (WNBA Base Set 129 / 136 read `$0.00`) | `/api/sets`, `/api/ufc-set-progress`, `/api/allday-set-progress` | new case; planted defect reds | same commit |
| `/teams/nba/trail-blazers`, `/teams/nba/76ers` 404 → 308 to the hub | `resolveFranchiseHubLongSlug` (unique whole-word tail only; "sox" stays 404) | 3 tests, 2 planted defects red | `git revert` "franchise hub: …" |
| Home "BUILD YOURS — FREE" and pricing "CREATE FREE ACCOUNT" opened the **sign-in** head | `components/HomePageMarketing.tsx` → `?intent=signup` | guard test, reds on the old file | `git revert` "home page: …" |
| Cadence watch re-armed on `analytics-smoke`, `drain-fmv-cold-tail`, `evm-transfers-ingest` (live, logging every run, but parked on reasons no longer true) | `20261205031622` | rows active, `detect_stalled_pipelines()` `[]` | UPDATE in the migration header |
| Pacing rules in the nightly-pass and surface-QA skills | `docs/cowork-skills/*` + bundles | bundle guard 11/11 | `git revert` "skills: …" |

Pacing: previous production deploy 5:23 PM PT; this pass made one code push; statement-timeout kills since 6:45 PM PT: 0.

## Audit — what I found

### Scheduled tasks (22 enabled, 9 disabled)
1. **Dune credits will be over-asked 12-13 → 12-16.** The plan is 4,000 credits a cycle (used 4,000 / 4,000 now; reset 12-13 5 PM PT). Six one-shot tasks spend from it: #190 transfer hop (12-13 5 PM; it also **un-pauses the global `dune_budget_state`**, the switch the 12-15 census task says is yours), pack reveals for the Sold tab and UFC Aptos wallet links (**both 12-14 10:23 AM, same minute, no spend cap**), Top Collector census (12-15, needs ≥ 1,500 left), #264 last Moment (12-15, ≤ 50), MFL / Ballerz (12-16, leaves 1,000). In launch order the first two can use the cycle before the census runs. Recommended order: Sold-tab pack reveals → census (Golazos first) → #264 → UFC Aptos → MFL / Ballerz → #190 hop (its last query cost 1,647 credits). Give each a cap, and stagger the 10:23 AM pair. I tried to move UFC Aptos to 1:23 PM PT; the change was refused for this session.
2. **Two tasks have no connectors**, so they can do almost nothing: `trig_01QMH8kL4Dh54amwLD3ELQzi` (12-05 5:17 AM watches) and `trig_01DzxkaZxPVF1kfRTZ3yAXDL` (12-09 paired FMV + watchdog). Attach Supabase in claude.ai → Scheduled tasks. The 12-05 task's first check already passed tonight: the data-integrity run at 4:13 PM PT read 0 stored image hosts outside the CSP across 482,029 URLs.
3. **Weekly health check (Mon 12:30 AM) will raise two false flags on 12-07.** The DB line is "flag past ~64 GB" and the DB is 64.1 GB. The `net` line is "a finding past ~4 GB" and `net._http_response` is 4.3 GB, of which only ~1.5 GB is live rows (16,307 × ~92 KB). The rest is TOAST space the 6 h ttl recycles. The "+2 %/day" watch from the 12-04 overnight handoff is this sawtooth, not growth: 64.9 GB at 1 AM, 64.1 GB at 7 PM. Re-base both lines.
4. **Stale fact in the dependency digest prompt:** it says `flowty_archive` was dropped on 06-10. That schema still exists (4.2 GB, deliberate; the weekly health prompt was corrected on 11-20).
5. **Pacing rules are missing from the deep audit (12-15, page-sweep subagent D) and surface QA prompts.** Both skills now carry them. Add one line to each prompt: "Follow docs/reference/autonomous-tasks.md → Pacing rules."
6. **Model drift:** 9 recurring tasks are pinned to `claude-opus-4-8` (strategy review, memory consolidation, ecosystem watch, pending signups, dependency digest, data-quality sweep, weekly health report and check, monitor duplicate). The rest use `claude-opus-5-5`. Only you can change a task's model.
7. **The 12-07 atlas-ownership-stage task will likely stall.** It deletes a row through `apply_migration`, and a headless session's DELETE is held for confirmation (tooling-gotchas, 10-02/10-03). Run it attended, or let it report and stop.
8. **Roster drift:** the monitor validates 13 dashboards; the surface-QA prompt lists 11 ("known as of 10-20").
9. **Clutter:** 9 disabled tasks (old deep-audit, hygiene and monitor duplicates, replaced connectorless tasks, fired reminders). They are safe to delete.

### Skills
- **6 installed RPC skills are behind the repo:** `rpc-artifact-ops`, `rpc-cron-ops`, `rpc-data` (7 → 9 collections), `rpc-migration` (missing rule 13: trigger DDL on a hot table locks every reader), `rpc-surface-qa` (references too) and `rpc-nightly-autonomous-pass` (pacing). One-click bundles were sent in chat; the sources are `docs/cowork-skills/<name>.skill`. 5 are identical (`rpc-audit-drain`, `rpc-edge-fn-deploy`, `rpc-fmv-audit`, `rpc-handoff`, `rpc-insights-qa`).
- `flow-storage-fix` exists only as the installed skill. That is right: it lists collectors' wallet addresses and the repo is public.

### Artifacts
- All 13 roster dashboards reference only live objects (82 distinct tables, views and functions checked in one statement; 0 missing).
- **Retire candidates:** "RPC Pack Board" (09-24; not in the roster; no repo source; says "seven collections"); "RPC Rewards Console" (the points programme is off by your 10-04 decision); "Candy Chain Two Onboarding" (a launch checklist; Candy has been live since 09-08). Deleting them needs your confirmation.

### Pipelines
- `detect_stalled_pipelines()` `[]`, `check_pgcron_recent_failures()` empty, `check_zero_yield_lanes()` 0 offenders (480 inspected), security invariants 4 × `[]`, R118 0, trust 1 breach (Origins Box / Case recipe, by design).
- Fixed: the 3 unwatched live lanes above. Still parked, and still running by design: `pack-index-mints` (paused, handoff item 6) and `ufc-enrichment-drain` (GHA-only, nothing to drain).

### User-facing errors still open (7 days, Vercel)
- `get_wallet_collection_snapshot` past 20 s: 19 events / 14 users, clustered in DB-busy minutes (8 of them 4:03–4:06 AM PT 12-04, when the sentinel read "db saturated"). #228 closed this as an accepted residual on 11-23; your 11-04 rule is "we want no errors". The lever is the 4 AM PT pile-up (jobs 73 / 303 / 719 / 946 start within 3 minutes), not the function (mean 0.5 s). **Re-derived 8:00 PM PT — the pile-up is NOT structural:** over 7 days of `cron.job_run_details`, the 4 AM PT hour failed 30 runs and 26 of them were `job startup timeout` on 12-04 alone (worker-slot exhaustion, one morning); every other 4 AM hour had at most 1 failure. 11-29 and 11-30 show the same one-off shape at 2 AM PT. Jobs 73/303 ran 329 s / 274 s that morning against a 7-day p50 of 36 s / 1 s. So moving schedules would treat a symptom that recurs about once a week; the open question is what saturated the box at ~3:57 AM PT 12-04 (no restart, postmaster up since 09-20).
- Decorative entity panels: `get_set_activity` 14 / 7 d, `get_player_top_sales` 12 / 7 d (before today's prune), `get_team_squeeze` 8. This is #266, and the decision (a / b / c) is yours. `get_set_activity` reruns in 0.5 s.

### QA (anonymous, 390 px, at most 2 pages in flight)
- 45 pages across every collection, insights, hubs, help, trades and giveaways, plus 9 binder / sets / analytics / share pages on your wallet. 0 overflow, 0 broken images, 0 error copy, 0 stuck spinners. Plus 40 random sitemap URLs: all 200 with no error copy. Defects found: the two set-tracker bugs, the nickname 404s and the sign-up CTA framing, all fixed above.
- The new-user path renders: home → create account (`?intent=signup` head) → magic link → `/help/new-to-collecting`. A signed-in run needs `RPC_QA_EMAIL` / `RPC_QA_PASSWORD` for `scripts/qa/qa-session.mjs`, which are not set in a cloud session.

### Security, SEO, marketing
- Headers: HSTS (2 y, preload), CSP, `X-Frame-Options: DENY`, nosniff, a strict referrer policy and a permissions policy. `script-src 'unsafe-inline'` is the Next.js trade-off; a nonce CSP would make every page dynamic and cost ISR, so it is not recommended pre-revenue.
- SEO: home, edition, player hub, insights board, franchise hub and set pages each carry a self-canonical, `index, follow`, JSON-LD, og:image and a branded title. The sitemap index has 9 shards. Edition URLs are `%3A`-encoded the same way in the sitemap and the canonical.
- Marketing: outreach stays held by the accuracy gate (#66). Week 4 is read Mon 12-07 5:25 AM PT by `trig_01QqtQFuJLBVEwKjbjkVZDYK`. The digest still needs your CAN-SPAM postal address. The login tagline "Flow + Solana" is a deliberate, guarded claim (`published-flip-cannot-widen-the-site-wide-chain-claim`), so it was left alone.

## Queued for Trevor / Claude Code

1. **[P2, Trevor, 0 nights] Dune plan for 12-13 → 12-16** (audit item 1): pick the order, cap each task, and stagger the two 10:23 AM tasks.
2. **[P2, Trevor, 0 nights] Attach Supabase to `trig_01QMH8kL4Dh54amwLD3ELQzi` and `trig_01DzxkaZxPVF1kfRTZ3yAXDL`.**
3. **[P3, Trevor, 0 nights] Re-base the weekly health check's DB and `net` lines** before Mon 12:30 AM (audit item 3).
4. **[P3, Trevor, 0 nights] Install the 6 skill bundles** (sent in chat).
5. **[P3, Trevor, 0 nights] Prompt touch-ups:** add pacing to the deep audit and surface QA, fix the `flowty_archive` fact in the dependency digest, align models.
6. **[P3, Trevor, 0 nights] Retire 3 artifacts** (Pack Board, Rewards Console, Candy onboarding) and delete the 9 disabled tasks, if you agree.
7. **[P3, Trevor, 0 nights] #266:** pick (a) leave, (b) a failed decorative panel keeps the stale page, or (c) per-entity snapshots. Today's counts are above.
8. **[P3, Claude Code, 0 nights] Saturation at ~3:57 AM PT 12-04 (re-scoped 8:00 PM PT):** NOT a schedule pile-up (see Health above) — 26 `job startup timeout`s in one hour on one day. Find what took the worker slots (pg_stat_statements / Supabase logs for 11:50–12:10Z 12-04) before moving any job. This is what timed out collection snapshots for real users.
9. **[watch] Tomorrow's 5:17 AM and 8 AM reads** carry on as planned (the 12-04 focus steer).

## Later this evening (8:00 PM PT)

- **Shipped:** Pins / Cards / Moments by collection on the market-cap tile footnote, the Moments | Packs toggle (market, sniper, binder) and the overview's unmatched-sales line. The live sweep found "burned Moments" on the Pinnacle, Panini and Candy overviews and a "MOMENTS" tab on Panini's and Candy's market pages. The cross-collection market-cap copy now says "burned copies". New guard `__tests__/pack-sub-nav-names-the-collections-unit.test.ts`.
- **QA sweep:** 42 collection pages (7 collections × overview, market, packs, sets, sniper, analytics) plus 24 site pages, rendered DOM. No NaN / undefined / error states; every public page has a title, description and canonical; gated pages are `noindex`. `/login?intent=signup` opens the create-account form.
- **Checked and already fixed:** `rpc-weekly-topshot-realign` (failed 12-02 on the generated `duration_ms` column; body fixed since) and `rpc-pack-pulls-id-neighbours` (timed out 11-29 → 12-01; green since 12-02).
- **Left alone (cosmetic):** the UFC sniper can show "net −$0.00 after 5% fee" on a $0.09 listing.

## Saturday 12-05 morning (attended, ~9:00–9:35 AM PT)

**Shipped (DB, three migrations, each with a DB-invariant pin that fails on the old body):**

| what | migration | measured | revert |
|---|---|---|---|
| Pinnacle drift arm (overnight queue item 7): reads its slot's drifted ids once, writes 50-row chunks, each in its own subtransaction, no chunk after 75 s; a kill keeps earlier chunks | `20261205170447` | not the proposed 100-row cap: the slot read alone is 4,132 blocks / 2.4 s cold, so a row cap could not shorten it | re-apply the function from `20261204145649` (its CREATE OR REPLACE only) |
| `wmc-metadata-selfheal` (monitor filing 12-05 8:10 AM): same shape, 100-row chunks under 80 s | `20261205170759` | killed at 120 s on 12-04 and 12-05 with 0 written, backlog 140 → 508; read is 1.8 s; run by hand: **507 healed in 4.3 s** | re-apply from `20261110004700` |
| Candy edition pages: `candy_edition_confirmed_floor` computes the one edition's floor instead of reading a view that builds the whole Candy tier-median per call | `20261205171902` | Vercel's top error group (4 market_bundle timeouts, one 3:06 AM crawler burst); bundle **32,536 → 3,731 buffers, 131 → 26 ms**; equal to the view on all 2,139 Candy floors | re-apply from `20261021062127` |

Both inbox filings carry a ✅ RESOLVED section. CI green on `main` (`5749576`); one red commit in between (`34c24ea`) was my ledger heading stamped 10:20 AM at 9:20 AM PT, fixed in the next commit.

**Checked, nothing to do:** a Panini player market-cap tile past 8 s at 8:17 AM PT (10 ms now; no refresh ran that minute; degraded honestly). `/api/profile/hero-moment` (mean 358 ms, 1 timeout/day). The two heaviest pg_stat_statements lanes (`backfill_topshot_historical_pack_ev`, `refresh_atlas_pack_ev`) are 6 s / 11 s median over the last 7 days: their totals are pre-September history.

**Not doable here:** the Helius dashboard read (queue item 1). Your Chrome is not signed in to Helius, and signing in is yours.

**Watch:** `wmc-metadata-selfheal` at 2:31 AM PT 12-06 (`ok`, `extra.left`); `pinnacle-wmc-drift-arm` `ok=false` rows for 7 days (expect 0); `[edition] market_bundle` in Vercel errors.

## Saturday 12-05 afternoon (attended, ~2:45–3:05 PM PT) — closing the thread

- **The 9:05 AM drift-arm fix did not hold.** The daytime monitor filed a kill at 11:38 AM PT with `rows_found` NULL: the slot READ ran out the clock after arm A, at :37/:38, the hour's two busiest minutes. **Fixed `20261205224900`:** the drift arm is its own function, `derive_pinnacle_wmc_drift_slot()`, on its own pg_cron job (jobid 976, `55 * * * *`, the quietest minute). First run at 2:55 PM PT: 3.2 s, slot 22 healed to 0 drifted (slot 23, not yet run, still 21). Revert in the migration header.
- **`/api/packs/chase`** logged `[object Object]` for a PostgREST error; it now logs `errorLogDetail(err)`.
- **Out of this thread:** the focus steer "added 2026-12-05 ~3:00 PM PT" tells the 3-hourly monitor and the nightly pass what each 12-05 change should read and what not to re-file, and the one-time scheduled task **`trig_01LpoS3wDMn6HvW9bWhcUyLt` "RPC: verdict on the 12-05 DB fixes (12-12)"** (Sat 12-12 1:17 PM PT, cloud, Supabase attached) writes the 7-day verdict. No scheduled task fires into this thread.
- Lesson recorded: docs/reference/cron-and-schedulers.md, end of the `derive_pinnacle_wmc_from_catalog` case.
- ↳ **Verdict 12-12 (1:23 PM PT, scheduled task, read-only; 12-05 3 PM PT → now; pipeline_runs for 12-09 → now, pipeline_runs_daily before that):** **drift slot HOLDS** — job 976 166 runs / 0 failed (p50 6.0 s, max 42 s), 0 `pinnacle-wmc-drift-arm` rows since the fix (the function logs only a kill or a budget cut, so 0 kills and 0 cuts; the last rows are the 3 pre-fix kills of 12-05); today 910 rows drift across 20 of 24 slots (max 95), 870 of them `mint_count`, and the slots run in the last hours read 0, so it is re-accumulation between daily passes, not growth (oddity to watch: 40 rows in slot 3 differ only by a trailing space, catalog `"Angus "` rewritten 1:37 AM PT 12-12 — check they do not re-drift after the 7:55 PM PT slot-3 pass). **`wmc-metadata-selfheal` HOLDS** — 7 of 7 nights ok (12-06 → 12-12 rows 9 / 13,495 / 606 / 6,699 / 5,731 / 20,000 / 6,029, 7–80 s); 12-11 was a budget cut (`left` 24,528) cleared the next night (`left` 0). **Candy market_bundle HOLDS** — 6 `[edition] market_bundle` timeouts since, all Top Shot (1) or All Day (5), 0 on /candy-mlb; a no-floor Candy edition bundle reads 3,767 buffers / 249 ms cold. **:37 `pinnacle-wmc-render-id` HOLDS** — 74 hourly rows since 12-09 12:37 PM PT, 0 ok=false (12-10 24/24, 12-11 24/24, 12-12 18/18).

## Queued for Trevor / Claude Code (still open when this thread was archived, 12-05 ~3:05 PM PT)

1. **[P2, Trevor, 1 night] Read the Helius dashboard** (allowance, usage, reset day). Every Candy census, wallet and editions read still answers 429. Your Chrome is not signed in to Helius, so no session can read it for you.
2. **[P2, Trevor, 1 night] Dune plan for 12-13 → 12-16** (audit item 1 above): order, a cap per task, stagger the two 10:23 AM tasks.
3. **[P3, Trevor, 1 night] Attach Supabase to `trig_01QMH8kL4Dh54amwLD3ELQzi` and `trig_01DzxkaZxPVF1kfRTZ3yAXDL`.**
4. **[P3, Trevor, 1 night] Re-base the weekly health check's DB and `net` thresholds** before Mon 12-07 12:30 AM PT.
5. **[P3, Trevor, 1 night] Prompt touch-ups, 3 artifact retirements, 9 disabled tasks, #266 decision** (audit items 4–9 above).
6. **[P3, Claude Code, 0 nights] Error-log sweep:** 38 files under app/ log `err instanceof Error ? err.message : String(err)`. A PostgREST error is a plain object, so any of them can log `[object Object]`. Replace with `errorLogDetail(err)` from `lib/api-error.ts` (log line only; responses stay `apiErrorResponse`), and add a ratchet so the expression does not come back.
7. **[P3, Claude Code, 0 nights] Saturation at ~3:57 AM PT 12-04** (item 8 above): still unexplained; read Supabase logs for that window before moving any job.

