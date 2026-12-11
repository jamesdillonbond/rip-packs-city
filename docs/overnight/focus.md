# Focus — 2026-08-17, steers appended through 2026-09-05 (accuracy-gate phase; the June studio-platform program is HISTORY)

⚠ **This file was 54 days stale until 2026-08-17** (it was still the 2026-06-24 studio-platform post-ship watch). That is not merely untidy: three of its steers had gone **actively wrong**, and a night pass following them would have been misdirected. The obsolete steers are listed at the bottom under "RETIRED STEERS" with the reason each died, so nobody re-adds them from an old copy. The June program's detail is **not lost** — it lives in `docs/overnight/ledger.md` and `docs/handoff-2026-06-24-studio-platform-gql-deep-history.md`.

**Rewrite rule for whoever edits this next: a focus file STEERS the next night, it is not an archive.** If a section is describing something that shipped more than ~a week ago and is not still a live trap, move it to the ledger and delete it here. A stale steer is worse than no steer.

## STEER — added 2026-12-11 ~1:26 PM PT (Cowork cloud, night-audit thread 12-10 8:22 PM → 12-11, archived after this; Trevor: "Make sure any scheduled tasks live outside this thread") — the scheduled tasks changed today; what reads what

1. **The mount lock and the stranded-output sweep are RETIRED** (12-11; Trevor: "Do all 10"). The nightly pass, daytime monitor, context hygiene and monthly deep audit work only in the cloud clone and read `docs/FREEZE.md` there. A run that still looks for `docs/overnight/.lock` or a laptop folder is reading an old prompt: file it. Record: `docs/reference/autonomous-tasks.md` → "Push route for scheduled tasks", 12-11 note; the inventory table is under "Scheduled-task inventory".
2. **Eight recurring tasks are new cloud tasks as of 12-11** (weekly health check, weekly health report, data quality sweep, flow ecosystem watch, dependency digest, pending signups watch, monthly strategy review, monthly memory consolidation). Their first runs are read by three standalone one-time tasks (Sat 12-12 10:07 AM, Wed 12-16 1:37 PM, Sat Jan 2 10:17 AM PT), which write "First-run read" lines into that note and delete an old disabled copy only when its replacement ran cleanly. **Do not re-verify them from the night pass, and do not file "flow watch / health report / data quality output missing from main" before its first cloud run** (health report Mon 12-14, data quality Tue 12-15, flow watch Wed 12-16).
3. **The dependency digest drops nothing now.** A DROP INDEX candidate in its report is a list for an attended session.
4. **Pack History names a pack read still under way** (code, 12-11; `lib/packs/pack-sync-state.ts`). `pack-sync-notice-shown` in `usage_events` counts it: read it in the next activity review beside the new members' second page. Do not add polling to that page (the history read is heavy; the Refresh chip is the lever). A wallet already read shows a quieter "Checking this wallet for new packs…" line on any visit more than an hour after its last check: that is by design, not a stuck sync (the longest read measured was 71 minutes, for 2,589 packs).
5. **Dated reads owed by this thread each have a standalone task; nothing waits on the thread:** 5:01 PM PT 12-11 (the evening spell, the haircut leg order at 2:35 PM, job 818), 8:47 PM PT 12-11 (`candy-editions-ingest` without the re-fetch), 10:07 AM PT 12-12 (also the 4:33 AM resync leg timing, item 17 below), 12-13 (Candy prune proof and tier median), 12-18 (first-alert card). Still read by the night pass from the steers below: job 633 at :04 (revert rule to 12-18), startup timeouts at :07 (to 12-24), job 994 daily.
6. **Open and not scheduled:** Fast Break's canonical and link-preview card when the page launches (`docs/strategy/features/insights-and-seo.md`, "Left, with the numbers"); the first-run tour and the empty dashboard were not walked as a brand-new member (it needs a new account; 4 of 6 new members closed the tour at step 1).

## STEER — added 2026-12-11 ~8:10 AM PT, extended ~8:30 AM PT (Cowork cloud, night audit continued; Trevor: "Keep going and do it all", then "Work through anything still open") — what shipped this morning; what to read, and what not to re-file

