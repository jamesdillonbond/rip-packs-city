# MFL (Metaverse Football League) — collection plan (2026-11-28, PT)
> Dated snapshot; every number is a dated sample — re-derive before quoting. Canonical plan: [roadmap-2026-10-17.md](../roadmap-2026-10-17.md); strategy read: [strategy-2026-11-22.md](../strategy-2026-11-22.md). Sibling: [ballerz.md](ballerz.md).

Trevor, 2026-11-28 1:32 PM PT: "Do you think we should add MFL and Ballerz from Flow to RPC?", then "Do it all. Make sure you keep an eye on all the MFL collections", then 1:46 PM "do it all and figure out how we can go live with both collections, and how they fit into our overall strategy and UI flow".

## Why MFL

- **It is a real market, and bigger than first estimated.** The on-chain sample (Project doc `claude/mfl-ballerz-scoping-2026-11-28.md`) read ~$122k / 30 d for November. The full backfill since 2025-12-29 reads **$170k–$215k a month** in full months (Jan $215k, Feb $197k, Jun $181k, Jul $172k, Aug $193k): second on Flow after Top Shot, about 2× Pinnacle's ~$80k / 30 d and far above All Day ($25k), Candy MLB ($16k) and Golazos.
- **The same rails as Top Shot.** Sales settle in DUC on Dapper's NFTStorefront v1 / v2 and OffersV2, which RPC already decodes (`attributeV1MultiSalePrices` priced 12/12 MFL v1 sales exactly).
- **It fits the strategy as Trevor amended it on 11-22**: every collection is built out ("users won't come to halfway built features"); the lane budget holds — MFL and BALLERZ share ONE lane and add no pg_cron job.
- **Where RPC adds something:** MFL players are one of a kind and their value comes from rating, position and age, so no edition floor exists. "What is a 78 CB worth?" has no answer on the marketplace itself; RPC's rating × position ladder of realised sales is that answer, and the wallet view values a whole squad from it.

## What "item grain" means here

Every MFL Player, Club and Pack is one NFT — no edition, no serial. RPC's tables, pages and FMV assume editions, so MFL (and BALLERZ) got a parallel, smaller stack rather than being forced into `editions`:

| layer | what | where |
|---|---|---|
| collections rows | `mfl` (46701f87…), `ballerz` (8ea6e910…) | `collections`, `lib/collections.ts` (`grain: "item"`) |
| tables | `flow_items`, `flow_item_sales`, `mfl_pack_templates`, `ballerz_templates` | `20261128220000` |
| ingest | one lane, both collections: `/api/flow-items-indexer` (Vercel cron every 10 min, watch armed), `?mode=backfill`, `?mode=catalog` | `lib/flow-items/*` |
| reads | `get_flow_item_overview`, `get_mfl_comp_ladder`, `mfl_position_group` | `20261128223000` |
| pages | overview · market (sales browser) · collection (binder, live chain read) · `/mfl/item/{player|club|pack}/{id}` | `components/item-collection/*` |

**Contracts watched (all of them, per Trevor):** MFLPlayer, MFLClub, MFLPack on `0x8ebcbfd516b1da27` — the only three MFL NFT types moving on Flow (30-day Withdrawn census, 2026-11-28). MFLPackTemplate (pack catalog, read by the catalog mode), MFLViews, MFLAdmin and MFLOffersResolver are not NFTs. Squads live inside MFLClub.

**Traits:** MFL keeps player metadata `access(contract)`, so traits are read from the NFT in its HOLDER's collection (MetadataViews Display + Traits). The lane reads the buyer at ingest, which also snapshots the rating at the time of sale (`overall_at_sale`, `traits_source`). Historic backfill rows are traited only when the buyer still holds the NFT (~41 % of the backfill at first read); recent sales — the ones the 30-day comparables use — are traited best.

## Pricing — comparable sales, shown as a RANGE (backtest 2026-11-28)

Walk-forward on August 2026 MFL Player secondary sales, each priced from the 30 days before it (same rating × position group, ≥ 3 sales):

| test | result | bar |
|---|---|---|
| single value (median) within ±25 % of the sale | **27.7 %** (n 5,915; median ratio 1.000; MdAPE 52 %) | 70 % → **fails: no point price is published** |
| sale inside the prior middle half (p25–p75) | **55.7 %** (n 1,500 sample) | 50 % expected → calibrated |
| sale inside p10–p90 | **78.7 %** (misses 22.9 % below / 21.4 % above) | 80 % expected → calibrated |
| squad total: Σ comparable means ÷ realised | **0.959** (Σ medians 0.648) | ≈ 1 → used for the binder's squad estimate |

So a Player shows "Similar Players sold for $p25–$p75" with "8 in 10 sold between $p10 and $p90" and its basis (count, group, 30 days); the binder sums comparable AVERAGES as a labelled squad estimate. Fewer than 3 comparable sales → "No comparable sales". Clubs, Packs and Ballerz are not priced. Confidence is never shown (Trevor 10-18). Rating × position explains the price band, not the price.

**Re-run on full history (2026-11-28 6:05 PM PT, Oct 1 → Nov 28, same method):** 10,824 of 10,957 Player sales priced (98.8 %); point within ±25 % **22.9 %** (still fails); p25–p75 caught **53.4 %**, p10–p90 **76.5 %** (11.4 % below / 12.1 % above); Σ means ÷ realised **0.969** (Σ medians 0.625). The August read holds out of sample.

**Finer grouping tested and rejected:** rating × exact first position × age-at-mint band (≤22 / 23–27 / 28+) priced only 8,702 sales and was LESS calibrated (p25–p75 43.7 %, p10–p90 64.2 %, point 21.9 %, Σ means 0.927) — thinner cohorts, noisier quantiles. Potential and stat lines are not in the on-chain traits; they are the remaining levers, via MFL's own API.

## Clubs — priced by division (backtest 2026-11-28 ~7:50 PM PT)

Walk-forward, Aug 1 → Nov 28 2026, each Club secondary sale priced from the 30 days before it in the same division. Sales under $1 are left out on both sides (Divisions 1–3 are mostly $0.01 transfers — median $0.01).

| comparable sales in the division | sales tested | median within ±25 % | inside middle half |
|---|---|---|---|
| 3–9 | 43 | 46.5 % | 34.9 % |
| 10–19 | 58 | 63.8 % | 44.8 % |
| 20–39 | 106 | 78.3 % | 41.5 % |
| 40+ | 872 | 91.6 % | 45.0 % |

Accuracy follows the comparable COUNT, not the division number, so the rule is on the count: ≥ 20 → the division median is shown as the Club's **typical price** (≈ 90 % within ±25 %, over the 70 % bar); 3–19 → the middle half only, with no 8-in-10 claim (its p10–p90 caught ~70 %, not 80 %); under 3 → "no comparable sales". On 11-28 that put Divisions 8–10 at a typical $35–36, 5–7 at a range, 1–4 at none. `get_mfl_club_ladder` (20261129034500) + `clubValueFor`. Clubs are not added to the squad estimate. ~30 % of Club sales carry no division (traits not read at ingest) and price nothing.

## Pack value — measure openings, don't model odds (design, 2026-11-28 ~8:55 PM PT)

`mfl_pack_templates.slots` gives each slot's odds by RARITY (common / uncommon / rare / legendary), not by rating, and no first-party source found gives MFL's rarity → rating bands. Turning the odds into a dollar value would need an invented mapping, so it is not built that way.

Measured instead, from chain events (probe 11-28):
- `A.8ebcbfd516b1da27.MFLPack.Opened(id, from)` burns the pack; the opener is the `MFLPack.Withdraw.from` in the same tx.
- The Players arrive in a SEPARATE MFL tx shortly after: `MFLPlayer.Deposit(id, to = opener)` — the probe's Legendary-style open (tx ba626aa0…, block 172,673,183) got 3 Players 25 blocks later, in one tx.
- The pack's template comes from `MFLPack.Minted(id, packTemplateID)` or from `flow_items.pack_template_id` when RPC saw the pack sell.

Build (after the 11-28 history re-walk frees the access node):
1. `mfl_pack_openings` (open tx PK, pack id, template id, opener, opened_at, delivery tx, player ids, players_read, value_usd NULL until priced) fed by the flow-items lane scanning `MFLPack.Opened` + `MFLPlayer.Deposit` (same retry / cursor-hold rules as sales: a failed read holds the cursor).
2. Match each open to the first Player-deposit tx to the opener within N blocks whose Player count equals the template's slot count; unmatched opens stay unmatched (counted), never guessed.
3. Value each opening at the Players' comparable AVERAGES (the squad-estimate basis, Σ means ≈ 0.97 of realised); per template publish the distribution of opening values over 30 days next to the pack's primary price — "what openings returned", not an EV promise — and only with enough openings (threshold set by a backtest, like Clubs).

