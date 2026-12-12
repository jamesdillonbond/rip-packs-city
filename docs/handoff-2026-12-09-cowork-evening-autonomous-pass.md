# Cowork autonomous pass — Wed 2026-12-09 9:08 PM PT → Thu 12-10 (Trevor: "work autonomously for the next 8 hours … fix any issues you encounter")

**GREEN · 14 shipped (Panini collector walk, Candy card asks on chain, stats-sync chunk retry, wallet-backfill phase timings; 12-10: Golazos idle row, seeded-stats gate, UFC Hype bar, Candy ingest metadata retry, lapsed cadence exemption retired, ESPN search idle row, seed-wallet-refresh dispatch spread, job 818 slot, no-price snapshots not $0, home price card samples Top Shot) · oldest routed: Move a direct-read board to the snapshot ladder when board-census names it (Claude Code, standing rule) 6 nights.**

> ⚠ Environment note, scoped to **this cloud session**: push worked from the cloud clone after `add_repo` (dry-run exit 0); no laptop folders were connected, so the mount lock / FREEZE file / stranded-output sweep were skipped (`docs/FREEZE.md` absent on origin). The Supabase MCP returned `Bad Gateway` for ~10 minutes around 10:05 PM PT while the site and the REST API answered normally from outside; it recovered on its own. Trevor's machine and Claude Code push normally. Nothing here is a fact about the repo.

## Health at start (9:09 PM PT)

- Trust breaches 0 · stalled pipelines 0 · zero-yield offenders 0 (502 inspected) · R118 blind 0.
- 24 h failures were transient or known: `panini-collector-walk` 9/89 (root-caused and fixed below), `refresh_wmc_fmv_changed` 24/869 over 72 h at its 30 s cap (5 PM PT IO spells; the 30-min lookback re-covers a killed tick), `candy-wallet-refresh` 6/40 (all before the 5:29 PM PT fix; 7/7 ok since), `player-stats-sync` 2/6 (fixed below), Atlas 403s at the base challenge rate.
- Vercel 24 h: 25 groups, all low count; the repeat is `get_set_activity` revalidation timeouts across 9 sets / 3 collections (IO-spell moments, already measured warm at 672 ms; 1 "degrading to empty" — under the ~5/day line).
- Client-error beacon 48 h: 0 visitor rows.
- FMV accuracy (R125, 7 d): Top Shot published ALL n 22,867, 15.8 % median error, **64.6 %** within ±25 %, ratio **1.000** (HIGH 76.2 %). All Day published ALL ratio **1.125** (HIGH 1.222, n 193) — past the 1.10 line, but 93 % of All Day sales are under $1 where this is tick noise; the R125 ≥ $1-band paired read is the scheduled task's (12-09 1:37 PM PT).
- Statement-timeout kills 9:05–10:12 PM PT: tonight 1, prior nights 3 / 0 / 0 — under the pacing stop.

## Shipped

1. **Panini collector walk — `8bc4230` (9:50 PM PT, deployed 9:54 PM PT).** Panini's collection-details page writes the cards it loaded to `sessionStorage.collected_data`; while that key exists the next collection page in the same tab never sends `userCollectedNftsV2`. Measured over 7 days: 1,123 of 2,636 recorded collection reads (43 %) waited the full 45 s and only the reload answered — 56,443 s of 69,709 s of walk time. The walk now removes that one key before each collection. Proof from the cloud (Panini answers from here): before, 1 of 6 collections then the 9-minute watchdog; after, wizwit 18/18 collections, 98/98 cards, `complete: true`, every collection on one load. **Takes effect on the laptop runner at its next pull of main** (the `.bat` runs `%USERPROFILE%\rip-packs-city`).
2. **Candy Magic Eden card asks judged on the chain — `34cdbbf` (pushed 10:56 PM PT; `dpl_CEbKDi5hofdj3bZUPvzestKi9jet` READY; CI, Smoke Tests, E2E DOM Smoke, Cadence check and board-census all green — census 46 asked / 46 ok / 0 degraded).** 69 of 2,019 active card asks were unfillable (card outside Magic Eden's escrow; 34 set their edition's published confirmed floor). Both lanes now read the chain in the same sweep: dead → not written + retired + marked; escrow → live (lifts a stale mark); unknown / failed read → unchanged. Controls: 69 dead / 5 live on the suspects, 100/100 live on random genuine asks.
3. **player-stats-sync chunk retry — same commit.** A stat-chunk upsert to our route is retried on a network error only (never HTTP, never a deadline, never the final run POST).
4. **`/api/wallet-backfill` phase timings — `extra.phase_ms` (pushed 11:56 PM PT).** A run that ends past the soft deadline now says whether the time went to the id listing, the cache read, the walk, the final flush, the post-pass metadata UPDATE, the unseen delete or the stamp. Background: the 10:23 PM PT whale run (33,379 Moments) logged `ok=true` at 309 s beside a Vercel 300 s timeout, and nothing could say which phase overran. Uses `performance.now()`, so the deadline clock is untouched. Pinned in a test; preflight 6/6.

## Post-ship watch

