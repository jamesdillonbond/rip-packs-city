# Cowork autonomous pass — Wed 2026-12-09 9:08 PM PT → Thu 12-10 (Trevor: "work autonomously for the next 8 hours … fix any issues you encounter")

**GREEN · 4 shipped (Panini collector walk, Candy card asks on chain, stats-sync chunk retry, wallet-backfill phase timings) · oldest routed: Move a direct-read board to the snapshot ladder when board-census names it (Claude Code, standing rule) 6 nights.**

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
11. **[P3, Claude Code + Trevor's call, new] UFC "Hype" editions have no series the site can show.** UFC analytics "Volume by series" draws an "Unknown" bar ($1,809.07, 22 sales YTD). It comes from 14 editions whose `ufc_aptos_edition_traits.traits.Series` is `"Hype"`, a catchphrase line rather than a numbered series. 7 of them (e.g. `MY-BALLS-WAS-HOT-15677`, `THE-REAL-MONEY-FIGHT-20900`) are stored as `editions.series = 1`, so they are counted inside Series 1. The other 7 (e.g. `I-WILL-BE-CHAMPION-ONE-DAY-600`, `KHABIB-TIME-901`) have NULL `series` AND NULL `name`, so their edition tiles have no title. `editions.series` is an integer, so "Hype" needs a representation first: either a reserved number with a label in `lib/series-label.ts`'s UFC arm, or a series name the analytics RPC reads from the traits. Then two data writes are needed, which need operator confirmation: set series on all 14, and backfill the 7 names from the external_id slug or the token metadata. Left open tonight because the representation is a product choice. Not tracked anywhere before tonight.
12. **[watch, new] `/api/wallet-backfill` runs that end past 290 s: read `extra.phase_ms`** (shipped tonight) on the next one. It splits `list` / `cache` / `walk` / `flush` / `post_pass` / `unseen` / `stamp`. If `post_pass` dominates on a whale, bound `backfill_wmc_metadata_from_editions` or move it to the continuation. If `walk` dominates, the deadline check sits only at the top of each batch. The 10:23 PM PT whale run (33,379 Moments) reached 309 s against `maxDuration` 300; this time the `after()` grace let the finish write and continuation land.

## Closed since the 12-09 overnight handoff

- `candy-wallet-refresh` budget-stop fix (Claude Code 5:29 PM PT): 7 of 7 runs ok since; no budget stop yet, so the continuation is untested in production.
- `topshot-parallel-on-base-watch` (job 990): fine through 12-09.
- Inbox `2026-12-10T0715Z` (daytime monitor, wallet-backfill tail + 309 s `ok=true` row): ✅ answered — same invocation, row truthful, chain completed 10:36 PM PT `no_more_moments`; the tail is large wallets plus one item past the between-items deadline (16 of 17 at 231–248 s). `extra.phase_ms` shipped to name the phase; watch is item 12.

## Failed / blocked / reverted

None.