### Shipped 2026-11-29 — "What MFL Packs returned" + minimum-openings backtest

- Built as `mfl_pack_returns` (precomputed; `refresh_mfl_pack_returns()` runs hourly from the flow-items indexer's live run). Players are matched to an opening by the deliveries to its opener up to that opener's next opening (≤ 300 blocks; MFL often delivers ONE Player per tx), counted only when the number equals the pack type's yield. Re-released products (same name + slots, e.g. Limited Pack 52 and 98) are one row.
- **Minimum 30 valued openings per pack type** (`PACK_RETURNS_MIN_VALUED`). Backtest 2026-11-29 ~10:35 AM PT on 30 days of openings (76 % of them typed at the time): for each pack type with ≥ 60 valued openings, the NEWER half's median is the answer; 300 random samples of n from the OLDER half. Share of sample medians within ±25 %:

| pack type (id) | n=10 | n=20 | n=30 | n=40 | newer-half median |
|---|---|---|---|---|---|
| Common Player (49) | 83 % | 93 % | 99 % | 99 % | $1.67 |
| Common 50-54 (57) | 79 % | 91 % | 93 % | 97 % | $1.80 |
| Limited Player (48) | 95 % | 100 % | 100 % | 100 % | $2.75 |
| Uncommon Player (33) | 90 % | 97 % | 99 % | 100 % | $7.64 |
| Standard Pack (51) | 75 % | 88 % | 91 % | 100 % | $13.74 |

  At 30 every type is ≥ 91 %; at 20 the noisiest (Standard, long right tail from 100–250 $ pulls) drops to 88 %. Caveat: only high-volume types could be tested; low-volume types may be noisier — re-run when more types pass 60.

  **Re-run 2026-11-29 ~11:20 AM PT on the COMPLETE load** (99.9 % of 30-day openings typed; 9 pack types with ≥ 60 valued openings, adding Rare Player, Rare Pack, Limited Pack, Kickoff Pack): at n=30 every type ≥ 93.7 % within ±25 %; at n=20 the worst is 89 % (Common 50-54). **30 confirmed.**


### Pack returns — pulled 2026-11-29 11:44 AM PT (values 2–4× too low)

Checked against two independent signals after the full load:
- **Sealed packs resell** (30 days) for 3–4× what their openings returned: Rare Player $109 vs $26.60, Uncommon Player $24 vs $7.79, Standard Pack $64 vs $13.73.
- **Fresh pulls are not comparable to other Players.** Player sales in the last 30 days, each priced against the median of NON-fresh sales at the same rating + position group (fresh = delivered from a pack within 90 days):

| rating | fresh sales | median fresh ÷ comparable | Σ fresh ÷ Σ comparable |
|---|---|---|---|
| < 55 | 383 | 2.00 | 3.05 |
| 55–64 | 317 | 3.00 | 3.71 |
| 65–74 | 248 | 3.26 | 3.81 |
| 75+ | 84 | 3.71 | 4.57 |

So valuing an opening at rating + position comparables understates it 2–4×, and the section implied packs return less than they cost. It is OFF (`PACK_RETURNS_PUBLISHED = false`); the table keeps refreshing for internal use. To bring it back: value pulls at FRESH comparables (or the factor that makes fresh pulls dear, likely age/potential), re-run the split-half backtest, and check the result against sealed-pack resale. ⚠ The same bias likely hits Player ranges and the binder squad estimate for recently pulled Players — re-check those next.

**Fix, 2026-11-29 12:42 PM PT.** Walk-forward (Oct 1 → Nov 28, 11,339 sales): fresh pulls priced from fresh-only comparables Σ sold ÷ estimate 2.00 → **1.05** (p10–p90 67.7 → 73.3 %); other Players with the non-fresh average 0.86 → **1.03**, keeping the all-sales range (86.2 % beats 80.1 %). Shipped for item pages, the binder squad estimate and the concierge (`compValueForPlayer`, `FRESH_DAYS = 90`; migration 20261129203000). Pack returns re-valued the same way give typical returns close to and below sealed resale (Common Player $2.32 vs $2.00 resale, Uncommon Player $17.71 vs $24, Rare Player $82.67 vs $109); that refresh change awaits Trevor's confirmation, then the section can be re-enabled after a re-run of the minimum-openings backtest.

**Re-enabled 2026-11-29 evening, minimum raised to 50.** Refresh values pulls at fresh comparables (20261129211500, applied ~5:55 PM PT). The same migration fixed the hourly refresh: through PostgREST the DB's safe-update guard rejected the bare `DELETE`, so all 8 indexer refreshes (10:03 AM → 5:03 PM PT) failed, recorded only in `extra.pack_returns.error`; first good run 6:03 PM PT (21 rows). The page now also refuses a table older than 3 h (`PACK_RETURNS_MAX_AGE_HOURS`) and says it is out of date. Minimum-openings backtest re-run on fresh values (1,000 samples per size): at **50** every testable type ≥ 94.7 % within ±25 %; at 40 Limited Player 89.6 %; at 30 86.9 % (two 300-sample runs had disagreed by ~10 points — too few samples). 10 pack types clear 50.

## Audit 2026-12-06 — transfers out of prices, the 8-in-10 claim gated, three additions

Full audit and QA (Cowork cloud, Trevor: "Do a full audit and QA on everything related to MFL … Fix anything you encounter"). Lane: 462 of 463 runs ok in 7 days (one transient write refusal 12-04 2:33 AM PT, cursor held, no gap), 72 of 72 hourly pack-returns refreshes ok, 0 duplicate sales, 0 runtime errors on any MFL route in 7 days, every rendered page clean at 1280 and 390 px (0 overflow, 0 broken images, 0 console errors).

**What is going on in MFL:** 4,950 Packs were opened by 491 collectors on Thu 12-03 (7,578 in the four days 12-03 → 12-06, against 15–150 on a normal day), nearly all single-Player reward packs (Common Player 4,947 in 30 days). Player sales ran 3–4× normal on 12-03/04 (476 and 415 against ~120). The lane kept up (p95 run 10.9 s).

**Defect — one-cent transfers were counted as prices.** MFL collectors move Players between their own wallets by accepting a $0.01 offer: 489 of 4,168 secondary Player sales in 30 days were ≤ $0.02, every one an accepted offer, in 89 seller→buyer pairs (top pairs 37–42 Players each), 108 of them on Players rated 75+. The ladders counted them, so the overview showed "87 MID $0.01 (5)" and "84 GK $0.01 (5)", ranges opened at $0.01 and squad averages were pulled down. Fixed in `20261206175713` (`TRANSFER_MAX_USD = 0.02`, `isTransferSale`): both comp ladders leave them out; the overview totals leave them out and say how many; sale rows are labelled "Transfer". Clubs were already protected by their $1 floor.

Walk-forward, sales of the last 14 days priced from the 30 days before each (fresh-aware, tested on sales > $0.02):

| | Σ sold ÷ Σ comparable mean |
|---|---|
| other Players, transfers in → out | 1.228 → 1.123 |
| fresh pulls, transfers in → out | 1.189 → 1.127 |

Listing sales against the transfer-free ranges: middle half caught 56.9 %, p10–p90 80.8 %, Σ 0.975. Accepted offers sit lower (p10–p90 64.8 %, 27.8 % below): they are liquidations. Pricing listings and offers from their own venue's comparables was tested and was NOT better (listing p10–p90 77.7 %, offers 69.6 %), so comparables stay pooled.

⚠ The transfers had been padding the bottom of every range, which is why the old "8 in 10" claim read as calibrated. Without them p10–p90 over ALL real sales reads 73.3 % (other) / 65.5 % (fresh).

**Defect — "8 in 10 sold between" was stated from as few as 3 sales.** Share of later sales inside p10–p90, by the number of comparables behind the range (transfers out): 3–5 → 40–47 %; 6–9 → 58–62 %; 10–19 → 70–73 %; 20+ → 77–81 %. The sentence is now stated only at ≥ 20 comparables (`COMP_CLAIM_MIN_SALES`; the concierge's `CLAIM_MIN_SALES` is pinned equal). Below that the page shows the middle half and says it is what those sold for, not a forecast. The middle half itself is thin under 6 comparables (23–33 % caught, against 50 %); the minimum of 3 was kept because the page states the count.

**Fixed in passing:** a Pack RPC never read sealed rendered as "Pack #249432" in sale tables — it is now named by its mint record's pack type (1,396 of 1,742 pack sales in 30 days carry no `pack_template_id` on the sale row; `mfl_pack_mints` is the authority, as it already is for resale and returns). A looked-up wallet's binder said "Your MFL"; it now says "MFL in this wallet" unless it is the signed-in collector's own.

**Added:** "Best pulls · 7 days" on the overview (`get_mfl_recent_pulls`: highest-rated Players delivered from Packs, with the week's opening count); "Find a Player or Club" by name on the Market tab (`searchItems`, `flow_items_name_trgm`; RPC knows 149,677 Players, 3,414 Clubs).

**Still open after this audit (not started):**
1. **Listings — shipped 12-06 through MFL's API instead of chain events (next section).** Original note: RPC records sales only. Dapper's storefront emits `ListingAvailable` with a price for v1 and v2, so open Player listings can be indexed by the existing lane and compared with the comparable range ("listed under what similar Players sold for"). Needs a verification step before any listing is shown as open (the Atlas lesson: a change feed is not a census). The largest single addition; it is the Sniper's equivalent.
2. ~~Site search and the sitemap do not know MFL.~~ **Done 12-06 11:19 AM PT:** the header search finds MFL Players and Clubs by name (`lib/search/item-hits.ts`, up to 5, after the catalog's rows); sitemap segment 10 lists the bounded `mfl_sitemap_items` set (Players with a $10+ sale, Clubs with a $1+ sale, 90 days). **Since 12-31** Player, Club and Pack pages are noindex and unlisted (`lib/seo-index-policy.ts`; 1 impression in 90 days); sections and Pack types stay in segment 10.
3. ~~Holders.~~ **Done 12-06 (squad census):** a daily count of MFL Players, Clubs and Packs for every Flow wallet RPC knows (`mfl_wallet_holdings`, pipeline `mfl-squad-census`, 4:07 AM PST) backs "Biggest squads RPC found" on the overview. It is a census of known wallets, not of the chain, and the copy says "found". Counts only: which Players a wallet holds still comes from sales and pulls. First run findings (12-06): MFL's pack distributor was in no RPC table, so the census now always asks MFL's own accounts; `0x6fec8986261ecf49` (14,163 Players, 22 signing keys, no trades) is reported as unidentified and not ranked. A wallet's rank by Players held shows on its binder and in the concierge (`get_mfl_squad_rank`, on the live count). Still open: who `0x6fec…cf49` is; a board by squad value (the census holds counts, not which Players).
4. **Rating at sale for old rows.** 42,417 of 112,985 Player sales carry no `overall_at_sale` (the backfill read traits only where the buyer still held the Player). The live lane is at 100 %, so 30-day prices are unaffected; the Market tab's rating filter misses those rows. **12-18:** by month the gap is 30–60 % of Player sales through October, ~11 % in November, ~0 since 11-26. The row cannot be recovered honestly (the rating AT SALE is not today's rating), so the Market tab now says so whenever a rating filter is set (`data-fact="rating-filter-coverage"`).
5. **Current age** (the remaining price lever) still waits on Trevor's choice of MFL API route (below).

## Player catalog and holders, read from the contract (2026-12-06)

- **Every Player's traits need no holder.** `MFLPlayer.getPlayerData(id)` + `MFLPlayer.resolveViewFromData(Type<MetadataViews.Traits>(), playerData:)` are public. `lib/flow-items/mfl-catalog.ts` reads 500 ids a script and writes `flow_items` through `mfl_player_catalog_apply` (pipeline `mfl-player-catalog`).
- **The daily walk owns no id range.** It REFRESHES the ids RPC knows, a seventh a day (`get_mfl_catalog_slice`), and DISCOVERS ids the squad census found in a wallet that `flow_items` lacks (`get_mfl_uncataloged_held_ids`). The first full walk (12-06) used two static ranges and missed 4,880 Players minted outside them. A backfill (`task=mfl-catalog`, from/to) walks every id in its range.
- **Read `supply_minus_known` in the run's `extra`:** the chain's `totalSupply` minus the Players in `flow_items`. What remains after discovery is Players in wallets RPC has never seen.
- **Rating changes** land in `mfl_player_rating_changes` (old, new, when the old value was read, when the change was seen). The first full walk compares against reads that can be months old, so only rows whose `old_read_at` is within ~8 days of `seen_at` say "changed this week". Not surfaced yet.
- **Which Players a wallet holds:** `mfl_wallet_holdings.player_ids`, from the daily squad census. `get_mfl_player_holder(id)` answers a Player page; `get_mfl_rating_rarity(overall)` gives the scarcity line.
- **Squad strength + the unpulled pool (12-06):** `mfl_refresh_squad_stats()` runs at the end of the squad census: best Player, best-11 average and 85+ count per squad; `mfl_unpulled_pool` holds what MFL's distribution account still has by rating band ("Waiting to be pulled" on the overview). RPC does not know which Pack type draws which Player, so no surface states odds.
- **Catalog browser (12-06):** /mfl/market "Every Player". It filters `mfl_player_facets` (narrow copy of rating / positions / age at mint, rebuilt daily), never `flow_items` — the wide table cost 5.5 s on a selective filter.
- **Risers (12-06):** /mfl/overview "Ratings on the rise" and a line on Player pages, from `mfl_player_rating_changes`; only changes whose old value was read within 10 days.
- **Age in comparables (12-06), both backtested (migration 20261206234516 header):** a fresh pull is compared by rating × age-at-mint band (`get_mfl_fresh_age_ladder`, `compValueForPlayer(…, ageAtMint)`); any other Player whose current age RPC has read has its range lowered by a multiplier that is below 1 and rests on 20+ sales (`mfl_age_multipliers`, `ageAdjusted`). ⛔ Do not apply a multiplier above 1: it put 51 % of sales under the "adjusted" p25. The listings board reads `get_mfl_listing_board_v2`.
- **Not built:** a board by squad value in dollars; current age for every Player (a Player ages only once it is in the game, so age at mint + a fixed offset is wrong — measured 12-06: within one id cohort the gap ran 0 to 12); finer age bands above 32.

## MFL's own API, read in Chrome — listings + current age (2026-12-06)

Trevor, 12-06 10:30 AM PT: "Scheduled read in chrome will suffice if there's no other open path." There is none: the API answers only the MFL app's origin in a real browser (sandbox and pg_net get Cloudflare 403; a rippackscity.com page is CORS-refused).

- **Reader:** `MFL_API_READER_SOURCE` (`lib/flow-items/mfl-api-reader.ts`), run on `app.playmfl.com` by a scheduled task in Trevor's Chrome. It asks RPC which Players to read, walks every page of `/listings?type=PLAYER` (50 a page, `beforeListingId` cursor), reads `/players/{id}` for the asked Players, and POSTs to `/api/public/mfl/api-sync`.
- **Auth:** a single-run token from `mfl_api_sync_begin()` (service role; 30 minutes; only its sha256 is stored). The route is under `/api/public` because the POST is cross-origin; it writes nothing without a token the database accepts, and answers CORS for `https://app.playmfl.com` only.
- **Limits (measured 12-06 10:35 AM PT):** `/players?limit` ≤ 100, `/listings?limit` ≤ 50. ⚠ 60 listing requests in 46 s got `/listings` refused for 8–17 minutes (still refused at 10:43 AM, answering at 10:52 AM) while `/players/{id}` kept answering. The refusal carries no CORS header, so the page sees "Failed to fetch", not a 429. The reader therefore spaces listing pages 3.5 s, waits 90 s once, then STOPS and reports the walk incomplete. Never retry a refused walk in the same run.
- **Census, not a feed** (`mfl_listings.complete_run_id`): a listing is "open" only if the latest COMPLETE walk saw it, the walk finished under 30 hours ago, and the Player has not sold since (`get_mfl_open_listings`). An incomplete walk publishes nothing and displaces nothing.
- **The census is the last 3 days of listings** (`MFL_LISTING_HORIZON_DAYS`, mirrored in `get_mfl_open_listings`, 20261206192207). First run 12-06 11:14 AM PT: 105 pages reached only 3 days back (4,593 open rows by page ~140, back to 12-02); the whole book would take about an hour, so a full walk would never complete. A walk is complete when it reaches a listing older than the horizon. First read: 4,030 open listings; 27 under the comparable middle half at age ≤ 28, 230 at every age — 203 of those 230 are aged 29+.
- ⚠ **The reader's tab must stay alive.** The first run died at ~11:24 AM PT when the tab was reloaded while the 11:13 AM lineup task was driving the same Chrome. The MFL task is scheduled away from it. A run that dies leaves its run row unfinished (no `pipeline_runs` row): read `mfl_api_sync_runs` for `finished_at is null`.
- **Board** (`/mfl/market#listings`, `get_mfl_listing_board`): open listings priced under the 25th percentile of what Players with the same rating + position group sold for (30 days, transfers out; fresh pulls against fresh-pull sales; ≥ 10 sales — the Player page's rating-only fallback is not used here). Default age ≤ 28, with "Show every age": age is not in the comparison yet and Players 29+ sold for ~0.6× younger ones at the same rating.
- **Current age** lands in `mfl_player_api` (from listings, and from `/players/{id}` for recently sold Players, `mfl_api_sync_targets`, 500 a run). Player pages show it.
- **Schedule:** scheduled task "RPC: MFL API read in Chrome (listings + ages)" (`trig_01HDbrz55x1i2pVfoi7Nzven`, created 12-06 11:31 AM PT, bound to Trevor's computer, automatic approval): 3:47 PM and 9:47 PM PT daily. It mints the token, opens one tab on app.playmfl.com, starts the reader by fetching its text from `/api/public/mfl/api-sync?reader=1` (`eval` works on MFL's page), polls, checks the run row, closes the tab.
- **Watch:** `pipeline_runs` `mfl-api-sync`, one row per FINISHED run; `ok` = the listings census completed. Cadence watch staged inactive (`20261206193132`) — arm it once scheduled runs have landed (30 h without success = the page's own staleness line).
- **Age, first read (12-06, 265 sales of rating 55+ Players whose age is known, price ÷ median of the same rating + position; a biased sample — Players listed again after selling):** ≤ 22: 4.4× (47) · 23–25: 2.0× (46) · 26–28: 0.9× (42) · 29–31: 0.6× (47) · 32+: 0.33× (83). Within an age band a fresh pull and an older Player sell alike (23–25: 2.0× vs 1.85×; 26–28: 1.0× vs 0.9×), so age explains nearly all of the fresh-pull premium. Too few and too selected to re-fit on; the Player reads fill that in.
- **Next:** once a few thousand sold Players have ages, re-fit comparables by rating × position × age band and backtest walk-forward against today's fresh-aware model before switching (the fresh flag may then be redundant). Put age into the board's comparison at the same time.

## MFL on Flow EVM / OpenSea — measured 2026-12-06, not built

Trevor asked on 12-06 whether RPC picks up Ballerz sales on OpenSea (it did not; `docs/strategy/collections/ballerz.md`, "Flow EVM and OpenSea"). The same read for MFL, from the EVM explorer at ~2:05 PM PT: all three MFL types are onboarded to Flow's VM bridge (Player `0x117cc97619c11f17333bd8229c50f0ccc600bf8c`, Club `0x1de931a87d389de298b150ff01d6dc3bd0b7d281`, Pack `0xd77da66125bb2d9ace3bd703b17a231eee9f093b`). Ever bridged: 46 Players (2 wallets, moved in July 2025, no OpenSea sale), 1 Club, 4 Packs. OpenSea sales: 3, all Packs, all accepted offers on 2026-06-05 and 06-07 for 1, 1 and 5 wrapped FLOW (cents). No lane was built: the blind spot is 3 penny Pack sales. Re-read with the same explorer calls if MFL announces OpenSea support; `lib/flow-items/evm.ts` is the pattern (holders from the token list, sales from Seaport transactions, accepted offers priced by `wflowPaid`).

## 12-11 pass — what is happening in MFL, and what shipped (Cowork cloud, 4:15 PM PT on)

Trevor, 12-11 4:15 PM PT: keep pushing the MFL roadmap — features specific to MFL and ones other collections have that MFL lacks; research recent MFL news.

**What MFL did since the 12-06 audit (read 12-11):**
- **Season 18** (Pro Manager) drew 566 leagues across 10 tiers, 6,270 clubs; Matchday 1 was the first week of November (@playMFL, Nov 2). Seasons run about six weeks, so a **season turn is due around mid-to-late December** — and every Player ages a year at a turn (see "Age change log" below).
- **MFL Arena** opened to everyone 10-27 (free, real-time, 90-minute matches, Gems currency). Pro players bought with $MFL can play Arena too but are locked to ONE mode per season by their first match; Arena pack players are not NFTs and cannot be traded. So Arena adds demand for tradeable pro Players, not new supply on chain.
- **Winterfest** 12-01 → 01-03: advent calendar, live Snow Brawls and Brawl Cups from 12-09, The Winter Crown (Swiss stage 12-26 to 12-28, final 12-30). Every Player in a Winterfest match is set to 75 overall, so ratings do not matter there. The Lucky Wheel can pay out "new players for your club" — expect deliveries that are not Pack openings.
- **Quick Sell** (since June): a Player sold back to MFL for $MFL. Checked 12-11 against "Not pulled yet": 1 of the 87,877 Players in MFL's distribution account has an RPC-recorded sale since 2025-12-29, so quick-sold Players are not landing in that account; the panel's claim holds. (The pool was 91,480 on 12-06: 3,603 fewer in five days.)
- MFL's official X handle is **@playMFL** (footer of news.playmfl.com) — closes the 12-06 "not confirmed" note on the X draft. News feed: https://news.playmfl.com/feed.xml (stopped at the 10-26 Arena post; Winterfest was announced elsewhere).

**The market since 12-03 (get_mfl_daily_activity, read 12-11 ~4:25 PM PT):** the busiest stretch RPC has recorded. Sales per day ran ~80–220 from 11-12 to 12-02 and 450–1,244 from 12-03 to 12-10 (4,950 Pack openings on 12-03; MFL's own Pack sales $12,866 on 12-09). Player prices by rating band did NOT move with it: medians last 7 days vs the 7 before were flat from 40 to 74 and 75–84 rose ~20 % (15 vs 12, 33.50 vs 28); 85+ is too thin and age-mixed to read. A "price movers" board was considered and NOT built: at this volume the only weekly moves are noise or age mix.

**Shipped:**
1. **"Day by day · 30 days" on /mfl/overview** — the per-day chart the other collections' Analytics pages have. Stacked bars of Players / Clubs / Packs resold / Packs sold by MFL in USD, Pack openings underneath, a last-7-vs-previous-7 line, and every day as a collapsed table. `get_mfl_daily_activity(p_days)` (`20261212002041`, 1,779 buffers for 30 days), `readMflDailyActivity` refuses a window with a missing day (a missing day must not render as a $0 day). Transfers out exactly as the 30-day totals.
2. **Age change log** (`20261212002555`): `mfl_player_api` is an upsert, so the season turn would have left no trace. A trigger now logs every re-read age change to `mfl_player_age_changes`; `get_mfl_age_turns(days)` lists Players re-read older/younger per Pacific day. Control 12-11: a rolled-back +1 logged one row.
3. **Link-preview cards for MFL items** (`/api/og/item`): a shared Player shows its own card art, rating and positions; a Club its logo (the `.png` twin of its `.webp`) and division. Before, every MFL item unfurled as the generic MFL card.
4. **Concierge:** `get_item_collection` returns the last 14 days day by day for MFL ("how busy has MFL been this week?").
5. **Packs MFL sold · 30 days** (`get_mfl_pack_drops`, `20261212004219`): MFL's own Pack sales by type with price, buyers and how many are already opened. 968 of 970 primary Pack sales had no template on the sale row (opened before the indexer read them); the type comes from `mfl_pack_mints`. 12-11 read: Standard Pack 339 sold ($16,087), Rare Pack 90 ($13,439; middle price $159.99, up from $127.99 at go-live), Limited Pack 478 ($6,901). Player link cards now show the whole card (portrait frame).
6. **Binder: Packs opened · 90 days** (`get_mfl_wallet_pulls`, `20261212010528`) — a wallet's openings by Pack type and the best Players MFL delivered to it, collapsed under the squad line. Top Shot's binder Packs tab, for MFL.
7. **Player pages: "Listed now"** (`20261212015218`): open listings of Players with the same rating and position group, this Player's own price first when listed, cheapest first, with age and an "On MFL" link — the edition pages' listings section, for one-of-a-kind Players. `get_mfl_open_listings` costs ~43k buffers / 16 s cold, so `mfl_open_listings_cache` holds the latest complete walk (4,150 listings at first fill), rebuilt by pg_cron `mfl-open-listings-cache` (:07/:27/:47) only when a newer complete walk exists; `get_mfl_similar_listings` reads it at ~1.2k buffers / 19 ms, drops Players sold since the walk saw them and says nothing when the walk is >30 h old. Copy: "listings created in the 3 days before RPC's last read". Verified live 6:00 PM PT on a 75 DEF (own $500 + 24 others from $6).
8. **Club pages: "Owner"** (`get_mfl_club_owner`, `20261212020341`): the holder (or the buyer of a sale after RPC's holder check) linked to the binder, and what that wallet holds — Players, Clubs, best-11 average, 85+ count, the 11 best. Worded as the wallet's Players, never the Club's lineup (MFL assigns Players to Clubs in the game). 3,498 of 3,498 Clubs have a holder and a counted wallet.
9. **Season-turn-aware ages** (`get_mfl_last_age_turn`, `20261212021256`): the start of the latest season turn, read from the age change log (first OLDER change within two days of the latest Pacific day with ≥ 200 Players re-read older). A Player page whose age was read before it says so ("Age N when read <date>, before MFL's season turn on <date>") and stops lowering the price range for that age. Null on 12-11 (no turn yet). Rolled-back control: 251 planted changes gave the planted start; at a 300 threshold, null.
10. **Concierge: Packs MFL sold** — `get_item_collection` returns `packs_sold_by_mfl` (types, sold, middle price paid, buyers, opened; never odds or worth).
11. **Age multipliers fit by age at sale** (`20261212024202`): when the latest season turn falls between a sale and the age read, the sale's band moves one year. Identical fit until a turn is seen.
12. **Two refreshers ~25× cheaper, same output:** `mfl_refresh_age_multipliers` 54 s → 1.2 s (`20261212024745`: comparables read from each rating + group's own time-ordered sales, not a scan of every sale — the 54 s sat inside a 90 s timeout and grew with the market) and `refresh_mfl_pack_returns` (hourly) 28 s → 2.2 s (`20261212025823`: per-type totals before the join; the per-opening join was a 76M-row nested loop). Both checked row for row against the old body.
13. **Binder: "Listed on MFL"** (`get_mfl_wallet_listings`, `20261212032833`): a wallet's listings from the latest census, cheapest first, the 20 cheapest shown collapsed; three states (ok / stale census / failed read).
14. **Concierge by id:** `get_item_collection` takes `playerId` (is it listed + the cheapest same rating/group, with ages) and `clubId` (holder by username + the wallet's counts; never "the Club's squad").
15. **Overview: "Biggest buyers · 7 days"** (`get_mfl_top_buyers`, `20261212033404` + `…034025`): every recorded purchase incl. Packs from MFL, one-cent transfers and MFL/excluded accounts out, each buyer linked to their binder with their biggest buy (a Pack named by its type). 12-11 read: 711 wallets, $78,368 in 7 days; the biggest buyer spent $1,873. Few MFL buyers have a username RPC knows, so most show as a short address.
16. **Perf read (pg_stat_statements since go-live):** the three comparables ladders were the biggest MFL readers by total time (~10,000 s), but at today's rate (~20 calls/hour behind the 10-minute per-instance cache) they cost ~30 s/hour — left as is. `mfl_refresh_squad_stats` (daily) touches ~2.2M buffers per run, mostly a cold index walk of 421k Players; a slim-table rewrite is the lever if it nears its 90 s timeout. `get_mfl_listings_status` is 86 ms warm (its 3.4 s mean was cold IO).
17. **Overview season-turn notice:** for 45 days after `get_mfl_last_age_turn()` reports a turn, the intro says MFL's season turned on that date. Nothing to switch on at the turn.

**12-12 morning read (7:40 PM PT 12-11 → 7:40 AM PT 12-12):** every listings-cache run succeeded (36 of 36; rebuilt once, on the 10:40 PM PT walk, 4,207 listings); the hourly Pack-returns refresh and the 5:24 AM PT multiplier fit ran on the new bodies; CI green on the last 8 commits on `main`. ⚠ **The "Players age a year at a season turn" premise behind items 9, 11 and 17 is not supported by the first data.** The age log caught 6 Players one year older among the 539 re-read at 10:18 PM PT 12-11, each last read 12-06/07. A turn would age nearly all of them at once; 6 of 539 over ~5 days is about the rate you would expect if each Player ages on its own date (539 × 5 / 365 ≈ 7). So MFL ages may move continuously, Player by Player. The turn detector needs ≥ 200 Players re-read older on one Pacific day, so it cannot fire on this trickle: items 9, 11 and 17 stay inert, and an age read days ago is at most a few days stale. A scheduled read on Mon 12-21 (this collection's Next list) settles it with two more weeks of the log.

**Next:**
- ⚠ **Superseded 12-24: the conclusion below is wrong (see the 12-24 pass).** **Read 12-21 (10:24 AM PT):** TRICKLE — every day shows a small share of re-read Players one year older, never a jump: older/re-read by PT day 12-11 6/2,197 · 12-12 73/2,155 · 12-13 12/1,235 · 12-14 32/807 · 12-15 20/643 · 12-16 16/546 · 12-17 0/0 · 12-18 10/456 · 12-19 8/208 · 12-20 4/481 (181 older, 0 younger in all; the re-read counts come from `read_at`, which keeps only each Player's LATEST read, so earlier days are undercounted and the shares are upper bounds). Each Player appears to age on their own date; a web search found no MFL doc on it. Turn detector `get_mfl_last_age_turn(200)` = null. Listings cache job 1004: 504/504 runs succeeded in 7 days; latest complete walk 12-20 10:20 PM PT (462 cached rows, ~12 h old — reader alive). Pack returns computed 10:03 AM PT (21 min old, fresh). pgss means (still include pre-12-11 runs): `refresh_mfl_pack_returns` 13.8 s over 521 calls, `mfl_refresh_age_multipliers` 16.5 s over 13 calls — not a clean read of the 12-11 speedups. **Next:** recommend retiring or rewording the season-turn copy (the Player-page "before MFL's season turn" line and the /mfl/overview notice), and re-deciding whether the age-multiplier fit should key on a turn at all — Trevor decides.
- The Chrome reader skipped its 12-11 3:47 PM PT run (no `mfl_api_sync_runs` row; 12-10's two runs completed). The 30-hour watch will flag a second miss. Walk length is growing with the market (136 pages on 12-08, 186 on 12-10, ~11 min at 3.5 s a page), still inside the 30-minute token.
- Season-turn liquidity: only if a turn does age every Player at once — read sales by age band across it.

## 12-24 pass — one way through Players, Clubs and Packs (Claude cloud, attended)

Trevor, 7:47 AM PT: "continuing to build out features, roadmaps, research, and feature parity for MFL … a smooth UI for navigating all of the MFL collections".

**Shipped (code only, no schema change):**

1. **One row on every MFL page: Players · Clubs · Packs · Sales** (`MflNavBar.tsx`, mounted in the collection layout above the jump links, so it holds its place). Addresses: `/mfl/market` (Players), `?view=clubs`, `?view=packs`, `?view=sales`; each has its own title, description and canonical. The binder does not show it: it already filters by the same three words.
2. **Clubs, browsable for the first time**: crest grid by division, with country, name / city search and sort. Reads `flow_items` whole-or-fail (3,552 founded Clubs), 10-minute cache.
3. **Pack types** as a grid, and **a page per Pack type** (`/mfl/item/pack-type/{id}`; re-releases merged by name + slots): MFL's price, sealed resale, typical return, MFL's own chances per slot, latest sales. Every Pack links to its type.
4. **Season strip** on the overview: transfer window, playoffs, Season 20 start, and sales a day with the window open against closed. Dates live in `lib/flow-items/mfl-season.ts` and are entered BY HAND from app.playmfl.com/competitions: **update them each season** (next: Season 20, January 19).
5. **Player ages count season turns** (see the correction below).
6. **Phone tables**: every MFL and BALLERZ table fits its columns (`rpc-table--fit`) instead of a 900 px floor that put ratings and prices off the screen.
7. **Binder** find + sort for collections of 12 or more, and a "Show all" past 60.

**⚠ CORRECTION: MFL Players DO all age at once, at a season turn. The 12-12 and 12-21 reads ("ages one by one", "retire the season-turn copy") were wrong.** MFL announced it for the Season 19 rollover (@playMFL, 12-06). In our log: all 198 age changes are exactly +1 and every one's old read is at or before 12-07 10:08 PM PT; of 1,725 Players first seen after 12-08 3:48 PM PT and re-read, **0** changed; of 160 seen only before it, 126 changed. So the turn sits between those two times. It read as a trickle because the age log began 12-11, days after the turn, and stale ages were re-read a few dozen a day. ~4,300 stored ages were a year too young; the pages now add the turns since each read. The lesson: a slow trickle of corrections is what ONE past step looks like through a slow re-reader; split on the OLD read's time before calling it a rate.

**Research (12-24):**

- **The market follows the transfer window.** 552 sales a day Dec 9–17 (open) against 75 a day Dec 19–23 (closed). Listings per walk fell from ~5,200 to ~600. A quiet market until **December 30** is the calendar, not a broken reader.
- Season 19: Matchday 1 Dec 16, playoffs January 15, Season 20 January 19 (app.playmfl.com/competitions).
- Season 19 Pack drop, 12-09, 460 Packs of Players 26 or younger: Kickoff $4.99 (100), Limited $14.99 (200), Standard $49.99 (130), Rare $159.99 (30).
- Winterfest runs to January 3; the Winter Crown Swiss rounds are Dec 26–28, final Dec 30.
- **RPC knows 3,556 of 11,537 Clubs** (it learns one when it trades). MFL's contract answers for every Club with no holder needed (`MFLClub.getClubData`, 500 ids in ~0.9 s). Chain, by division: D1 12 · D2 24 · D3 48 · D4 96 · D5 192 · D6 381 · D7 715 · D8 1,399 · D9 2,189 · D10 3,790 founded, plus 2,618 licences nobody has founded.
- Pack templates were last read 11-28 (108); no newer template seen in mints. Refresh: `flow-items-backfill.yml`, task `catalog`.

**First live read, 12-24 9:17 AM PT:** pages, titles and canonicals right at 390 and 1280 px, dark and light; an unknown Pack type answers 404 + noindex. **Two reads failed on their first visit and then worked:** the Clubs list (~3,500 scattered rows from a cold disk passed the 8 s bound) and the overview's recent sales (it counted all 175,006 sales to show 15). Fixed the same morning: one good Clubs list is shared by every server and kept when a refresh fails; the overview no longer counts.

**Feature parity with the edition collections (12-24, read from the code; ✓ live · ◐ partial · ✗ gap · — not applicable).** MFL is not a column in [feature-parity-2026-11-09.md](../feature-parity-2026-11-09.md): it has no editions, so half those rows do not apply.

| Surface | MFL | note |
|---|---|---|
| Overview, Market, Binder | ✓ | Binder is a live chain read |
| Browse every item | ✓ Players (421k) · ✓ Clubs (all 11,537, 12-24) · ✓ Pack types | |
| Item pages, sales history, share cards | ✓ | Pack type pages use the collection card |
| Prices | ✓ ranges from comparable sales, on purpose | the point price failed its backtest |
| Pack contents, chances, what came out, returns, resale | ✓ | per type since 12-24 |
| Search, concierge, dashboard tiles | ✓ | |
| Sitemap | ✓ | sections, Pack types, and Players / Clubs with a recent sale |
| Deals (Sniper twin) | ◐ | the Market's "Newly listed under what similar Players sold for"; listings are read twice a day from Chrome, too slow for a live deals page |
| Squad alerts (rating, division) | ✓ | 12-24, on `/alerts` and in the Binder |
| Price alerts | ✓ | 12-24, by position, rating, age and price; set on the Market. A watchlist of single Players: no, each is one of a kind and sells once |
| Portfolio value by day | ✓ | "Squad value by day" in the Binder, from 12-24; the week's change on the dashboard tile from 12-31 |
| Trophy cases | ✓ | Players and Clubs, 12-24; not in challenge cases |
| Trade room | ✗ | decided 12-24: not now. It needs a new signing transaction proven live by two wallets with real assets, and the room has no regular users yet |
| Insights board | ✓ | MFL Player Prices, 12-24 |

**Best next parity steps:** see Next below.

**Database (Trevor approved both 9:55 AM PT).** (a) is LIVE since 9:56 AM PT (`20261224175646`); (b) since 10:23 AM PT (`20261224182350`): (a) season turns recorded and detected in the database, so the price model's age bands count them too, not only the pages; (b) every Club, a promotion / relegation log, Club ownership from the daily census, and per-Pack-type pull ratings and best pulls.

**Age fit re-run on the turn-aware body, 12-24 10:00 AM PT** (price against same rating + position, youngest band to oldest; before → after): 3.500 → 3.333 · 2.000 → 2.000 · 1.333 → 1.250 · 1.000 → 0.914 · 0.500 → 0.500, over 9,336 sales.

**Club reader (built 12-24, `lib/flow-items/mfl-clubs.ts`, `?mode=mfl-clubs`, daily 5:47 AM PT, pipeline `mfl-club-catalog`).** Reads every Club from MFL's contract in one ~14 s walk: 11,537 found, equal to the contract's own totalSupply (8,919 founded, 2,618 licences nobody has founded). Founded by division: D1 12 · D2 24 · D3 48 · D4 96 · D5 192 · D6 384 · D7 720 · D8 1,416 · D9 2,208 · D10 3,819 (the earlier probe above missed 73 ids). The same run rebuilds `mfl_pack_type_stats`. The daily squad census now keeps WHICH Clubs a wallet holds, so a Club that never traded has an owner. By hand: `flow-items-backfill.yml`, task `mfl-clubs`.

⚠ **`mfl_club_division_changes` on its FIRST walk compares with reads as old as the Club's last trade**, so those rows span more than one season turn. From the second walk on, a row is one day's change.

**First production run, 12-24 10:57 AM PT:** 11,537 offered and written, 7,981 new to RPC, 0 failed batches, 26.5 s; 19 Clubs in a different division from their last read (all read Nov 28 – Dec 4 PT, so across the Season 19 turn). The census just before it found the holders of 8,290 Clubs. Live at 11:00 AM PT: the Clubs section counts 8,919 founded, division by division equal to the chain; search finds Clubs that never traded and no licences.

**Second batch, 12-24 (Trevor 11:06 AM PT: "Do it all").** Migration `20261224190922` + code:

- **Sitemap:** the Clubs, Packs and Sales sections and all 70 Pack type pages (segment 10). Clubs with a recent sale were already in; the other Club pages are reachable from the Clubs section but are not submitted (thin until they trade).
- **Promoted and relegated:** a panel in the Clubs section and a line on each Club's page, from `mfl_club_division_changes` (`get_mfl_division_moves`, 45-day window). Today it holds 6 up and 13 down. ⚠ That is only the Clubs RPC happened to have read before the Season 19 turn and not since, not the whole turn. January 19 is the first turn it will see in full.
- **Squad value by day** (`mfl_squad_value_daily`): the Binder's squad estimate for every squad RPC has found, once each morning, inside the `mfl-club-catalog` run (after the census and the Player catalog). The price list comes from the Binder's own pricing function (`lib/flow-items/mfl-squad-value.ts`), and SQL only adds up, so the two share one price model. ⚠ They can still differ a little: the Binder reads each Player's rating live, the daily row uses the weekly catalog read (up to 7 days old, 14 if a day is missed; about 4 % of Players change rating in a week). First run 12-24: $334.26 on both sides for one squad, $127.25 against $127.71 for another (one Player, 56 stored, 57 live). No day is written from an incomplete price list. Forward only from 12-24: past holdings are not known.

**Third batch, 12-24 (Trevor 12:15 PM PT: "Yes do it all"), code only:**

- **MFL Player Prices** (`/insights/mfl-player-prices`, JSON `/api/public/insights/mfl-player-prices`; read `lib/insights/mfl-player-prices.ts`). First numbers, 30 days to 12-24: just-pulled Players sold for 1.8× everyone else at ratings 45–54, 3.5× at 55–64, 3.8× at 65–74, 3.9× at 75+, at the same mix of ratings and positions. ⚠ Not all freshness: pulled Players are younger, and the page says so. By age when sold, against the same rating and position: 3.3× at 22 or under, 2.0× at 23–25, 1.25× at 26–28, 0.91× at 29–31, 0.5× at 32 or over.
- **The daily Player read takes the seventh read longest ago**, so a missed day (12-19) is caught up the next morning. Every seventh then runs one day later than before; the weekly cycle is unchanged.

**Fourth batch, 12-24 (Trevor 1:43 PM PT: "Keep going"), code only: trophy cases take MFL Players and Clubs.** Picker chip, pin route, slab, share cards, PDF. `lib/trophy/mfl-item.ts` (ids, links, words; client-safe) and `lib/trophy/mfl-trophy.ts` (wallet pool, ownership check, daily refresh). Nothing shown is taken from the request, as with Panini cards. A sold Player stays pinned until its owner removes it: MFL holdings are not in the wallet index, so the slab's "no longer held" note cannot speak for them.

**Fifth batch, 12-24 (Trevor 5:54 PM PT: "Yes do it all"): squad alerts.** Migration `20261225020011` + code. One alert per saved wallet, daily or weekly: a Player's rating changed, a Club changed division. Message text `lib/alerts/mfl-squad-format.ts`, route `/api/alerts/mfl-squad`, page pieces `components/alerts/MflSquadAlerts.tsx`. "Changed this week" in the Binder (`lib/flow-items/mfl-changes.ts`) reads the same function, for any wallet looked up.

- **Who it helps:** squads that are being played. In the week to 12-24, 1,333 of 4,414 squads had at least one change (12,022 Players, every one of them up; median 4 a squad). Of the squads holding a Club it was 1,221 of 2,195; without one, 112 of 2,219. None of the 10 MFL wallets saved on RPC has had a change since the log began on 12-06.
- **Every one of the 20,013 changes logged since 12-06 is upward.** Whether ratings ever fall is not known; the text covers both.
- **January 19 is the first real test for Clubs:** a season turn moves many divisions at once, in one morning message.

**Sixth batch, 12-24 (Trevor 8:43 PM PT: "Yes do it all"): price alerts, the tile's week, Packs on phones.** Migration `20261225045250` + code. An MFL Player is one of a kind, so the alert names a kind of Player (`lib/alerts/mfl-listing.ts`; route `/api/alerts/mfl-listing`; form `components/alerts/MflListingAlerts.tsx`). It reads `mfl_open_listings_cache`, so it is as fresh as the twice-daily listings read (about 4:19 and 10:19 PM PT) and says so on the form. It never names the reader's own listing or one RPC has since seen sold. The tile's week is `squadWeek` in `lib/flow-items/mfl-squad-value.ts`. Short addresses (`/mfl/players`, `/clubs`, `/packs`, `/sales`) redirect in `next.config.ts`. First real message: December 24, about 11:15 PM PT, on all three channels.

**Next (each has a scheduled task of its own):** ✅ first unattended run read 12-25, 7:12 AM PT: all good (Players slice 2 of 7: 60,841 read, 3,412 ratings changed; Clubs 11,537 of 11,537, 0 failed, 0 division changes; 70 Pack types; 4,416 squads valued at $2,428,829 against $2,434,569 on 12-24, −0.2%; the one squad alert checked at 6:29 AM PT, nothing changed, no message) · ✅ one week on, read 12-31, 10:30 AM PT: eight days of squad values, none missing; the tile's week works (@jamesdillonbond +$4.60, $333.67 to $338.27); alerts-dispatch ok on 125 of 125 runs in 30 hours, listings read 10:22 PM PT 12-30. No collector but @jamesdillonbond uses MFL alerts: 1 active squad alert, 0 price alerts (the one that sent 8 messages on three channels, 24 of 24 sent, last fired 12-28 4:59 PM PT and is gone). Player sales 173 on 12-30 and 76 by 10:15 AM on 12-31, against 59 a day 12-19 to 12-29 and 398 a day 12-09 to 12-17 (⚠ the 552 and 75 above count every MFL sale, MFL's own Packs included; on that count 12-30 was 506, of which 295 were Packs sold by MFL). ⚠ Open: the season strip marks December 30 as past but still says "Transfer window reopens"; smallest fix is a past-tense label for a past date in `lib/flow-items/mfl-season.ts` · Season 20 (January 20, 10:38 AM PT: the new calendar, the first full division turn).

## UI flow

- **Discovery:** the collection switcher, top-nav Collections menu, footer and sitemap list MFL with a BETA badge (`listedCollections()`). Home, About, Help, the login tagline and the root description do NOT name MFL: their copy promises live FMV and pack EV, which MFL does not have (`publishedCollections()` = edition grain only; pinned).
- **Overview** → last-30-day sales by Players / Clubs / Packs (with MFL's own primary Pack sales called out), the "Player prices by rating" ladder, recent and top sales.
- **Market** → every recorded sale, filter by type and rating range, sort by recency or price.
- **Item page** → traits read from the holder, comparable-sales value with its basis, full sales history with Flowscan links.
- **Binder** → its own wallet box (the shared wallet band goes to `/share`, which has no MFL rows, so it is suppressed on item-grain collections); a wallet's Players / Clubs / Packs read live from chain (1,364 items in ~2 s), Players valued by comparables.

## Go-live checklist (status at writing)

- [x] Data lane live, every tick ok, cadence watch armed.
- [x] Catalog: 108 pack templates.
- [x] Backfill 2025-12-29 → live cursor (dispatch-only workflow, 2 slices, 429 back-off).
- [x] Pages built, rendered and screenshotted locally (desktop + 390 px), anon access, honest metadata, no data consumer fans out to item grain.
- [x] Comparable-sales backtest read → range, not a point price (above). Migration `20261129000500` applied 2026-11-28 4:08 PM PT (Trevor approved).
- [x] `published: true` + BETA 2026-11-28 5:25 PM PT, deployed, rendered QA on production (1280 + 390, signed out; 0 overflow, 0 page errors). Unknown item ids serve noindex.
- [x] **Signed-in QA — missed at go-live, done 2026-11-29.** The signed-out QA above could not see two defects Trevor hit on his phone: the binder asked a signed-in collector for a wallet (it read only `?wallet=`; fixed 9ed0426) and every Player card was blank (MFL art host `d13e14gtps4iwl.cloudfront.net` not in the CSP; fixed bd8e436). ⚠ For the next collection: QA the Binder SIGNED IN on a real account, and check every new image host against `proxy.ts` img-src + `CSP_ALLOWED_IMAGE_HOSTS` (architecture-notes.md, end).

## Next (in order) — updated 2026-11-29 evening

### 12-06 read — one-week check of the 11-29 work (scheduled task, 2:40 PM PT)

Read-only; nothing changed.

- **Pack-returns refresh: healthy.** `pipeline_runs` keeps ~73 h, so the window readable from 11-29 6 PM PT starts 12-03 10:43 AM PT: 456 `flow-items-indexer` runs (455 ok), 76 hourly runs carry `extra.pack_returns`, **76 `{rows}`, 0 `{error}`**. There is no `mfl-pack-returns-refresh` pipeline (no `pipeline_runs` row, no pg_cron job, no reference in the repo) — the refresh runs only inside the indexer. `max(computed_at)` 2:03 PM PT, 35 min old; 23 rows.
- **Live page** (`/mfl/overview`, rendered DOM 2:40 PM PT): "What MFL Packs returned" renders a 14-row table with "Sealed resells for" and the Club Pack note, "Updated 36 min ago". Rows (sealed resale · typical return · openings): Common Player $2.00 · $1.90 · 4,930/5,015; Common 50-54 $3.00 · $2.08 · 958/982; Uncommon Player $21.00 · $18.58 · 857/857; Limited Player $7.00 · $5.60 · 652/653; Rare Player $100.50 · $63.33 · 299/299; Limited Pack (MFL $11.99) $19.00 · $9.61 · 285/290; Standard Pack ($39.99) — · $29.15 · 207/214; Limited 60-64 $11.00 · $7.18 · 193/194; Uncommon 70-74 $40.00 · $34.38 · 116/117; Kickoff Pack ($4.99) $9.00 · $4.65 · 100/103; Limited 55-59 $5.00 · $4.60 · 91/95; Uncommon 65-69 $15.00 · $16.41 · 69/70; Rare Pack ($127.99) — · $92.15 · 60/61; Rare 75-79 — · $63.33 · 55/56.
- **Fresh-pull Player pricing, out of sample** (sales ≥ $1, 11-30 → 12-05 PT, each priced from the 30 days before its PT day, transfers ≤ $0.02 out of the comparables as production now does, exact rating + position bucket with ≥ 3 sales — the rating-only fallback not replicated):

| group | sales (priced) | inside p10–p90 | inside p25–p75 | Σ sold ÷ Σ mean | baseline Oct 1 → Nov 28 |
|---|---|---|---|---|---|
| fresh pulls | 401 (350) | 72.0 % | 52.3 % | **1.164** | 73.3 % / 49.5 % / 1.05 |
| other Players | 744 (727) | 78.1 % | 57.1 % | **1.252** ⚠ | 86.2 % / 60.2 % / 1.03 |

  ⚠ Other Players' Σ is outside 0.85–1.20, but it is **three sales**: accepted offers of $1,175 (rated 72, comparable mean $13.47), $740 (rated 40, $2.05) and $535 (rated 44, $0.70) on 12-03/04, among a small set of wallets that also trade with each other (`0x6b0fc2…` bought one and sold another). Leaving out the top 1 % of sale ÷ mean: **others 0.95, fresh 1.01**. Per day the ratio swings 0.86–1.67 (12-03, the 4,950-opening day, is the high). The containment shares sit below the Oct–Nov baseline because those were measured with the $0.01 transfers padding the bottom of every range (see the 12-06 audit; its 14-day read had 73.3 % / 65.5 % over all real sales). No age-based pricing has shipped (age is still only displayed), so there was nothing else to score.
- **Fixed 12-06 ~3:50 PM PT — payments out of prices (`20261206233321`, `PAYMENT_MIN_USD` / `PAYMENT_MEDIAN_MULTIPLE`, `isPaymentSale`).** Followed up the three offers: 24 Player sales in 60 days were priced at ≥ 50× their rating + position median and ≥ $50 (a 43-rated 37-year-old MID $800, a 43-rated DEF $2,000, a 40 FWD $740), 18 of them accepted offers, recurring among the same few wallets — the mirror of the penny transfers, 7.1 % of all Player USD. Only one sale sat between 30× and 50×; the 10–30× band is real high-rated prices (80 FWD $430 vs $27.80). They barely moved the ranges but wrecked the AVERAGE that sums squad estimates and values pack openings: 44 MID mean $43.10 vs median $0.28, 41 FWD $60.09 vs $0.12, 72 FWD $140.62 vs $15.00. Both comp ladders now leave them out. Walk-forward on the same window, scored on non-payment sales: other Players Σ 0.954 → 0.975, fresh 1.040 → 1.048, containment unchanged (78.9 / 57.6 %, 72.6 / 52.7 %). Sale tables still list them as sales (they happened); only comparables drop them. Cost: the fresh ladder reads 7,783 buffers / 146 ms against 6,599 / 127 ms before (+18 %, both measured through a function wrapper; `20261206234601` tidied the group computation). Live means after the apply: 44 MID $43.10 → $0.63, 72 FWD $140.62 → $11.33, 41 FWD $60.09 → $0.11. Production caller checked: the 4:03 PM PT indexer refresh wrote 23 rows in 18.1 s (today 10–41 s); the page re-rendered with typical returns a little lower where payments had leaked into fresh averages (Limited Pack $9.61 → $8.61, Standard Pack $29.15 → $27.91, Limited Player $5.60 → $5.38).
- **Minimum openings (`PACK_RETURNS_MIN_VALUED = 50`), split-half re-run** (30 days, values at today's fresh ladder, 1,000 samples of 50 drawn WITH replacement from the older half; 10 types with ≥ 100 valued openings). Share within ±25 % of the newer half's median: Common Player 100 %, Uncommon 70-74 100 %, Rare Player 100 %, Common 50-54 99.8 %, Limited 60-64 98.8 %, Uncommon Player 98.2 %, Standard Pack 96.6 %, Limited Player 91.2 %, **Limited Pack 86.8 %**, **Kickoff Pack 54.8 % (worst)**. Both failures are a shift between the halves, not sample size: Kickoff's older-half median is $5.15 against $4.21 newer (100 openings, so the older half is only 50 and every sample is a resample of it); Limited Pack $8.88 vs $10.09 at 285 openings (its row merges re-released templates 52 and 98). A higher minimum cannot fix a shift — raising it to 100 would hide five low-volume rows and still fail Limited Pack. **Recommendation: keep 50**; if the shift matters, try a shorter window or splitting re-released templates, not a bigger minimum. Not changed.
- **Sealed resale ÷ typical return** (≥ 20 resales in 30 days): Common Player 1.05, Uncommon Player 1.13, Limited Player 1.25, Common 50-54 1.44, Limited 60-64 1.53, Rare Player 1.59 — inside 11-29's 1.04–1.6 — and **Kickoff Pack 1.94** (25 resales at $9.00 against MFL's $4.99 price and a $4.65 typical return; above the range).

Done since this list was first written: Dashboard tiles (11-28; checked signed in on Trevor's account 11-29 10:30 PM PT — Players, Squad est. and Clubs match the binder), signed-in binder opens the saved Dapper wallet + Player art CSP (11-29), concierge `get_item_collection` (11-28) and the every-tool sweep (12-05: the other 39 concierge tools, each called with `collectionId: "mfl"` through the real route, answer `item_grain_collection` and make no read; `get_item_collection` scopes every read to MFL's UUID), Club prices by division (11-28), pack value as measured openings (11-29, "What MFL Packs returned"), traits coverage (100 % on the live lane), fresh-pull Player pricing (11-29).

**Club Packs — decided 2026-11-29, no attribution needed.** Every Club Pack template that is actually opened holds exactly ONE Division 10 Club (slot odds 100 %; templates 68, 87 — 581 openings ever, 10 in the last 30 days). So a Club Pack's contents are priced by the "Club prices by division" table, and the pack-returns section says so instead of listing it (10 openings would not clear the 50 minimum anyway).

**Sealed resale (2026-11-29).** `get_mfl_pack_resale(30)` beside pack returns: median of sealed-pack secondary sales at ≥ 5 resales, "—" below; a failed read drops the column and says so. Sealed packs resell somewhat above what openings returned (Uncommon Player $24 vs $18.25, Rare Player $109 vs $73.25) — the gamble premium.

1. **History before 2025-12-29** and **BALLERZ NFT ids for the other ~9,850 Ballers** from Dune when credits renew (2026-12-14) — own scheduled task, 12-16.
   - **12-16 run (scheduled task, 11:41 AM PT): nothing loaded, no Dune credit spent.** The Dune cycle that renewed 12-14 was already used up: 3,999.999 of 4,000 credits by the end of 12-15 PT (mostly Top Shot / All Day wallet-ledger and pack-reveal queries: 9304903 1,752, 9305074 667, 9302464 335, Top Collector censuses 421). The task's rule is to leave 1,000 in the cycle, so even the sizing query could not run. Next cycle starts **2027-01-13 4:00 PM PT**. BALLERZ is closed (checkpoint census, 12-06) and needs no Dune.
   - **Sizing from RPC's own rows (no Dune):** `flow_item_sales` for MFL holds 9.6k–30k sales a month since 2026-01 (Jan 13.5k, Jun 30.1k peak, Nov 7.4k). If 2023–2025 ran at a similar rate, pre-2025-12-29 history is on the order of 300k–500k sale rows. Dune cost guide from this cycle: one full-history `flow.cadence_events` scan cost 57–183 credits.
   - **Plan for the 2027-01 cycle:** (a) sizing — one query on `flow.cadence_events` (partition `block_date`; columns `topics`, `data`, `block_height`, `transaction_hash`, `log_index`), counting per month the storefront v1 / v2 and OffersV2 sale events whose NFT type is `A.8ebcbfd516b1da27.MFLPlayer|MFLClub|MFLPack.NFT`, `block_date < 2025-12-29`; expect ~60–180 credits. (b) If (a) leaves ≥ 1,000 credits after a load estimate of about the same again, export the rows as monthly chunks. (c) There is no Dune export path into `flow_items` yet: the backfill workflow reads from an access node and starts at block 137,390,342. The load needs a new `task: dune` mode in `.github/workflows/flow-items-backfill.yml` that pages a saved Dune query's results through the API and hands each event to the SAME sale mapper the live lane uses (`lib/flow-items/ingest.ts`), so prices, payment filtering (`isPaymentSale`, since 12-06) and the penny-transfer rule apply unchanged. Build and test that mode before spending credits. Traits for those sales will mostly be missing (traits are read from the current holder).
2. **One-week health read** of the fresh-pull pricing, pack-returns refresh and minimum — own scheduled task, 12-06.
3. **MFL's own API — Trevor approved using it 2026-11-29 7:45 PM PT. Findings the same evening:**
   - It is `https://api.playmfl.com` (what app.playmfl.com calls): `/players/{id}` → metadata (firstName, lastName, overall, positions, **age = CURRENT age**, attributes, nationalities, height, preferredFoot), ownedBy, activeContract (kind, status, revenueShare, startSeason, nbSeasons, club), energy, hasPreContract; `/players?limit=` lists Players; `/listings?type=PLAYER` lists marketplace listings; also `/players/{id}/experiences/history`, `/observations`, `/matches/stats`.
   - **Why fresh pulls sell 2–4× higher: current AGE.** 200 recent sales (rating 55–75; 100 fresh, 100 other), price ÷ median of the same rating + position: fresh ≤22 4.0× (31), 23–25 2.2× (40), 26–28 1.4× (27); other 23–25 1.5× (13), 26–28 1.25× (22), 29+ 0.6× (62). Median current age: fresh 23, other 30. Contract status: no effect (97 % contracted either way). A smaller fresh bump remains within an age band.
   - **Current age cannot be derived on-chain:** current age − `ageAtMint` ranged 0 → 17 years with no monotone relation to mint order (13 Players checked). So an age-aware model needs the API.
   - **Reachability: production cannot read it.** The cloud sandbox and the database (pg_net) both get Cloudflare 403 / gateway errors; it answers in a real browser. Sending browser-like headers from a server was refused as circumventing their access control and must not be tried. Legitimate routes: (a) ask MFL for developer / API access (best — needed for a production lane); (b) a scheduled read in Trevor's own Chrome (the Fast Break sync pattern) for the Players that matter — recently traded + saved-wallet holdings, ~10–15k ids, paced, MFL rate-limits (the app returned 429 to the sandbox).
   - **Next once a route exists:** add `current_age` (+ read time) to `flow_items` players, then re-fit comparables by rating × position × current-age band and backtest walk-forward against today's fresh-aware model (fresh Σ 1.05 / others 1.03) before switching.