| change | what to read | expect |
|---|---|---|
| collector walk `8bc4230` | `panini-collector-walk` `extra.timing.collections[].loads` after the laptop pulls main | share of `loads: 2` falls from ~43 % toward ~2 %; "short in N collection(s)" failures fall |
| Candy card asks on chain | first `candy-collections-market` (11:47 PM PT) and `candy-listings-indexer` (1:35 AM PT) rows after the deploy | ✅ **Read 11:47 PM PT run:** ok, 240 s, chain errors 0, retired **0**. The 69 had already been retired and marked owner-moved at 10:36 PM PT, before the deploy. 1,122 asks across 40 collections were judged dead. Every one is an ask already inactive and marked owner-moved (12,134 such rows; 0 active rows carry a mark), which the old code also skipped, so the chain agrees with the census on all of them. Rows written 224, vs 212 on the run before. 1 ask was restored (2024 MLB All-Star ICONs: chain shows it back in escrow). ✅ **Read the indexer at 1:35 AM PT:** ok, 47 s, chain errors 0, unknown 0, 32 chain calls. Retired **167** (plus 6 by the census path = 173), not the ~0 I expected. The expectation was wrong, not the run: these are asks first seen after the 9:04 PM PT census walk, so the census rule could not retire them yet. Cross-check: for all 173, the census already puts the card in a wallet that is neither the seller nor the escrow (0 seller, 0 missing), so two independent sources agree. $1,949 of unfillable asks left the book (largest $340). 2 owner-moved marks were lifted because the chain shows the card back in escrow. Owner-moved skips fell from 2,038 to 14, because the chain now judges those asks first and counts them dead. |
| stats-sync retry | next `player-stats-sync` rows | no `chunk: fetch failed` with `chunks_ok < chunks` |
| wallet-backfill `phase_ms` | next `wallet-backfill` row over 290 s | `extra.phase_ms` present; the largest phase names the fix (queue item 12) |

## Measured and left (with the reason)