1. **Candy market reads a stored board** (`mv_candy_market_board`, job 994 hourly at :31; route falls back to the view when `mv_candy_market_board_stamp` is over 90 minutes old). Read once a day: `cron.job_run_details` for jobid 994 (0 failures, runs under ~30 s). If it fails, do NOT patch the route: it has already fallen back. **Do not re-file "Candy market 503 on first read"** unless a visitor's request (not a sweep) logs `candy fetch err` after 12-11 8 AM PT.
2. **The "# Listed" count has a stored copy too** (`mv_candy_listing_floor`, migration `20261211161348`, same refresh, same stamp). Only the market route reads it; the edition page's floor still reads the view on purpose (an hour-old floor on an edition page is a different decision).
3. **First-alert card shows in session one** (Trevor's decision; reverses 11-10). The 12-18 read is its own scheduled task. **Do not restore the wait** on a quiet week; the read decides.
4. **`/share/<wallet>` has a loading boundary.** Never add `redirect()` or `notFound()` to that segment's page (they would answer 200). Its head waits 2.5 s for the snapshot, then answers without it.
5. **Pinnacle pin pages name `/api/og/edition?collection=disney-pinnacle&slug=<render_id>`.** If a pin card renders without art, the cause is the render cache (`pinnacle_render_cache`), not the tag.
6. **`reconcile_wmc_metadata_from_editions` locks with SKIP LOCKED** (`20261211161348`). It deadlocked with the per-wallet `backfill_wmc_metadata_from_editions` 4 times in 72 h. Falsifier: any `deadlock detected` on job 456 after 12-11 8:15 AM PT (query in the ledger entry). If the PER-WALLET fill starts failing with deadlocks instead, the other party is a third writer: read the Postgres log for the pair before touching either function.
7. **`espn-athlete-bio` writes one idle row a day** (`20261211161617`). `extra.idle = true` with NULL counts is healthy; `ok = false` on that row means a lookup is unanswered and no longer requested.
8. **The "?" beside the binder's Collection value answers in place** (code, 12-11). Do not add a caption under that number: Trevor's 11-24 rule is one number, no subtext; the answer is hidden until asked.
9. **Left alone on purpose:** `pg_net.ttl` stays at 6 hours. About 60 functions read `net._http_response`, several on a later tick than the one that dispatched; a shorter ttl would drop responses for any lane whose collect runs later than the new ttl, and that failure is silent. The table gives its space back every night (5.4 GB at 1 AM, 1.9 GB by 6:41 AM).
11. **The two "counts that went down" in the 12-11 overnight handoff are explained; do NOT file a second day of decline.**
    - *All Day HIGH+MEDIUM −120:* 116 editions went MEDIUM → LOW at the 12-10 9:35 PM recompute, and 73 of them had sales leave the 30-day window in the three days before (they now average 2.5 sales in 30 days). All Day's busiest days of that window were 11-10, 11-11 and 11-12 (625 / 869 / 859 sales against ~440 on the days around them), so those sales are ageing out on 12-10, 12-11 and 12-12. **Expect MEDIUM to fall again on 12-11 and 12-12** and to stop after; 100 editions also went LOW → MEDIUM in the same window. A defect would look different: MEDIUM → NO_DATA, or a drop on a day whose 30-days-ago had ordinary sales.
    - *Candy editions −18:* the daily alias dedupe (18 aliases added 6:08 AM PT 12-10, 18 alias editions deleted at 6:22 AM). 10 the day before. Read `candy-edition-key-aliases.aliases_added` against the next `candy-alias-editions-retired.deleted`.
12. **`candy-alias-editions-retired` counts are now rows that are gone** (`20261211175119`). `referenced > 0` with a table in `extra.referenced_by` is the thing to read; `alias_editions_left` should sit at 0 between dedupes.
13. **`candy-orphan-one-of-one-editions`: 13 candidates, 13 referenced since 4:22 AM PT 12-11 is by design** (thirteen 1/1 Bat Cowl cards left a wallet in a complete walk; each has one inactive listing row; the function counts a NO ACTION reference and never forces it). Not a finding unless the count grows by hundreds in one walk whose `complete` is not true.
14. **Per-table sizes, recorded once so the next pass can diff (12-11 9:45 AM PT, MB):** panini_card_serials 15,806 · wallet_moments_cache 10,924 · pack_rips 2,551 · net._http_response 2,310 · topshot_atlas_market_events 1,580 · moment_acquisitions 1,241 · checkpoint_nft_meta 1,097 · pack_ev_history 925 · panini_sales 741 · panini_fmv_ask_cap_shadow 596 · moments 566 · topshot_moment_id_editions 555 · pack_purchases 479 · allday_pack_pull 453 · topshot_pack_sales_history 438. Database 66,178 MB (68,723 at 11 PM 12-10; `net._http_response` was 5,445 MB at 1 AM and gives its space back overnight). Partitioned parents (sales, fmv_snapshots) are not in this list.
16. **UFC price-withdrawal rule after a full weekly re-price: PASS, read 12-11 10:00 AM PT; the watch is closed.** 625 editions, 552 priced, 73 without a price, 29 `_silent` now. No `_silent` edition has a live single ask or a market sale in 365 days; no priced edition lacks both; every edition's newest snapshot is from 12-05 or later (so each has been re-priced since the rule shipped). One edition regained a price since 12-04, through a new live single ask; one became silent. The listings lane was reporting (last checked 9:11 AM PT). Re-open only if a priced edition is found with neither.
17. **`wmc-fmv-stuck-resync` now logs `extra.ms_by_collection`** (`20261211180007`). On the 4:33 AM PT 12-12 row, read it before anything else about that job: it replaces the three-morning watch in the monitor's 12-11 8:05 AM filing. One leg with most of the time is the finding; the fix is that leg's read, not the 600 s cap.
18. **`candy-editions-ingest` no longer re-fetches cards it already has** (code, 12-11; `lib/candy/seen-unchanged.ts`). An unhydrated card whose stored row names its current owner and a complete edition is marked seen, not fetched. First runs: 5:10 PM and 8:10 PM PT 12-11; a one-time task reads them at 8:47 PM PT. HOLDS if `extra.hydrated_reused` is in the hundreds, `hydrated_fetched` + `unhydrated_skipped` falls to a handful, `serials_distinct` stays within ~50 of 52,572, and the count of `ball24:` editions stays at its 12-11 value (in the ledger entry). DOES NOT HOLD if `serials_distinct` falls by ~266 (reused cards not counted) or a new `ball24:` edition appears without a thumbnail (an unhydrated card reached the normaliser): revert the commit.
19. **Recurring scheduled tasks:** read 12-11 10:25 AM PT (inbox `2026-12-11T1822Z`); Trevor said "Do all 10" and all ten findings were carried out the same day. See the newer steer above this block.

## STEER — added 2026-12-10 ~11:00 PM PT (Cowork cloud, night audit pass; Trevor: "work autonomously for the next 10ish hours… Fix any issues you encounter") — five ships to read, and what not to re-file

Handoff: `docs/handoff-2026-12-10-cowork-night-audit-pass.md`. Each ship has a ledger entry with its revert.

1. **pg_cron jobs 982 / 960 / 235 are off minute :07** (`20261211042953`). No `job startup timeout` at any :07 tick read that night. Falsifier, to 12-24: two or more startup-timeout episodes at :07 means the pile-up was not the cause; revert with the three commands in the 8:30 PM PT ledger entry.
2. **Job 633 runs at :04** (`20261211051627`). First 4:04 AM PT run (12-11): 57 s, succeeded, against 98 to 104 s and two kills at 4:29 AM. 90 s or more on 3 of the next 7 mornings: revert (`SELECT cron.alter_job(633, schedule := '29 */3 * * *');`).
3. **The All Day wallet walk awaits through `atlas_await_owner_page`** (`20261211052601` + the code commit). Before: `studio_ok` on 88.7 to 98.9 % of `wallet-backfill-allday` runs by day (12-07 → 12-10); runs with 1,000+ custody Moments averaged 16.6 to 27.8 s. A full day under 85 % `studio_ok`: revert the code commit. ⚠ **Corrected 12-11 5:40 AM PT:** the database does the same work per page either way (about 12 ms; measured on 40 pages), so the saving is transfer to Vercel only, and the first large pass was not faster (429 ms per 100 Moments against 307 to 349). The Fri 12-11 5:01 PM PT read (steer below, item 4) should NOT expect the spell to move because of this change; inbox `2026-12-11T0600Z` carries the correction and points at the pg_net writes instead.
4. **`apply-fmv-haircut` runs Top Shot before Panini** from the same commit. This is the cause behind item 3 of the steer below: on 12-10 Panini's leg (0 rows examined) timed out ahead of Top Shot and the deadline skipped it. On 12-11 at 2:35 PM PT `nba_top_shot` should show a duration and rows examined. **Since 12-11 6:54 AM PT the route also asks `edition_fmv_current` first:** `panini_blockchain` should appear with `not_applicable: "no thin row with a floor price"`, `ok=true` and a sub-second duration, because Panini records no floor price on any thin row and the RPC could never examine one there. ⚠ `not_applicable` is not the deadline's `skipped`; a Panini leg that actually RUNS means the precheck read failed or timed out (it fails open), which is worth a look but is not an error.
5. **`sign-out-click` is a new usage event** (the account panel's Sign Out, now the quiet button). Count it in the next activity review; one member was signed out 17 seconds into a first sign-in on 12-07.
- **Pacing, learned 12-10:** pg_cron job 546 (`rpc-portfolio-snapshot-primary`) runs daily at 11:01 PM PT and took 247 s on 12-07 and 300 s on 12-10. A code deploy went live one minute into the second. Keep unattended code pushes out of 10:55–11:10 PM PT.
- **`scripts/demand-read.sql` changed 12-10:** a link-opened wallet look-up counts only if the browser did anything else (a crawler was 33 of 70). Compare script against script; the 12-06 doc's "34 (12)" for 11-29..12-05 was hand-corrected and is comparable.
- **Do not re-file:** `/mfl` showing "Couldn't load… Try again" once in a 206-page sweep (clean on the second run); "clipped control" flags on pack names in the phone sweep (an ellipsis, by design); "Unknown" market cap on Candy entity pages (the honest state); the Candy Market 503 on a cold sweep read (handoff item 8; act on a visitor's error only); the read-only status GETs on five admin / cron routes (handoff item 9).
- **Decided 12-10 night, Trevor's to re-open:** the first-alert card's 12-hour wait, the Wallet FMV explainer, and a link to `/insights/account-value` from edition pages are proposals in the Project doc `claude/activity-onboarding-concierge-review-2026-12-10.md`. None was shipped.

## STEER — added 2026-12-10 ~8:15 PM PT (Cowork cloud, 12-09 evening → 12-10 thread, archived after this; Trevor: "Ensure any scheduled tasks live outside this thread") — five reads owed on Fri 12-11, and what not to re-file

Standalone task **`trig_016YJ8pFzfrdR8ELL9SM863v`** (Fri 12-11 5:01 PM PT, fresh session, Supabase attached) carries all five. If the ledger or `docs/handoff-2026-12-09-cowork-evening-autonomous-pass.md` shows no "12-11 read" by the first pass after 7 PM PT on 12-11, do them from here. Table with expected values and reverts: that handoff, section "Before archive".

1. **4:45–5:27 AM PT, `seed-wallet-refresh` with the wider dispatch spread (`64b03f8`, `MAX_PAUSE_MS` 120 s).** Cohorts of 16–22 wallets should take 4+ min from `started_at` to completion; the 4:45–5:27 PM PT cohorts (~60 wallets) 8–9 min. ⛔ A heartbeat row with no completion is a `maxDuration` (800 s) kill — revert the constant to `20_000` and say so.
2. **6:48 AM PT, pg_cron job 818** at its new slot: succeeded in about 60 s.
3. **2:35 PM PT, `apply-fmv-haircut`:** did the Top Shot and UFC legs run? (12-10: 6 of 9 legs; 2 Top Shot editions / $235.50 were waiting.)
4. **5:01–5:35 PM PT, the read diff inside the full pass** (query in `docs/reference/cron-and-schedulers.md`, last section). 12-10: 2,000–3,000 blocks/s at 4–8 ms, 12–31 IO waiters; controls 7,281 blocks/s at 0.59 ms (5:40 PM) and 2,795 at 1.11 ms (8:00 PM).
5. **`candy-editions-ingest` 5:10 PM and 8:10 PM PT:** `extra.hydrate_retried` / `hydrate_recovered` / `hydrate_fail_reasons`, and `extra.duration_ms` staying under ~700,000 (652,000 on the first run with the retry; the limit is 800 s).
- **Do not re-file:** any pg_cron job timing out between 4:45 and 5:35 PM PT (or 4:45–5:30 AM PT) — one cause, the seeded-wallet pass, inbox `2026-12-11T0106Z`. `golazos-match-results` and `espn-search-crosswalk` logging one row a day with `extra.idle = true` (finished lanes; that row IS the heartbeat). `/api/fmv` answering `error: "No current price"` for about 1,600 editions (their latest snapshot records no price; that is the fix, not a fault). The home page price card showing only Top Shot editions (scoped on purpose, 12-10).
- **Decided 12-10, do not re-open without new data:** `v_topshot_parallel_premiums` rewrite (−3 % buffers, not shipped); Top Movers traded-first reorder (−11 %, not shipped; the lever is a price-as-of table, handoff item 17); All Day `lock_checked_at` daily stamps stay daily unless the 12-11 attribution names them; job 913 runs to its 90 s budget by design.

## STEER — added 2026-12-09 ~11:10 PM PT (Cowork cloud, autonomous pass; Trevor: "work autonomously for the next 8 hours … fix any issues you encounter") — three ships to read, and what not to re-file

1. **Candy card asks judged on the chain (`34cdbbf`, deployed 10:55 PM PT 12-09).** Read the first `candy-collections-market` (from 11:47 PM PT) and `candy-listings-indexer` (from 1:35 AM PT) rows: `extra.card_asks_chain_retired` should total about **69** across the two lanes on the first runs, then sit near 0; `card_asks_chain_errors` 0. A run with `card_asks_chain_errors` > 0 wrote its asks exactly as before (fail-open by design) — file it only if it repeats. ⛔ Do NOT re-file "69 active Magic Eden card asks held outside the escrow" — that is what this ship retires.
2. **Panini collector walk (`8bc4230`)** only changes once the laptop runner's checkout pulls main. Then `panini-collector-walk` `extra.timing.collections[].loads = 2` should fall from ~43 % to the first-collection rate (~2 %). If it does not fall after a pull, read the runner log for `collected_data` before changing any wait.
3. **`player-stats-sync`** retries an idempotent stat chunk on a network error only; `chunk: fetch failed` with `chunks_ok < chunks` should stop.
- **Do not re-file:** job 452 `rpc-topshot-parallel-seed` returning `queue_full` every tick since 11-30 (the 11-30 held-parallels seed keeps the queue above its cap by design; Top Shot roadmap, 12-09 ~11:05 PM PT read). The Candy Market cold first read (`[/api/market] candy fetch err: … read exceeded 8000ms`) — 3 in 24 h, all probes; a lever is recorded in `docs/handoff-2026-12-09-cowork-evening-autonomous-pass.md`, act only on a visitor's.

## STEER — added 2026-12-06 ~12:10 PM PT (Cowork cloud, Pinnacle audit second pass; Trevor: "Don't leave anything unresolved") — two Pinnacle reads owed, and what not to re-file

2. **Do not re-file "the Pinnacle Sniper is empty".** Since 12-06 it lists price drops: listings 10 %+ under the MEDIAN of the pin's own sales in the last 30 days (`get_pinnacle_recent_sales_medians`, HIGH / MEDIUM pins with 3+ sales). A dozen rows is a normal board; zero on a quiet day is a real answer and the empty state says what is compared. ⛔ Never swap the median for `fmv_wap_usd` (an average one outlier sale moves; it published a $1 ask as "76 % under").
3. The `_askcap` falsifier read is already scheduled (`RPC: Pinnacle askcap + wallet-backfill deadline falsifiers (12-09)`); nothing to do before it.

## STEER — added 2026-12-05 ~3:00 PM PT (Claude Code cloud, 12-04 evening → 12-05 thread, archived after this; Trevor: "make sure any scheduled tasks live outside this thread") — four DB changes of 12-05, what each should read and what not to re-file

1. **Pinnacle drift arm is now its OWN pg_cron job: jobid 976 `rpc-pinnacle-wmc-drift-slot`, `55 * * * *`** (`20261205224900`), calling `derive_pinnacle_wmc_drift_slot()`. `derive_pinnacle_wmc_from_catalog()` (the :37 route) runs the underived arm only. Do NOT re-file the 11:38 AM PT 12-05 kill (slot 19, `rows_found` NULL): it was the last one inside the :37 call. **Expect:** `pipeline_runs` `pinnacle-wmc-drift-arm` `ok=false` rows = 0 from 12-05 3:00 PM PT on (a budget cut logs `ok=true` with `extra.left` > 0 and is fine). If a kill shows up at :55 with `rows_found` NULL, the slot READ is slow even on the quietest minute: measure it (EXPLAIN ANALYZE BUFFERS on the slot read at :55) before any change — do not move the minute again on a guess. `pinnacle_render_floor_stale_hours` should stay far under its breach (30).
2. **`wmc-metadata-selfheal` (jobid 726, 2:31 AM PT) writes in 100-row chunks under an 80 s budget** (`20261205170759`). First real-caller run 12-06 2:31 AM PT. **Expect** `ok=true`, `rows_written` about one day of new fillable rows (tens to a few hundred), `extra.left` 0. `ok=true` with `left` > 0 is a slow night, not a failure; `ok=false` with a statement-timeout error is a regression to file.
3. **Candy edition pages' floor is computed per edition** (`20261205171902`, `candy_edition_confirmed_floor`; the `candy_listing_floor` view is unchanged and fmv-recalc still reads it). **Expect** no new `[edition] market_bundle … statement timeout` Vercel errors on `/candy-mlb/edition/*`. If the Candy floor rule ever changes, change it in BOTH the view and the function: the pin `supabase/tests/candy_edition_confirmed_floor.sql` compares them.
4. A verdict task `RPC: verdict on the 12-05 DB fixes (12-12)` runs once on Sat 12-12 and writes the 7-day read; the monitor needs to file only a failure before then.

## STEER — added 2026-12-04 ~5:25 PM PT (Claude Code cloud; Trevor: "keep going") — Helius is refusing every Candy read: what to read on 12-05, and what not to re-file

Since 11:57 AM PT 12-04 the provider answers `HTTP 429: max usage reached` to every DAS call but about one an hour. Two changes shipped the same afternoon in `lib/candy/collections-census.ts`: a 24 h re-walk floor (another session, `c19024c32`) and a stop after two collections in a row are refused (this thread). Nothing in the repo can end the refusal; item 5 of the 12-04 handoff queue is Trevor's.

1. **While it is still refused**, a `candy-collections-census` row reads `ok=false`, its error starts `DAS answered HTTP 429 for 2 collections in a row; run stopped, N due collection(s) not asked`, and `extra.collections_touched` is 3 or fewer (it was 393 on every refused run before). If a refused run still shows about 393 touched after 6 PM PT 12-04, the stop is not working: read `lib/candy/collections-census.ts` `PROVIDER_REFUSAL_STOP_AFTER`.
2. **When it comes back**, expect ONE full lap first (all 393 collections carry an error from the refusals, and a collection with a walk start set is always retried), then `extra.skipped_fresh` above 0 on most runs and about 1,900 to 2,000 `pages` a day (it was 3,300 to 4,500). If pages a day are still above about 2,500 after two full days, the floor is not holding.
3. **Do not re-file these while the refusal lasts; they have this one cause:** `candy-editions-ingest` failing at 5:10 PM and 8:10 PM PT (the 5:10 PM run on 12-04 did: refused on its first call, 172 ms), Candy holdings for the five registry sets ageing, a Candy wallet search showing the note "Couldn't finish reading this wallet live from Solana", and any Candy trust arm that measures holdings age. The Candy listings and offers lanes do not call this provider. The sales indexers call it only for a sale whose card is not in holdings yet (`getAsset`; `asset_fetches` was 0 on every 12-04 afternoon run), and a sale they cannot resolve is parked and retried, never dropped. All of them were ok at 5:00 PM PT.
4. **Do not add retries or raise the census budget.** Each refused call is one more against the same allowance.
5. **The arithmetic behind the floor is a model, not a reading of the account.** The census made 93,363 DAS pages from 11-08 to the first refusal. If a page costs 10 credits that is 934,000, and `candy-editions-ingest` (58 pages a run, twice a day) adds about 30,000: 964,000 before any wallet read, against a round one million. Nobody has read the plan's real allowance, cost per call or reset day. When Trevor has, redo this sum with the real numbers before changing the floor.

## STEER — added 2026-12-04 ~11:00 AM PT (Claude Code cloud, 12-04 overnight→morning thread, archived after this; Trevor: "ensure that all scheduled tasks live outside this thread") — eight reads owed on 12-05, one from Fri 12-11, and pacing rules that now bind you

- ⏱ **Pacing rules bind every unattended pass from tonight:** `docs/reference/autonomous-tasks.md` → "Pacing rules for any unattended session". One code push an hour, no page sweep within 30 minutes of a deploy, read the kill count before each push. Measured 12-04: every deploy empties the page cache (14 of 14 pages HIT before, MISS after).
- 📅 **12-05, first pass after 5 AM PT, READ-ONLY — standalone task `trig_01QMH8kL4Dh54amwLD3ELQzi` (5:17 AM PT, fresh session) carries the full prompt. ⚠ It was saved WITHOUT connectors** (`create_trigger`: "the connectors parameter is not available for this organization"), so without Supabase it can only read item 1 and render the page in item 7. **Trevor: attach Supabase to it in claude.ai → Scheduled tasks.** If the ledger shows no "12-04 watches" read by the first monitor pass after 8 AM PT on 12-05, do them from here:
  1. Stored-image-host check, first daily run: GitHub Actions `ops-monitor.yml` job `data-integrity` (10:41 PM PT 12-04) log → `stats.stored_media_hosts_outside_policy` 0 and `stats.stored_media_values_inspected` near 493,000. `null` = the census missed its 6 s bound; two nulls in a row = precompute it by pg_cron.
  2. `wmc-metadata-selfheal` 2:31 AM PT run: ok? (killed at 120 s on 12-04, first failure in 10 days; a second in a row is worth a filing).
  3. `wmc-fmv-stuck-resync` 4:33 AM PT run, first by the real caller since it went per-collection (`20261204145611`): ok and far under 600 s.
  4. `candy-wmc-fmv-resync` since 12-04 8:18 AM PT: every run ok, `extra.mode = 'targeted+slice'`; has any run had `slice_updated` above 0?
  5. `pinnacle-wmc-render-id` hourly ticks ok, and failed `pinnacle-wmc-drift-arm` runs. **Decided 12-04: do not chunk the drift arm unless that pipeline logs more than 2 failures in 7 days** (since `20261204145649` a kill there costs one slot for 24 h and is recorded; 4 of 4 ticks ok and 0 drift-arm failures by 10:37 AM PT 12-04).
  6. `ufc-aptos-identity-link` `extra.candidates_read_attempts`: steady 3–4 → an attended session applies `ALTER FUNCTION public.get_ufc_identity_link_candidates(integer) SET statement_timeout = '110s'`; steady 1 → leave it.
  7. UFC price withdrawal (`20261204184349` + `20261204184705`): after the 10:45 PM PT `rpc-ultimate-fmv-recalc-v1` run, the newest snapshots for `STIPE-MIOCIC-UFC-241-KO-TKO-1` and `AMANDA-NUNES-UFC-232-KO-TKO-10` are NULL / `NO_DATA` / `…_silent`; UFC `edition_fmv_current` near 72 without a price and 552 priced; no priced UFC edition lacks both a live single ask and a `sales_market` sale in 365 days. Render `/ufc-strike/edition/STIPE-MIOCIC-UFC-241-KO-TKO-1`: Current FMV "—", and the Market Cap tile no longer says "≤ $6,300 on minted supply" (it did at 10:50 AM PT 12-04, from a cache refreshed every 2 h).
  8. Statement-timeout kills 11 PM–5 AM PT against the two nights before: just the three numbers.
- 📅 **From Fri 12-11, READ-ONLY — the UFC rule after a full weekly re-price.** Both UFC writers re-price an edition when its newest snapshot is over 7 days old. PASS: every current `_silent` row still has no live single ask and no `sales_market` sale in 365 days; every priced UFC edition has one or the other; report how many editions regained a price since 12-04 and why (new ask or new sale). FAIL either way → file it; the revert is in `20261204184349`'s header.
- **Decided in that thread, do not re-open without new data:** Insider Signals stay off for Golazos (403 sales in 90 days, 0 concentration-buy candidates) and Pinnacle (0 rows in `sales`; a pin is not an `editions` row), on for UFC (`lib/insider/detector-collections.ts` has the numbers and the re-open condition). Pinnacle gets no "under recent sales" deals comparison (#203 stands). Golazos Sniper and Overview stay on their own rules: the Sniper panel compares an ask with its tier median and shows no FMV. The one `pinnacle_editions` row holding placeholder text as `thumbnail_url` is left: its only reader keeps http values.

## STEER — added 2026-12-02 9:33 PM PT (Claude Code, laptop) — seed the Origins Box / Case recipes once their inner packs exist

- 📦 **Origins Box 8967 + Origins Case 8968 have no EV, and the trust arm `topshot_container_missing_recipe_count` reads 2 (breach 1).** They can't be seeded yet: only the Origins Collector Pack (8966) exists. No Box Topper, Case Topper or Premium Pack dist is on Atlas or in `pack_distributions`. Each pass, check `pack_distributions` (Top Shot, `first_seen_at` ≥ 12-02) for them. When they appear, follow `docs/runbooks/topshot-box-case-drop-day.md`. From the descriptions: Box Topper = 1 Moment; Case Topper + 8 Premium = 9 Moments. ⛔ Never a partial recipe (it would publish an understated EV). Detail: inbox `2026-12-03T0504Z`.

## STEER — added 2026-12-02 ~6:00 PM PT (Cowork cloud, 12-02 evening autonomous pass; Trevor: "work autonomously for the next 12 hours") — one falsifier read owed from Wed 12-09, one prompt to re-sign before 01-01

- 📅 **From Wed 12-09 — Pinnacle `_askcap` falsifier (`20261203013410`, ledger 12-02 5:45 PM PT), READ-ONLY.** Score `pinnacle_sales` sold after 2026-12-03 01:35 UTC against `pinnacle_fmv_history` (price in force ≥ 1 day before the sale) — the same query as the ship (Project doc `claude/handoff-2026-12-02-cowork-evening-pass.md` has it). Compare published vs the uncapped counterfactual is no longer possible from history alone (capped rows store the ask), so compare against the 12-02 pre-ship baseline: HIGH within ±25 % ≥ 80 and MEDIUM ≥ 81 holds the ship; clearly worse on HIGH or MEDIUM → revert (DROP TRIGGER + FUNCTION, header). Ledger the read either way.
- 📝 **Before 01-01 11 AM PT — re-sign the monthly strategy review prompt.** The repo copy (`docs/scheduled-tasks/rpc-monthly-strategy-review.prompt.md`) now reads `get_rpc_traction_activity()` first and the snapshot's `funnel_*_nonbot` / `engaged_sessions_*`; the live task `trig_01J7M3Qv6XoiB3u8kvQWhdJB` is laptop-bound, so its prompt only changes from a laptop-linked Cowork session (`update_trigger`, then approve). Until then it reads `get_rpc_traction_snapshot()`, whose signups are now correct (accounts, not the frozen waitlist) — so the risk is only that it quotes raw crawler-inflated funnel counts.
- **Closed in that pass, do not re-open:** sign-in → account completion is NOT broken (27 accounts in 30 d, all confirmed; 56 link requests from 40 browsers) — the 12-01 "0 signups" came from the snapshot's waitlist source, fixed `20261203012715`; Golazos 0 sales 11-24 → 12-02 is a real lull (0 on-chain `Golazos.Withdraw` over ~894k blocks; control hour 82 = 82 sales); Panini Collection tab 8 s → 25 s read budget (`bba17e5`).

## STEER — added 2026-12-02 5:28 PM PT (Claude Code cloud, 12-02 overnight→day autonomous thread, archived after this; Trevor: "ensure any scheduled tasks live outside of this thread") — one dated read owed Wed 12-09

- 📅 **Wed 12-09 (standalone task `trig_01DzxkaZxPVF1kfRTZ3yAXDL`, 1:37 PM PT, fresh session) — ⚠ saved WITHOUT connectors** (`create_trigger`: "the connectors parameter is not available for this organization"); it stops in one line if Supabase is missing. **Trevor: attach Supabase to it in claude.ai → Scheduled tasks.** If the ledger shows no "12-09 read" by the 12-10 night pass, run it from here: (A) `scripts/fmv-paired-read.sql` for `nfl_all_day` and `nba_top_shot` — R125 reopens only if a tier is > 3 pts below naive two weeks running, judged on the ≥ $1 band and WAPE (All Day's < $1 band is tick noise; Top Shot ≥ $1 naive edged HIGH/MEDIUM both weeks to 12-02, rule not fired; live freshness is fine — do not pull a recalc-cadence lever); (B) one week of `gha-schedule-watchdog` since 3:08 AM PT 12-02 (`20261202083832`, 7 h window over the repo-wide `gha-schedule-heartbeat`): every `stalled` stretch must coincide with ≥ 7 h of NO scheduled workflow in the Actions API; plus the latest Scheduler liveness run (36 h sub-daily bound). Write the results under the nfl-all-day / nba-top-shot R125 lines and the cron-and-schedulers.md "RE-DERIVED 2026-12-02" paragraph.
- **Closed in-thread, do not re-open:** watchdog falsifier PASS (delivering since 3:08 AM PT 12-02); Scheduler liveness + Clock sweep green (dispatched 5:55 AM PT); Fast Break year literal; Dependabot ws ×2 closed. **cross-spawn 7.1.2 was REVERTED** (it broke `.npmrc` `min-release-age=7` — npm 10 ignores it); `trig_01SfwqMivZ4CGKcSm2stcKLA` (12-05, connectors attached) bumps it with npm 11. #266 throw option RETRACTED (first renders would get Next's bare 500). candy-wallet-refresh MEDIUM dispositioned (census covers truncated wallets).
- **Still Trevor's:** GitHub delivers each scheduled workflow ~3×/day, so lanes whose ONLY caller is a GHA schedule run ~3×/day whatever their cron says (`ufc-enrichment-drain`, nothing to drain; `ownership-onchain-walk`, daily by design). Moving any of them off GHA needs INGEST_SECRET_TOKEN in cron-job.org or Supabase Vault — a secrets call. ✅ **Cleaned up 12-02 ~5:50 PM PT:** `pinnacle-owner-discovery` (the one GHA-only lane with a real cost — a Deposit backfill that would have taken years at GitHub's rate) moved to pg_cron job 975 via the Vault gate (no secret left the DB; `20261203014606`). The rest stay on GitHub deliberately (runner-bound Node scripts, INGEST-token Vercel routes, lanes with another primary caller). **Unschedule job 975 when its runs go ok=false at the access-node floor (~mid-Dec).**

## STEER — added 2026-11-30 ~7:25 PM PT (Claude Code cloud, 11-30 autonomous sentinel/IO thread, archived after this; Trevor: "Make sure any scheduled tasks live outside this thread") — both dated reads DONE in-thread (PASS); nothing owed

Scheduled tasks created from that thread could not carry connectors (create_trigger: "connectors parameter is not available for this organization"), so a standalone task would have fired with no Supabase/Vercel and stopped. Both reads live HERE instead; the thread-bound reminders were deleted.

- ✅ **DONE 9:45 PM PT 11-30 — PASS (do not re-run):** 0 deal-board timeouts 7:05–9:43 PM PT (baseline ~18 per 3 h), `panini-boards` snapshot refreshed 9:22 PM, plan = Nested Loop + per-edition Index Only Scan (partly cold 6.3 s / 12k reads vs 23 s / 49k before). Original item: **Panini deal board (after 7:05 PM PT 11-30), READ-ONLY:** migration `20261201030021` rewrote `panini_deal_board_all` (per-edition serial probe, `OFFSET 0` load-bearing). PASS = Vercel group "[panini-more-boards] panini_deal_board_all / panini_deal_board: canceling statement due to statement timeout" ~0 since 7:05 PM PT 11-30 (baseline 12 + 6 per 3 h), `public_board_snapshots` 'panini-boards' refreshed about hourly, and `EXPLAIN` of the board query (ledger 11-30 ~7:05 PM PT) shows a Nested Loop with a per-edition Index Only Scan, NOT a Hash Join over `idx_panini_serials_listed_edition_cover`. FAIL → record the plan before changing anything.
- ✅ **DONE — PASS (verified by the overnight follow-up, ledger 12-01 2:37 AM PT; re-confirmed 6:15 AM PT; do not re-run):** job 968 succeeded 2:23 AM PT in 136.5 s (built 5,615,449, wrote 184,022, ok); max gap between distinct job starts 2:20–2:32 AM = 60 s (was 100–231 s on 11-29/11-30); 0 startup timeouts, 0 failed. Original item: **2:23 AM PT pg_cron freeze (12-01), READ-ONLY:** job 968 `rpc-topshot-moment-id-editions` (cron_heavy, one-statement command, `20261130151849`) succeeded ~90–240 s; no gap > ~75 s in the distinct job start times 10:22–10:30 UTC; 0 `job startup timeout`. FAIL on privileges → revert per that migration's header. Background: database.md "a `SET …; SELECT …` pg_cron command CAN FREEZE THE WHOLE SCHEDULER".
- **Closed in that thread, do not re-open:** `ipfs-media: another gateway answered first` → known-issues **#265** (accepted; not reproducible on Node 24 + Next 16.4.5 + the real gateways in a Vercel Sandbox — the emitter is Vercel's runtime). The three All Day wallets stranded by `empty_scan_custody_unread` (`0xa0f6264c7cb917aa`, `0x97d0a92270d82a74`, `0x2aabd10b0d999a6f`) were re-walked 7:14 PM PT: custody read ok, genuinely empty.
- **Open, Trevor's call (not a night-pass item):** known-issues **#266** (an ISR entity page caches a degraded panel for 10 min). Observation only: `atlas_pack_market_tick` still abandons a pass by AGE (60 min) — the 12:06 PM nfl pass was dropped ~3 min from completing; revisit only if All Day's Atlas book goes > 2 h stale again while Studio is down (Studio pack GraphQL HTTP 530 since ~10:55 AM PT 11-30, Atlas carries every collection).

## STEER — added 2026-11-30 6:12 AM PT (Claude Code, laptop) — thp-leg-panini phase 2 due ~Tue 12-08 (attended only)

- Phase 1 is live (`20261130140819`): trigger-maintained `raw_has_sale_price` / `raw_has_sale_time` on `panini_card_serials`. Nothing reads them yet, so both Panini trust metrics are unchanged.
- **Do not** build the covering index or swap the view in a night pass. The CIC needs the role-timeout pg_cron recipe and the view swap resets reloptions. Runbook with step order, verification and revert: `docs/proposals/panini-serials-raw-sale-flags-phase2.sql`. Filing: inbox `2026-11-29T0130Z`.
- **If you touch Panini ingest before then:** do not disable triggers on that table (`session_replication_role=replica`, or a trigger-less COPY). Rows written that way stay NULL, and the phase-2 leg will then report 999 (unknown) for both arms.

## ⏬ Older steers rolled to [focus-archive-2026-H2.md](focus-archive-2026-H2.md): 2026-09-14 and earlier on 2026-09-24; 2026-09-18 → 2026-09-20 on 2026-10-03; 2026-10-03 → 2026-10-15 on 2026-10-24; 2026-10-17 → 2026-10-20 on 2026-10-28; 2026-10-23 → 2026-10-31 on 2026-11-08; 2026-11-01 → 2026-11-16 on 2026-11-24; 2026-11-17 → 2026-11-29 on 2026-12-08. The persistent sections below (do-not-re-flag, inbox append-only, STANDING, sentinel queue, DECIDED, RETIRED STEERS) were kept.

## STEER — do NOT re-flag these (current)

- **`check_zero_yield_lanes()` flagging `pinnacle-pack-openers` / `pinnacle-metadata-backfill` is BENIGN-INTERMITTENT, not a stall** (dispositioned 2026-10-17). Both write only on Disney Pinnacle pack-opens, which are bursty (a 6-day zero gap 10-03→10-08 self-resolved with a 10-09 burst). Every tick ok=true, 0 gql/write errors. ⛔ Do NOT add a zero-yield suppression (it would blind the 09-12 "ok-while-queues-silent" failure class). Re-open ONLY on ok=false / write_errors / gql_errors, or upstream pack-opens resuming (enqueued/windows_done > 0) with attributed staying 0.
- ✅ **2026-10-04 ~7:13 AM PT: `v_rpc_trust_health` reads 0 breaches** (re-derive before quoting). `public_board_slow_count` cleared once the 4:28 AM PT sweep was clean; its 4 slow readings were the 11:28 PM PT sweep under Flowty load. The three Panini boards that timed out the `panini-boards` snapshot got indexes (`20261004123243`, `…124114`, `…124411`), and the snapshot rebuilt at 5:52 AM PT. The line below is the PRIOR state, kept for history.
- **The three standing trust breaches are all known-class.** `panini_sale_price_capture_dry_days` (an arm that is **crying wolf** — it counts dry days on a field deliberately abandoned and replaced on 08-08, while the replacement works at ~22%; the fix is to RE-POINT the arm, not to chase the capture), `unmapped_resolution_backlog_max` (AllDay permanent floor — its own text says do NOT raise `breach_at`) [⏹ **STALE 2026-10-17 ~6:55 PM PT:** the arm is gone from `rpc_trust_health_precompute`, and All Day has **0** open `unmapped_sales` (#160 drained 10-11). The 1,080 open rows are UFC 1,054 (closed market), Top Shot 19 and Golazos 7], `public_board_slow_count` (saturation collateral; **do not characterize its direction from fewer than several days** — it has been called both "climbing" and "oscillating down" on ~1-day windows and both were fair).
- **Sentry issues titled `smoke check could not run: …` are the honest-degradation path WORKING**, not security failures. Verify against the live invariant (`check_public_security_invariants()`, `check_anon_write_surface()`) before treating one as a breach.
- **`rpc-topshot-pack-opens-history` returning `done: true` ~96×/day is a DELIBERATE STANDBY.** It looks like a dead cron on every instrument. Do not unschedule it.
- **SERIAL-FMV-MULT-CRON — BY DESIGN.** `serial_fmv_multipliers` and `serial_fmv_power_model` refresh **weekly** via pg_cron. Staleness ≤7d is expected; do not re-queue as an escalating cron-silent item.

## ⚠ DO NOT ARCHIVE `docs/overnight/inbox/` FILES (measured 2026-08-17 — a queued action that would have broken things)

The `inbox/` convention says files are "archived to `inbox/archive/` after draining", and the 08-17 handoff had ~40 Aug 9–14 files queued to archive "once push is restored". **Do not run that.** Those files have become **permanent citation targets**: they are referenced by exact path from `CLAUDE.md` (4), `docs/overnight/ledger.md` (many), a dozen handoffs, the roadmap, `docs/sessions/2026-08.md`, **four committed `supabase/migrations/*.sql` files**, and **`lib/analytics/rpc-with-retry.ts:268`** (live product source). Moving them breaks every one of those, and migrations are immutable history that must not be edited to chase a path.

Evidence this has already bitten: `inbox/archive/2026-08-10T0515Z-…md` cites `inbox/2026-08-09T1941Z.md` — an already-archived file pointing at a still-live inbox path.

**The convention and the citation practice are in conflict, and the citations win.** Treat `inbox/` as append-only. If the directory's size becomes a real problem, the fix is a redirect/stub or an index — not a `git mv`. ⚠ **THIS IS ENFORCED: `__tests__/inbox-is-append-only-since-the-rule.test.ts` bans any filing dated on or after the rule from sitting in `archive/`.** ⛔ **And the 2026-08-24 night-pass handoff queued the OPPOSITE** — *"a push-capable pass should archive resolved items"*, calling ~200 live filings *"the accrued cost of the long NO-PUSH streak"*. **They are not debt; they are the intended steady state.** A push-capable pass tried it on 2026-08-24 and the guard stopped it. **Retire a filing by annotating it in place with a ✅ RESOLVED section — never by moving it.**

## STANDING (added 2026-06-22 — do NOT drop on the next focus rewrite) — pg_cron failure check

Every monitor + night-pass health sweep, also run `SELECT * FROM check_pgcron_recent_failures();` — this surfaces the pg_cron-internal failure class that `detect_stalled_pipelines()` CANNOT see (it watches `pipeline_runs`, not `cron.job_run_details`). Empty array = all pg_cron healthy. A listed job is a real finding **only if its `last_run` is AFTER the relevant same-day fix landed**; a failure timestamp that predates a fix is a STALE pre-fix run that clears on the job's next tick — do NOT alarm on it. A genuinely-recent pg_cron failure = HIGH-PRIORITY inbox candidate. (Also permanent in both task SKILL.md health-sweep sections; this note is belt-and-suspenders.)

## SENTINEL DECISION-QUEUE (2026-08-17 PT) — dispositions, so nobody re-derives these

The queue's own warning was that **re-derivation is this project's recurring cost**, and three of its five
items had already been measured elsewhere. Current state:

- ✅ **Item 5 (`pinnacle-nft-resolver`, ~900 null-edition rows) is CLOSED — it is the 08-15 catalog gap.**
  `pinnacle_sales.edition_id` FKs to `pinnacle_editions` (551 rows); the editions live only in
  `pinnacle_catalog` (2,561). Re-measured 08-18T0112Z: `distinct_editions=161 · in_editions=0 ·
  in_catalog=161`, up from 114 on 08-15 (**+41 % in three days**). Filed:
  `inbox/2026-08-18T0112Z-pinnacle-null-edition-pool-is-the-catalog-gap-…md`.
  ⛔ **Do NOT "park the unresolvable rows"** — they are not permanently unresolvable, and parking them
  hides a widening gap. ⚠ The resolver's `failed: 0` means it **never reaches** these rows (946 of 954
  have `resolution_attempts = 0`), not that it declines them gracefully.
- ⏸ **Item 1 (pack-EV `fmv_current` JOIN) — mechanism CONFIRMED, still correctly unshipped.** Fully
  measured already in `inbox/2026-08-16T1829Z-fmv-current-does-not-push-down-through-distinct-on.md`
  (~3,100× — 335 buffers vs 1,046,192). ⚠ **The queue framed this as one coordinated migration because
  "the function is pinned AND two of three are unmeasured". Those two facts are DECOUPLED — verified
  08-18 — and splitting them makes the expensive half shippable on its own:**

  | function | pinned? | measured? |
  |---|---|---|
  | `compute_pack_ev_per_edition_weighted` | **YES** — `supabase/tests/compute_pack_ev_per_edition_weighted.sql`, PINS entry at `__tests__/db-invariants-drift-guard.test.ts:170` | **YES** — jobid 71's callee, confirmed by the timeout CONTEXT; ~100 min/week of `cron_heavy` for zero rows |
  | `compute_pack_ev_from_pool` | no pin file | no |
  | `compute_pack_ev_from_pool_tier_weighted` | no pin file | no |

  So the **pinned one is the measured one**, and it is the one actually burning the budget. It can ship
  alone (migration + pin `.sql` + repoint the PINS migration name); the two unpinned ones need
  measurement but **no pin work**, and must not gate it. ⛔ Never `CREATE OR REPLACE VIEW fmv_current`
  (resets `security_invoker`); fix the CALLERS via a lateral accessor. Measure in a quiet window —
  during a saturation spell no timing is interpretable.
- 🔑 **Item 2 (`wallet-username-resolver`) is OPERATOR-ONLY — it is not pg_cron.** Caller enumerated
  08-18: absent from `vercel.json` (36 crons), pg_cron (94 jobs), GHA and in-repo fetches. It is
  **cron-job.org**, firing `POST /api/cron/resolve-wallet-usernames` 2×/hour. Trevor chose lever (a),
  cut the cadence → **every 3 h**. Sizing: 72.3 % of runs fail, and the failures still pay the full
  21-day `sales` scan before `wallet_usernames_unresolved`'s `statement_timeout=60s` kills them, for
  ~31 usernames/day. ⚠ Cadence only — **do not narrow the 21-day window** (breaks the 14-day retry).
- 🔍 **Item 3's lever is NOT the index alone.** The cost is in `aggregate_saved_wallet_stats`, whose
  `top_tier` **correlated subquery re-scans `wallet_moments_cache` once per `collection_id`**, and no
  index carries `tier` (confirmed: 14 indexes, none include it; `idx_wmc_cohort_cover` is now **464 MB**,
  not 458). Fold the subquery into the existing `GROUP BY` before considering a wider index — a fold
  costs no write amplification on a 98 %-non-HOT table.

⚠ **Measurement hygiene, learned the hard way 08-18:** the Supabase MCP 60 s cap abandons the RESULT, not
the query — a "timed out" EXPLAIN keeps running (seen at 86 s) and retrying it stacks copies onto the
saturation being measured. Take a positive control first (`count(*) FILTER (WHERE wait_event_type='IO')`
over `pg_stat_activity`); if most active sessions are in IO wait, **every duration that hour is
uninterpretable** — compare Buffers, never wall time.

## STANDING — read the three daily instrument LOGS, not their badges (added 2026-08-22)

Three credentialed detectors run daily and are the only things that can see their rot classes:
`edge-fn-drift` (06:40Z) · `db-pin-staleness` (07:20Z) · `migration-parity` (07:40Z). **Measured 2026-08-22:
edge-fn-drift red 14 consecutive runs, db-pin-staleness red 13, migration-parity 14/14 green — and BOTH red
ones are LOUDLY CORRECT, not broken.** 25 edge functions are not running `main`; 6 of 187 DB pins no longer
match live. Details: known-issues **#23**, **#24**.

⚠ **Nothing surfaces them (#25).** The sentinel — the thing actually read — has no GitHub Actions arm, so a
correct detector can stay red indefinitely and nobody notices. Until that is fixed, **reading these three
logs is a MANUAL step in any health sweep**, and CLAUDE.md's rule applies literally: *check the LOG, not the
badge* — a permanently-red instrument and a broken one look identical.

✅ **#24 is RESOLVED as of 2026-08-22 — all six pins re-pinned, assertions reviewed, not merely repointed.**
The warning that stood here (repointing without reviewing the assertions converts a working alarm into a
silent green) was honoured: every pin got its own diff, and five gained mutation-tested assertions for the
behaviour that had drifted. ⚠ **VERIFY, do not assume:** the 07:20Z `db-pin-staleness` run should now report
**187 clean, 0 needing attention** — its first green since 2026-08-03. If it names a pin instead, read WHICH
before reopening. 🚨 **IT DID NAME PINS — this prediction was FALSIFIED on 08-23 and the reason is durable;
see the 2026-08-23 STEER above.** Closure is a moment, not a state: a same-day rewrite of a pinned function
re-opens the instrument within hours. Recipe + what the six taught: [database.md](../reference/database.md).

⚠ **#23 and #25 remain OPEN and are operator-blocked.** 25 edge functions are still not running `main`
(redeploy needs both `deno.json` in `files` AND `import_map_path`, or a stale-but-working function goes
hard-down — and the list includes off-limits `compute-*-pack-ev` / `ingest-*`). Nothing still reads the
daily detectors; that fix is a sentinel arm keyed on a failure STREAK, blocked on putting a GitHub token
with `actions: read` into Vercel env.

## DECIDED 2026-08-22 — two open decisions closed, so nobody re-opens them

- ✅ **pg_cron jobid 70 / the `cron_heavy` privilege question: do NOT grant, no grant is needed.**
  `postgres` IS a member of `cron_heavy`, and `cron_heavy` already holds EXECUTE on `cron.schedule` and
  `cron.unschedule` — only `cron.alter_job` is missing, and `cron.schedule` upserts on
  `(jobname, username)`, so rescheduling under the job's own role updates it in place. Granting
  `alter_job` would widen a privilege to buy a capability the role already has by another door.
  ⚠ **The blocker is the HARNESS, not the database** — the Claude Code auto-mode classifier denies
  `SET ROLE`. The two-line self-checking recipe (and what to do if it returns a jobid other than 70) is
  in **known-issues item 19**, which has been corrected: its old "NO session-reachable role can
  reschedule" headline was **REFUTED**. **Transferable:** *"the sandbox could not do it" is not evidence
  that the DATABASE forbids it* — that conflation turned a two-line fix into a privilege-grant proposal.
- ✅ **The FMV-confidence accuracy meter: the destination is a NIGHTLY MATERIALISED TALLY**, not a
  cheaper in-band query. Rationale in §7 of
  `inbox/2026-08-22T1745Z-the-headline-accuracy-metric-is-unreadable-20h-a-day-…md`. The short form: a
  3.3× cheaper query still runs in-band and can still be killed in a spell — it lowers the odds without
  removing the dependency; and **a GATE metric needs a SERIES, which the in-band rewrite does not
  provide at all**. ⚠ **The lateral rewrite is NOT the alternative — it is the tally's WRITER**, so the
  23:10Z measurement (`trig_01H3p6o5iB7yyjLVzrbbviaA`) keeps its full value and has been repointed at
  that question. ⚠ **The tie check is now BLOCKING**: a tally is computed once and read all day, so an
  arbitrary tie-break is frozen into the published number. ⚠ **New third state for the redesign:
  STALE** — a stored tally that silently ages is worse than a query that loudly times out, because a
  timeout is falsifiable. Nothing has shipped: no table, no writer, no migration.

## RETIRED STEERS — these were in this file and are now WRONG; do not re-add

- ⛔ **"TS on-chain unmapped spike — do NOT skip/retire this class."** `topshot-flowty-unmapped-drain` was **deliberately RETIRED 2026-08-16** (schedule removed from `vercel.json`, verified absent) because its queue reached **0 open** and proving emptiness cost a full backlog scan on ~73 ticks/day. The old steer now argues against a decision that was correctly made.
- ⛔ **"evm-transfers-ingest Base-429 — benign, don't chase."** That cron was **disabled 2026-08-02** as pure waste (`evm_nft_transfers` holds ZERO rows; absent from `vercel.json`, GHA and pg_cron). There is nothing left to not-chase.
- ⛔ **"`unmapped_resolution_backlog_max` self-clears <100 in ~1–2 days."** It did not. It is **291** and is now understood as an AllDay **permanent-class floor**, continuously replenished. Do not wait for it to clear and do not raise its threshold.
- **The whole 2026-06-24 studio-platform post-ship watch** (3 backfill routes, the watchlist follow-ups, the TS dead-media tail, the spork-proxy correction, the UFC studio resolver) — all shipped and long since folded into `CLAUDE.md` + the ledger. Kept out of this file to stop it decaying into an archive again.