- **Candy Market cold read** (`/api/market` on Candy, default sort): the first cold call times out at the 8 s bound (503 "market_unavailable"), the second takes 3.9 s, then the CDN holds it. `candy_market_board` touches ~50k buffers warm (136 ms) because the per-row serial lookup (18k) and the full Candy `candy_fmv_current` DISTINCT ON (14k) run for all ~3,600 rows before the sort/limit. Only 3 such timeouts in 24 h, all from this session's own probes. Lever if it starts hitting visitors: read `edition_fmv_current` (hourly, so up to ~1 h behind the snapshots — a freshness trade-off, not equivalent: 35 of 3,230 rows differed at 10:20 PM PT, all by that lag) or take the serial after the limit.
- **`candy-editions-ingest` failure-rate alarm (2/5 in 3 days):** every run re-fetches the same 266 metadata-less 2024 Team Ball cards from public gateways, and a > 10 % failure share fails the run. Data impact: up to ~79 of those cards miss one ownership refresh, recovered next run. The census already has a REUSE path for exactly this, but it carries three guards (#259 split editions, #247 alias canonicals, the 1-of-1 key check); porting it means extracting a shared resolver from the census — queued below rather than risked on a working lane.
- **`/ballerz` and `/mfl` "Couldn't load":** seen once in the 10:15 PM PT sweep with no failed request recorded; not reproduced in three further loads.
- **Entity-page sweep (50 pages, 11:26 PM PT, past the 30-min post-deploy window):** 0 errors, 0 non-200, 0 horizontal overflow, 0 error copy, 0 broken images. Console 404s were upstream All Day media (`editions/149`, `editions/247`; the fallback renders) and one transient Pinnacle image that now answers. Sitemap: 11 segments 200, 20 random URLs 200 `index,follow`.
- **Top Shot parallel seeder (job 452) answers `queue_full`:** the seed state has not moved since 11-30 12:57 PM PT because the subedition queue holds 18,500 pending rows (cap 10k), all queued 12-09 ~12 PM PT by the drain seeds; the resolver clears ~40k/day. The 11-30 held-moment seed covers what this job was for. Recorded in the Top Shot roadmap; superseded, not stalled — do not re-file.
- **`refresh-insights-cache` parallel-premiums leg killed 4 times in 72 h (5:22 PM PT, then 10:07, 10:22 and 11:07 PM PT on 12-09)**, all in IO spells. The 12-10 overnight pass counted 3 of them in its 7 kills. The population is stable: 5,509 parallel editions, 3 new in 48 h. At 1:50 AM PT the default read took 67.6k buffers and 2.35 s, of which 2.1 s was IO. I measured the obvious lever, reading `edition_fmv_current` instead of the per-edition `fmv_snapshots` LATERAL: 65.2k buffers and 0.49 s. That is faster warm but saves about 3 % in buffers, because the editions self-join alone costs 28k. So it would not change what an IO spell does to it, and it is not shipped. Users were not affected: the board serves its last-good snapshot, and the longest gap was 45 min. If this starts to matter, the real lever is a stored base↔parallel pair table, so the read never re-derives the 5,509 joins.

## Queued for Trevor / Claude Code

1. **[P3, Claude Code, 6 nights] Move a direct-read board to the snapshot ladder when board-census names it.** Standing rule; none named tonight (census after `34cdbbf`: 46 / 46 ok).
2. **[watch, 6 nights] From Fri 12-11: the UFC price-withdrawal rule after a full weekly re-price.** Criteria in focus steer 12-04 ~11:00 AM PT. Not due.
3. **[watch, 4 nights] `get_set_activity` / entity-section timeouts (#266).** 24 h: 1 "degrading to empty", ~10 background revalidation timeouts across 9 sets; under the ~5/day line. The 72 h re-read is PART 2 of the 12-12 1:17 PM PT scheduled task.
4. **[watch, 4 nights] `rpc-topshot-unsold-tier-comps`.** Act only on 3+ failures in 7 evenings.
5. **[watch, Cowork, 4 nights] First Sunday prune under the Candy proof rule: Sun 12-13 2:20 AM PT.** Not due.
6. **[watch, Cowork, 4 nights] `candy-tier-median-fmv` (job 977).** A filing only after two failures in a row.
7. **[P3, Claude Code, 3 nights] What rejects with a plain object on `/nba-top-shot/collection`?** Still no visitor row (0 in 48 h).
8. **[P3, Claude Code, 1 night] Port the census REUSE path to `candy-editions-ingest`** (above). Extract the census's resolver (`readExisting` + the #259/#247/1-of-1 guards) into a shared module and call it from both; then the registry walk stops re-fetching the same 266 Team Ball cards. Gate: output-identical holdings on a dry run of the Team Ball set.
9. **[P3, any session, 1 night] Candy Market cold read** (above) — only if a visitor timeout appears in Vercel (`[/api/market] candy fetch err: … read exceeded 8000ms` from a request that is not a probe).
10. **[watch, 2 nights] Job 886 close condition (72 clean runs to 8:41 PM PT 12-11)** and job 990 parallel-on-base through 12-10.
11. **[✅ CLOSED 12-10 4:23 PM PT — shipped as item 7 below; the text that follows is the original finding] UFC "Hype" editions have no series the site can show.** UFC analytics "Volume by series" draws an "Unknown" bar ($1,809.07, 22 sales YTD). It comes from 14 editions whose `ufc_aptos_edition_traits.traits.Series` is `"Hype"`, a catchphrase line rather than a numbered series. 7 of them (e.g. `MY-BALLS-WAS-HOT-15677`, `THE-REAL-MONEY-FIGHT-20900`) are stored as `editions.series = 1`, so they are counted inside Series 1. The other 7 (e.g. `I-WILL-BE-CHAMPION-ONE-DAY-600`, `KHABIB-TIME-901`) have NULL `series`. (Corrected 12-10: I first wrote that their tiles have no title. They carry fighter and set names; only `editions.name` is NULL, as on 398 UFC editions.) `editions.series` is an integer, so "Hype" needs a representation first: either a reserved number with a label in `lib/series-label.ts`'s UFC arm, or a series name the analytics RPC reads from the traits. Then one data write is needed, which needs operator confirmation: set series on all 14. Left open tonight because the representation is a product choice. Not tracked anywhere before tonight.
12. **[watch, new] `/api/wallet-backfill` runs that end past 290 s: read `extra.phase_ms`** (shipped tonight) on the next one. It splits `list` / `cache` / `walk` / `flush` / `post_pass` / `unseen` / `stamp`. If `post_pass` dominates on a whale, bound `backfill_wmc_metadata_from_editions` or move it to the continuation. If `walk` dominates, the deadline check sits only at the top of each batch. The 10:23 PM PT whale run (33,379 Moments) reached 309 s against `maxDuration` 300; this time the `after()` grace let the finish write and continuation land.

## Continued Thu 12-10 11:52 AM PT (Trevor: "Keep going and work through all you can")

Shipped:

5. **Golazos match-results idle row — migration `20261210195457` (11:55 AM PT).** The lane tripped its 14-day silence watch (inbox `2026-12-10T1907Z`). It is finished, not stalled: 545 of 545 match dates fetched, newest Golazos game 2023-06-04. The drain logged only when it fetched a date. It now logs one idle row a day (NULL counts, `extra.idle`, `dates_pending`, `dates_exhausted`); `ok = false` only when a date is out of attempts and still not fetched. Verified at the 12:09 PM PT tick; `detect_stalled_pipelines()` no longer lists it. Inbox filing resolved.
6. **Wallet walks skip `refresh_seeded_wallet_stats` for a wallet with no `seeded_wallets` row — `5c54ed8` (12:12 PM PT; deploy READY; CI, Smoke Tests and the Cadence check green).** Last night's `phase_ms` showed `stamp` at 30.1 s and 30.2 s (the statement timeout) on an 18,785-Moment unseeded wallet. The RPC's only write is an UPDATE of that row, so it computed a full holdings summary and wrote nothing. 163 of 245 walks in 13 h were unseeded wallets. Shared gate `lib/wallet/seeded-stats-gate.ts`; a failed row read still refreshes; seeded wallets are unchanged. Preflight 7/7. First production read (1:02 PM PT): 4 unseeded walks, `stamp` averaging 144 ms against 1,600 ms before, 0 failed. No large unseeded wallet and no seeded wallet has walked on the new build yet.

Also done:

- **player-stats-sync dispatched by hand (12:17 PM PT)**, because GitHub shed both scheduled runs since 7:20 PM PT 12-09. NFL 8/8, NBA 8/8 and MLB 3/3 chunks landed, which recovers the 4 chunks lost last night. No network error occurred, so the chunk retry is still unexercised in production.
- **Read `phase_ms` on the first whale rows (queue item 12):** walk 218–220 s (the deadline), then `post_pass` 16–37 s and `stamp` up to 30 s. Item 6 removes the `stamp` part for unseeded wallets. `post_pass` is real work (about 5,000 row updates per pass) and is left alone.

## Continued Thu 12-10 3:35 PM PT (Trevor: "Do what you think is best and push it all forward")

Shipped:

7. **UFC analytics "Hype" series bar — migration `20261210234339` (3:43 PM PT) + `b69fb3b` (4:23 PM PT).** Trevor left the representation to me. One "Hype" bar for all 14 editions, read from the Aptos trait at query time. No edition row is rewritten (the 7 Flow-era editions keep the Flow contract's series 1) and no invented number enters the integer column. `get_series_analytics` and `get_daily_series_volume` return `series_name`; `analyticsSeriesRowLabel` prefers it. Read back through the live functions: UFC year to date is Series 2 1,977 sales, Series 1 1,531, Hype 107 ($2,084.62), Series 3 41, Series 0 673, with no NULL group. Top Shot's plan never touches the traits table. Anon and authenticated got SELECT on `ufc_aptos_edition_traits` so the invoker functions still plan; RLS stays on with no anon policy. This closes queue item 11.
8. **`candy-editions-ingest` retries a failed metadata fetch once and records why the rest failed — `b69fb3b`.** The same 266 Team Ball cards failed 0, 19, 47 and 79 times on four consecutive runs, so the failures are transient. New `extra.hydrate_retried`, `hydrate_recovered`, `hydrate_fail_reasons`. This is the small lever; the census REUSE port (queue item 8) stays queued and may no longer be needed. Read the 5:10 PM and 8:10 PM PT runs.

Confirmed:

- **Seeded-stats gate (item 6), 3:35 PM PT:** 32 unseeded walks since the deploy, the largest 11,998 Moments, `stamp` at most 216 ms (was up to 30,167 ms). 3 seeded walks still refresh (`stamp` about 450 ms). 0 failed.

Not fixed:

- **`apply-fmv-haircut` 2:35 PM PT ran 6 of 9 legs.** In a slow database stretch All Day took 79 s and Panini hit the gateway timeout at 125 s, so the leg-start deadline skipped UFC and Top Shot. A dry run at 3:38 PM PT shows 2 Top Shot editions waiting for a cut ($235.50 in total), 0 UFC. My live re-run of the Top Shot leg through the MCP was killed by the statement timeout and wrote nothing. Those two stay high until the 2:35 PM PT run on 12-11. The route's own note already names the lasting fix: a second daily attempt with a ran-today gate. That needs the cron-job.org console.

## Continued Thu 12-10 4:25 PM PT (Trevor: "Look for any other unfinished work … check sentinel status")

Shipped:

9. **Retired the lapsed `panini-sale-feed-status-refresh` cadence exemption — migration `20261211002549` (4:25 PM PT).** It was the only reason the sentinel's Cadence Collapse arm read WARN. The row was a bridge for the 11-28 schedule cut, had lapsed as designed, and the same sentinel run reported no lane below its cadence.
10. **`espn_search_tick()` logs one idle row a day — migration `20261211014148` (5:41 PM PT).** The daytime monitor's 5:05 PM PT filing guessed the lane is finished and silent by design; the body and the queue confirm it (5,960 names done). Same pattern as the Golazos lane.

Verified:

- **UFC "Hype" on the rendered page (4:35 PM PT):** `/ufc-strike/analytics?range=ytd` shows "Hype" and no "Unknown".
- **Candy ingest retry, first production run (5:10 PM PT):** 35 cards failed their first fetch (13 %, which would have failed the run), 24 recovered on the second attempt, 11 skipped (4 %), all `HTTP 429`. Run ok. It took 652 s inside the evening spell, against 363 to 436 s before; the limit is 800 s.

## The ~5 PM spell: trigger measured, reads not yet attributed

Most open daytime-monitor filings are jobs timing out around 5 PM PT, each marked "symptom, re-measure in a quiet window". I sampled the database live through today's window (full numbers in inbox `2026-12-11T0106Z`, answer section).

- The 5 PM PT hour had 68 failed pg_cron runs in 4 days; almost every other hour had 0 to 5.
- In the spell the database reads 2,000 to 3,000 blocks a second at 4 to 8 ms a block with 12 to 31 sessions waiting on disk. Out of it (5:40 PM PT): 7,281 a second at 0.59 ms, 3 waiting.
- `wallet_moments_cache` takes about 60 % of the blocks read.
- **Trigger:** `seed-wallet-refresh`. Two passes a day dispatch; the 4:45 to 5:27 PM PT one is the full pass (about 60 wallets in each of four cohorts at :45, :59, :13, :27, each wallet fanned out to every collection). That is about 3,700 `wallet-backfill*` runs in those two hours over 48 h, against 15 to 101 in an ordinary hour. The 4:45 AM PT pass dispatches about a third as many.
- **Not explained:** the 4:05 to 4:22 PM PT cluster on 12-10, which precedes the first cohort.
- **Not attributed:** which statement does the reads. The three wallet RPCs I snapshotted own about 10 % of the wave's reads. A full `pg_stat_statements` diff runs inside tomorrow's wave from a **standalone scheduled task: `trig_016YJ8pFzfrdR8ELL9SM863v`, Fri 12-11 5:01 PM PT, fresh session, Supabase attached** ("RPC: 5 PM spell — attribute the seeded-wallet pass's reads, judge the dispatch spread, and the other 12-11 reads"). It replaced the thread-bound check-in `trig_01QpVtvKVyHoqwinWoFPVMvT`, deleted 8:05 PM PT 12-10 so this thread can be archived. It also carries every other read owed on 12-11 (see "Before archive" below).
- **Lever (a) shipped — `64b03f8`, 5:55 PM PT (item 11).** I asked Trevor whether to spend the function time; he said "Do what you think is best and figure it out". `MAX_PAUSE_MS` 20 s → 120 s in `app/api/seed-wallet-refresh/route.ts`: a cohort of about 60 wallets now spreads over 9 minutes (was 3), one of about 20 over 6 minutes (was 1). Cost: about 44 minutes a day of mostly-sleeping function time across the 8 invocations that dispatch (my first estimate of 1.1 hours was high). It spreads the same work; it does not shrink it. ESPN idle row (item 10) verified at the 5:46 PM PT tick.
- **Lever (b), still open:** a zero-spend cut of whatever the wave reads most, once attributed.
- **Read on Fri 12-11, 5:00 to 5:30 PM PT:** failed pg_cron runs in the 5 PM hour (68 in 4 days before), sessions in IO wait (12 to 31 before), `seed-wallet-refresh` rows about 9 minutes from `started` to `complete`, and the statement-level diff.

## Continued Thu 12-10 6:00 PM PT (Trevor: "Keep going")

Shipped:

12. **Job 818 `rpc-topshot-map-atlas-reconcile` moved from 4:47 AM PT to 6:48 AM PT — migration `20261211020530` (6:05 PM PT).** It started two minutes after the first cohort of the morning seed-wallet-refresh pass (95 to 300 s there, 58 s on a quiet evening). Inbox `2026-12-08T0310Z` resolved. Read the 6:48 AM PT run on 12-11; expect about 60 s.
13. **A snapshot with no price is no longer published as $0.00 — `1882598` (6:56 PM PT).** A 26-page rendered check found the home page's live card reading "EDITION MATT-HUGHES-UFC-52-SUBMISSION-99 · $0.00" with $0.00 for #1 and #23. A snapshot can record that an edition has no price (`fmv_usd` NULL, `NO_DATA`; the UFC price-withdrawal rule writes these), and both `/api/fmv/demo` and `/api/fmv` rounded NULL to 0. `/api/fmv` answered `fmv: 0` with no error for any of the 1,588 editions whose latest snapshot has no price. The demo now reads only priced HIGH/MEDIUM snapshots; `/api/fmv` answers `error: "No current price"`. 7 new tests; preflight 6/6. Verified live at 7:10 PM PT: CI and Smoke Tests green, `/api/fmv` answers "No current price" for that edition, the demo returns five priced samples, and the rendered home page has no "$0.00".

The 26-page check (6:35 PM PT, phone viewport, 2 in flight): 25 rendered with no error copy, overflow or broken images. `/challenges` is a 404 because I guessed the path. `/nfl-all-day/set/genesis` logged two 404s from All Day's own media host; the fallback renders.

Measured and left (with the reason):

- **Top Movers on a large collection takes 17 s in a quiet window and times out at 25 s when busy** (`/api/profile/top-movers`, 2 timeouts at 3:44 PM PT for one signed-in collector with 20,384 Moments / 10,778 editions). The cost is one cold `fmv_snapshots` probe per owned edition for the price 7 days ago: 109.8k buffers, 13.9 s of IO for 9,945 probes. I tested the cheap reorder (keep only editions that traded in the window before probing): 6,481 of 10,778 traded, 97.8k buffers, an 11 % saving, so not shipped. The lever that would work is a small always-hot table of each edition's price 1, 7 and 30 days ago, refreshed hourly. That is a new table, a cron and a change of price basis (up to an hour old), so it is queued, not improvised.
- **All Day lock re-verification writes** (`lib/allday-lock.ts` stamps `lock_checked_at` on every unchanged row once a day): 236,207 rows stamped in 24 h, each a non-HOT update across the cache's indexes (the table's HOT share is 3.5 %). Already tuned on 10-04 from 2.6 M a day. Re-verifying every 3 days would cut it threefold but makes a lock change up to 3 days late in the trade-room picker, so it stays unless tomorrow's wave attribution points at it.
- **`refresh_wallet_pack_value_cache(90)` (job 913) and the 120 s cap:** it runs to its 90 s budget by design (p50 92 s every day for 8 days), so a slow stretch pushes it over (3 kills in 4 days). Not creeping. Left.
- **`backfill-offer-fill-sales` silence:** GitHub delivered a run at 5:58 PM PT; about 1.5 runs a day lately against the 7 to 8 R61 expects. Known delivery class, not re-filed.
- **Vercel errors, last 3 h (24 groups):** every one is a read timing out between 3:39 and 5:15 PM PT. None comes from today's ships.

New queue item:

14. **[P3, Claude Code, new] Top Movers price-as-of table** (above). Gate: the gainers and losers for five sampled wallets match the live function's at the refresh instant, and the 20,384-Moment wallet reads under 3 s cold.

Still to read: the next seeded-wallet walk (expect `stamp` unchanged, the no-change control) and the next large unseeded walk (expect `stamp` well under 1 s).

## Before archive — Thu 12-10 8:00 PM PT (Trevor: "Keep going … Ensure any scheduled tasks live outside this thread. Update any relevant documentation before I archive this thread")

**Scheduled tasks.** This thread had one task bound to it, the Fri 12-11 5:01 PM PT check-in (`trig_01QpVtvKVyHoqwinWoFPVMvT`). It is deleted. Its replacement is standalone: **`trig_016YJ8pFzfrdR8ELL9SM863v`, "RPC: 5 PM spell — attribute the seeded-wallet pass's reads, judge the dispatch spread, and the other 12-11 reads"**, one run on Fri 12-11 at 5:01 PM PT in a fresh session, Supabase and Vercel attached, automatic approval. Its old prompt told the reader not to raise `MAX_PAUSE_MS` without Trevor; that was out of date (the spread shipped at 5:55 PM PT), so the new prompt treats the 12-11 pass as the spread's first test. No other scheduled task is bound to this thread (listed 8:05 PM PT, newest first, back to 11-27). `trig_01UFxTwhxqGPTtCjPmJsSfrU` ("Dune backfill: pre-floor All Day pack mints", 12-14) is bound to a different thread (12-07) and was not touched; if that thread is archived, it needs the same move.

**Every read still owed, and who carries it.** All are in the standalone task's prompt and in the 12-10 steer in `docs/overnight/focus.md`, so either a monitor pass or the task can do them:

| When (PT, Fri 12-11) | What | Expected | If not |
|---|---|---|---|
| 4:45–5:27 AM | First `seed-wallet-refresh` pass with the wider spread (`64b03f8`) | 16–22-wallet cohorts take 4+ min started→complete; no heartbeat row without a completion | A heartbeat with no completion is a `maxDuration` kill: revert `MAX_PAUSE_MS` to `20_000` |
| 6:48 AM | Job 818 at its new slot (`20261211020530`) | succeeded, about 60 s | Revert `SELECT cron.alter_job(818, schedule := '47 12 * * *');` only if it is slower here than it was at 4:47 AM |
| 2:35 PM | `apply-fmv-haircut` | Top Shot leg runs and cuts the 2 editions ($235.50) found by the 12-10 dry run | Skipped again → a daily backstop slot on cron-job.org (console work; not doable from a cloud session) |
| 5:01–5:35 PM | Statement-level read diff inside the full pass | The reads get an owner; failed pg_cron runs in the hour well under 17; IO waiters under 12 | Spread did nothing → the lever is cutting the wave's own reads (queue item 15) |
| 5:10 PM, 8:10 PM | `candy-editions-ingest` | ok; `hydrate_recovered` > 0 when `hydrate_retried` > 0; duration under ~700 s | Nearing 800 s → cap the retry count |

**Shipped in this last stretch:**

14. **The home page's live price card samples Top Shot, the collection whose key format it documents — `6962c90` (8:14 PM PT).** Verified live 8:15 PM PT: five samples, all Top Shot keys (`128:5075` $3.69 … `274:9075::17` $100); CI and Smoke Tests green. After item 13 filtered out the no-price rows, the card showed Panini `packcard-…` keys under a response that says keys are `setUUID:playUUID — from Top Shot's edition system`. The read is now scoped to Top Shot (147 buffers). 1 new test; removing the scope turns it red.

**Read at close (8:20 PM PT):**

- `candy-editions-ingest` 8:10 PM PT run: ok, 16 metadata fetches retried, 16 recovered, none left, 418 s. With the 5:10 PM run (35 retried, 24 recovered, 11 refused with HTTP 429, 652 s) that is two of two runs ok since the retry shipped; the 8:10 PM run the night before failed on 47 unfetched cards.
- Eight pg_cron jobs failed with `job startup timeout` in the single minute 8:07 PM PT (and three at 3:07 PM PT; none otherwise in 48 h). Each ran normally on its next tick. Not a statement timeout and not the seeded-wallet pass. Two instances at the same minute past the hour is a pattern worth one look if a third appears: read which jobs start at :07 and how many background workers are free.
- Database at 8:12 PM PT: 1 session waiting on disk, no statement timeouts in the last 30 minutes.

**Handed off (not doable here, or deliberately left):**

15. **[P2, Claude Code, new] Cut the full seeded-wallet pass's own reads** once the 12-11 task attributes them. The spread only moves the same work. Gate: blocks read in 4:45–5:35 PM PT fall by half, with the same wallets refreshed.
16. **[P3, attended session with the cron-job.org console, new] A second daily slot for `apply-fmv-haircut`** (or reorder its legs so Top Shot and UFC run first). On 12-10 it ran 6 of 9 legs; Top Shot and UFC were skipped by the leg-start deadline.
17. **[P3, Claude Code] Top Movers price-as-of table** (item 14 of the queue above).
18. **[watch] The 4:05–4:22 PM PT cluster on 12-10** has no explanation; the task reads the same window on 12-11.
19. **[watch] `player-stats-sync` chunk retry and the `candy-wallet-refresh` continuation** are both still unexercised in production; nothing to do until a network error or a budget stop occurs.

## Closed since the 12-09 overnight handoff

- `candy-wallet-refresh` budget-stop fix (Claude Code 5:29 PM PT): 7 of 7 runs ok since; no budget stop yet, so the continuation is untested in production.
- `topshot-parallel-on-base-watch` (job 990): fine through 12-09.
- Inbox `2026-12-10T0715Z` (daytime monitor, wallet-backfill tail + 309 s `ok=true` row): ✅ answered — same invocation, row truthful, chain completed 10:36 PM PT `no_more_moments`; the tail is large wallets plus one item past the between-items deadline (16 of 17 at 231–248 s). `extra.phase_ms` shipped to name the phase; watch is item 12.

## Failed / blocked / reverted

None.

## 12-11 read: first full pass under the wider spread (scheduled task `trig_016YJ8pFzfrdR8ELL9SM863v`, Fri 12-11 5:01–5:50 PM PT, read-only)

Nothing was changed: no migration, no write, no schedule or code edit. All times PT.

**Verdict.** The wider spread helped a little and did not fix the spell. Latency per block read roughly halved; the number of sessions waiting on disk did not move; the hour is still 4 to 6 times slower per block than a quiet control. Keep `MAX_PAUSE_MS` at 120 s. The next lever is the wave's own cached-id read (below), for an attended session.

**The pass itself.** No `maxDuration` kill. Evening cohorts: 58 / 64 / 62 / 60 wallets dispatched, 0 errors, 546 / 550 / 546 / 546 s from start to completion row (12-10, before the change: 183–203 s). Morning cohorts (4:45–5:27 AM): 21 / 21 / 23 / 17 wallets in 362 / 363 / 362 / 243 s (12-10: 41–62 s). 546 s leaves 254 s under the route's 800 s limit.

**Disk, in-cohort against 12-10 and a control.** `at` is the window start.

| window start | length | blocks read/s | ms per block | IO waiters | note |
|---|---|---|---|---|---|
| 5:02:52 PM | 30 s | 10,207 | 2.01 | 10 | three long statements completed in the window (see caveat 1) |
| 5:04:49 PM | 30 s | 4,416 | 2.73 | 14 | top reader was another session's `validate constraint` on `flow_items` |
| 5:05:54 PM | 30 s | 10,765 | 0.94 | 10 | `refresh_panini_sales_analytics` (232 s run) completed: 214,220 of 322,950 blocks |
| 5:07:09 PM | 30 s | 3,020 | 4.04 | 30 | end of cohort 1 |
| 5:11:53 PM | 30 s | 1,201 | 1.85 | 8 | between cohorts |
| 5:12:52 PM | 90 s | 4,534 | 1.85 | 12 | cohort 2 starts 5:13:11 |
| 5:14:42 PM | 90 s | 3,921 | 2.01 | 15 | |
| 5:16:26 PM | 90 s | 3,051 | 2.63 | 14 | |
| 5:18:25 PM | 90 s | 2,884 | 3.47 | 13 | |
| 5:20:36 PM | 90 s | 3,274 | 2.04 | 12 | |
| 5:27:55 PM | 90 s | 3,739 | 3.04 | 29 | cohort 3 starts 5:27:10 |
| 5:29:37 PM | 90 s | 4,350 | 2.89 | 20 | |
| 5:45:46 PM | 30 s | 6,154 | 0.44 | 2 | control |
| 5:46:27 PM | 90 s | 6,126 | 0.73 | 4 | control |

12-10 in the spell: 2,000–3,000 blocks/s at 4–8 ms with 12–31 waiters; controls 7,281/s at 0.59 ms with 3 and 2,795/s at 1.11 ms with 1. So 12-11 in-cohort is 2,900–4,500 blocks/s at 1.9–3.5 ms with 12–30 waiters: better per block, the same queue of waiters.

**Attribution (job 1).** Over the five 90 s in-cohort windows from 5:16:26 to 5:31:07 PM (1,556,769 blocks read by completed statements):

| share | blocks | reader |
|---|---|---|
| 14.9 % | 231,929 | PostgREST `select moment_id, edition_key from wallet_moments_cache where wallet_address = … and collection_id = … [and moment_id > …] order by moment_id limit 1000`: the cached-id page read in `loadCachedMomentIds` (`app/api/wallet-backfill/route.ts`) and `loadCachedMomentIdsAndKeys` (`lib/chains/flow/wallet-backfill-helpers.ts`). 76–160 calls per 90 s, 300–400 blocks from disk per call, 1.2–2 s per call |
| 7.3 % | 113,440 | `backfill_wmc_metadata_from_editions` |
| 6.4 % | 100,240 | `refresh_seeded_wallet_stats` |
| 2.5 % or more | 39,686 | PostgREST upsert into `wallet_moments_cache` (only in the top-18 list in two windows) |
| about 35 % | 546,636 | pg_cron (`postgres` + `cron_heavy` roles). Largest single runs seen across all samples: `refresh_panini_sales_analytics` 214,220 blocks; `refresh_wmc_fmv_changed` 76,150 and 116,128 in two 6-minute runs; `topshot_index_unmapped_dispatch` about 85,400 a run, twice (5:02 and 5:30 PM); `refresh_panini_squeeze` 40,940; `refresh_wallet_pack_value_cache` 36,947 |
| about 33 % | — | every other `service_role` read (site and API reads, other routes) |

So the wave's own statements are about 31 % of the blocks read while a cohort is dispatching, not the bulk. The 12-10 "about 10 %" missed the cached-id read, which is a PostgREST table read and has no function name. `service_role` read 152k–247k blocks per 90 s in-cohort and 85k in the control, which agrees with a wave share of about a third.

**The lever (not applied).** The cached-id read. `EXPLAIN (ANALYZE, BUFFERS)` at 5:39 PM on one Top Shot wallet of 2,610 cached rows, first page: **1,272 buffers (746 from disk), 2.0 s**; plan is an index-only scan of `idx_wmc_lock_wallet_coll_cover` over the wallet's WHOLE range, then a top-N sort, with **889 heap fetches**. The un-paged form on a 2,480-row wallet: 910 buffers, 788 heap fetches. Two costs are visible: (a) heap fetches, about 70 % of the buffers, because the wallet's heap pages are not all-visible (table-wide `relallvisible` 234,514 of 284,478 pages; the wave rewrites these rows every pass); (b) each 1000-row page re-reads the wallet's whole index range and sorts it, so a wallet of N rows costs about N/1000 full passes. Candidates to measure, in order: an index on `(wallet_address, collection_id, moment_id) INCLUDE (edition_key)` so a page is one ordered range (the existing unique index on those three columns is 722 MB and lacks `edition_key`); or one RPC returning the whole id set in a single ordered scan; and separately, whether the per-row `last_seen_at` rewrite can become a per-wallet stamp so the pages stay all-visible. 280 seeded wallets hold 2.09 M cached rows (median 3,035). Gate from item 15 stands: blocks read 4:45–5:35 PM fall by half with the same wallets refreshed. Prove equivalence of the id set before shipping.

**Caveats on the measurement.**
1. `pg_stat_statements` books a statement's reads when it completes. A 30 s window that catches the end of a 4-minute job shows that job's whole read (the 10k/s rows above). The 90 s windows suffer less; treat blocks/s as rough and ms per block and waiters as the signal.
2. The estate was not quiet: another attended session ran migrations and manual MCP calls during the wave (`alter table … validate constraint` on `flow_items` and `flow_item_sales`; `topshot_moment_hydrate_tick`, `heal_wmc_player_names_from_catalog`, `reconcile_wmc_metadata_from_editions` and `sync_topshot_pools_from_atlas` via `POST /mcp`; an analytics dashboard load). 12-10 had its own load. One day against one day is weak evidence for a halving.
3. At 5:03:23 PM, 25 PostgREST sessions sat in `COMMIT` on `LWLock: WALWrite` for 5–10 s, and two pg_cron jobs logged `job startup timeout` in that minute. A write stall, not a read one; seen once.

**Failed pg_cron runs (job 2.2).** The baseline needs correcting: the "68 in 4 days" in the 5 PM hour was **65 on 12-07 alone, 57 of them `job startup timeout`** in one burst. It was never about 17 a day. Failed runs started 4:45–5:35 PM, statement timeouts / startup timeouts: 12-06 3 / 0; 12-07 8 / 57; 12-08 0 / 0; 12-09 1 / 0; 12-10 2 / 0; **12-11 4 / 2**. 12-11 by job: `rpc-allday-ev-corrected-refresh` (65, 600 s), `rpc-panini-sale-feed-status-refresh` (983, 601 s), job 1002 `rpc-panini-set-completers-first` (a ONE-OFF another session scheduled for 4:52 PM, inside the wave; 601 s), `rpc-atlas-market-drain` (463, 120 s at 5:31 PM), plus the two startup timeouts at 5:03 PM (463, 946). None of 12-10's two (463, 913) or 12-07's eight repeat except 463. With counts this small and a different job set each day, failed runs cannot show the spread's effect either way. Whole day 12-11 outside this window: 1 statement timeout (817 at 7 AM), 1 other failure (303 at noon), and 4 timeouts at 4:33–4:37 PM (920, 998, 996).

**Other reads owed.**
- **Job 818** (`rpc-topshot-map-atlas-reconcile`), first run at 6:48 AM: succeeded in 55 s (96 s and 104 s at its old 4:47 AM slot).
- **`apply-fmv-haircut` 2:35 PM:** ok, 148 s, **all 9 legs ran**. Top Shot examined 121, cut 5 editions, $287.75. All Day cut 3 ($3,677.45). UFC and Panini ran with nothing to cut. The backstop slot is not needed on this evidence; one day.
- **🚨 `candy-editions-ingest` 5:10:49 PM 12-11: heartbeat row, NO completion row** (checked 5:48 PM, 24 minutes past the 800 s limit). Vercel runtime log for the request: `wmc upsert err: canceling statement due to lock timeout` at 5:21:30 and 5:23:04 PM. That is a `maxDuration` kill. 12-10: 5:10 PM ok in 652 s (35 retried, 24 recovered, 11 left on HTTP 429); 8:10 PM ok in 418 s (16 retried, 16 recovered). The 8:10 PM 12-11 run is not read here. If it also dies, the retry needs an elapsed-time budget, or the 5:10 PM slot needs to leave the wave.
- **4:05–4:22 PM cluster:** 0 failed pg_cron runs on 12-11 (3 on 12-10: 850, 619, 463). Not recurring on this evidence.

**Recommendations, none applied.** (1) Keep `MAX_PAUSE_MS` at 120 s; reverting buys nothing and there is 254 s of headroom. (2) Attended session: the cached-id read, with the buffer numbers above. (3) Do not schedule one-off heavy jobs between 4:45 and 5:40 PM (job 1002 died there). (4) Read the 8:10 PM candy run.
