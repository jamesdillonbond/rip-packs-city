# Feature parity across collections — one matrix (read 2026-11-09 ~10:15 PM PT)

> Dated snapshot; re-derive any number before quoting. This file is the **cross-collection rollup**. The per-collection matrices carry the evidence for each cell and win over this file where they disagree: [panini.md](collections/panini.md) (10-25/26, 11-04), [nfl-all-day.md](collections/nfl-all-day.md) (10-26..28), [disney-pinnacle.md](collections/disney-pinnacle.md) (10-26), [candy-mlb.md](collections/candy-mlb.md) (10-26, 11-08). Golazos and UFC had no matrix before tonight; their columns are read from the registry, the live routes and their roadmap files. Canonical plan: [roadmap-2026-10-17.md](roadmap-2026-10-17.md). Defects: [known-issues.md](../reference/known-issues.md).

**Why this file exists.** Trevor, 11-09: "make sure that you've updated the roadmaps for all of our features and supported collections … as we try to get as much feature parity support across all of our collections." Six files each compared one collection with Top Shot; nothing showed all seven side by side, so a gap that is open on three collections read as three unrelated lines.

**Legend.** ✓ live · ◐ partial (see note) · ✗ gap we could close · — not applicable (the collection has no such thing upstream, or Trevor decided against it; the note says which).

> **2026-12-24, late night:** Top Shot gained What a Trade Ticket Buys (`/insights/topshot-rewards-store`) and store purchases in wallet history. No other collection sells Moments for tickets.
>
> **2026-12-24, night:** NFL All Day gained Road to the Super Bowl (`/insights/allday-playoff-race`: teams still alive, their Moment sales, what past playoff runs did to prices). Top Shot has no twin; the same method would work for the NBA playoffs in April.
>
> **2026-12-24:** NFL All Day gained Big Weeks (`/insights/allday-big-weeks`, the Big Nights twin, with a "your players" lookup Top Shot's lacks) and a proven Founding Collector chip on profiles. Its team and player Top Collector boards have run on a full-holder census since 12-14; edition Top Owners fills with the 01-18 census (collections/nfl-all-day.md, 12-24 section).
> **2026-12-24, noon:** Candy's pack value covers a second pack (All-Star Game) and a third that waits for prices (Postseason). Evening: 122 single-comic DC packs and 17 Super Power Pack series too.
> **2026-12-24:** Candy gained a collection browser (`/candy-mlb/browse`), previous / next and issue / season hops on set pages, and mirrored card art. It is the counterpart of the series pages and of Panini's `/product` index.
> **2026-12-24:** Panini gained a browse bar on every page and a card-art products gallery (search, league, line, season, sort), and one product narrows Market, Sniper and Packs.
> **2026-12-11 evening:** Panini also gained New Collectors (`/insights/panini-new-collectors`, the Top Shot New Collectors twin, by month), a per-username "one card away" card on the Sets tab, Set Completion on product pages and a Newest products card on the product index.
> **2026-12-24:** UFC column re-read (six cells; it was still written as a closed archive). Top Owners and ask alerts closed the same day. Hot Floors re-measured: no UFC edition sold 3 copies in 30 days, so the board would be empty; bar is 3 sweeps in 30 days ([ufc-strike.md](collections/ufc-strike.md)). Evening: parallel printings and "Close to completing" closed, the insights-chip cell read.
>
> **2026-12-11:** Panini gained Set Completers (`/insights/panini-set-completers` + a "Closest to Completing" section on set pages), the twin of Top Shot's board — counts are floors read from Panini's serial pages.

## 1. Tabs (from `lib/collections.ts` `pages`, read by script tonight)

| Tab | Top Shot | All Day | Pinnacle | Golazos | UFC | Panini | Candy |
|---|---|---|---|---|---|---|---|
| Overview · Collection · Sets · Analytics | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| Market | ✓ | ✓ | ✓ | ✓ | — closed market | ✓ | ✓ |
| Packs | ✓ | ✓ | ✓ | ✓ | — no pack data | ✓ | ✓ |
| Sniper | ✓ | ✓ | ✓ | ✓ | ✓ live Aptos asks (back 11-26) | ✓ | — by decision (10-26) |
| Pack Sniper | ✓ | ✓ | — packs are not resold (0 listed, 10-26) | ✗ no priced pack rows (0 of 32, 10-17) | — | — 0 of 351 listed packs clear their floor (10-25) | — |
| Hot Floors | ✓ | ✓ | ✓ | ✗ | — | ✓ | — trading again, but 3 sweep sessions in 30 d (re-read 11-23) |
| Play · Challenges | ✓ | — no All Day quests on Atlas (10-28) | — | — | — | ✓ Challenges and Crafting `/challenges` (12-24); no Play hub | — |
| Product index (series counterpart) | series pages | series pages | series pages | series pages | series pages | ✓ `/product` | ✓ `/browse` (12-24) |
| Team pages (`teamPages`) | ✓ | ✓ | — characters | ✓ | — | ◐ via franchise hubs | ✓ |

## 2. Entity pages

| Surface | Top Shot | All Day | Pinnacle | Golazos | UFC | Panini | Candy |
|---|---|---|---|---|---|---|---|
| Edition: FMV, chart, sales history | ✓ | ✓ | ✓ | ✓ | ✓ Flow + Aptos (11-26) | ✓ | ✓ |
| Edition: listings / % listed | ✓ | ✓ | ✓ | ✓ | ✓ Aptos (12-06) | ✓ | ✓ |
| Edition: offers | ✓ | ✓ | — none exist upstream (10-26) | — none exist upstream (07-28) | — | ✓ | ✓ |
| Edition: Top Owners | ✓ | ✓ top 5 from the monthly census (built 12-24, first rows 01-18) | ✓ (≥ 95 % attributable pins) | ✗ not built | ✓ exact, Aptos (12-24) | ✓ counts only | ✓ exact (census) |
| Edition: found in packs | ✓ | ✓ | ✓ | ◐ | — | ✓ by product | ✓ odds on every 2026 set and 17 DC3 Super Power Packs (12-24); older MLB packs' contents are unpublished |
| Edition: special serials | ✓ | ✓ | ✓ serial premium | ◐ | ✓ owners from the Aptos census (12-24) | ✓ | ✓ |
| Edition: parallel printings ladder (row added 11-23; n/r = not re-read) | ✓ | ✓ (12-11, Other Versions of This Play, with the premium over the widest version) | — render grain | n/r | ✓ (12-24: the 35 Moments with a 1 of 1 Origin) | ✓ (11-23, product + player + card number + family) | ✓ (10-26) |
| Edition: "Featured in Insights" chips (row added 11-23) | ✓ | ✓ (10-26) | ✓ (11-23) | ✗ no chip branch in the edition page | — no public board has a UFC leg to point at (12-24) | ✓ (11-23: deals, sealed, floor move, bid vs floor) | ✓ (10-26) |
| Edition: ask history | ✓ | ◐ | ✓ lowest-ask line on the pin chart (11-23; tracked since 10-19) | ◐ | ◐ recording since 12-24 | ✓ | ✓ (from 10-26) |
| Edition: price alerts | ✓ | ✓ | ✓ | ✓ | ✓ ask alerts work since 12-24 (offered before, never fired) | ✓ | ✓ |
| Player / character page + season stats | ✓ | ✓ | ✓ character | ✓ (ESPN box scores, 11-08) | ✓ UFC record, next and last fights (12-11) | ✓ (season stats via the ESPN crosswalk, 11-23) | ✓ |
| Player checklists (10-31) | ✓ | ✓ | ✓ character checklist (11-23, render grain) | ✓ | ✓ | ✓ by Panini username (11-23) | ✓ |
| Team checklists | ✓ | ✓ | ✓ franchise checklist (11-23) | ✓ | — | ✓ franchise hub Panini panel, by username (11-23) | ✓ |
| Cross-collection player / franchise hubs | ✓ | ✓ | — | ✓ | ✓ | ✓ | ✓ |

## 3. Wallet, trading, concierge

| Surface | Top Shot | All Day | Pinnacle | Golazos | UFC | Panini | Candy |
|---|---|---|---|---|---|---|---|
| Collection tab input | Dapper address / username | same | same | same | same | Panini username | Solana address |
| Portfolio value by day | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| "Close to completing" sets | ✓ | ✓ | ✓ | ◐ | ✓ (12-24, live Aptos asks, cheapest first) | ✓ | ✓ |
| Trophy cases / pins | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ MLB only (11-09) |
| Sealed packs held (row added 12-24; n/r = not re-read) | ✓ | ✓ | n/r | n/r | — no packs | ◐ count only | ✓ every product, with asks (12-24) |
| Trade room (`/trades`) | ✓ | ✓ | ✗ not tradeable here | ✓ | ✓ | — no wallet concept | — Solana |
| Trade-in finder | ✓ | — Top Shot product | — | — | — | — | — |
| Concierge: FMV, deals, wallet, sets, packs | ✓ | ✓ | ✓ | ✓ | ✓ incl. the fight card (12-11), recent Aptos sales and top owners (12-24) | ✓ | ✓ |
| Concierge refuses rather than substitutes Top Shot rows | n/a | ✓ (10-26) | ✓ (10-26) | not re-probed | ✓ (11-10) | ✓ | ✓ (10-26) |

## 4. Insights boards with a leg per collection

Top Shot has every board. Legs elsewhere: **All Day** — deals, top sales, trophies, market cap, market pulse, pack sniper, account value, special-serial owners, buyback, offer-spread, first-mint, rookies (NFL 2025), squeeze, set-squeeze, squeeze-check, TC report, market index, serial premiums. **Panini** — squeeze (with Bid vs Floor, Floor movers and — since 11-23 — Rookie cards tabs, deep-linkable by `?tab=`), deals, premiums. The RPC Index leg was measured and declined 11-23 (whole-dollar daily medians; see collections/panini.md). **Pinnacle** — top sales, hot floors, deals, scarcity, trophies, **pack reality, RPC Index (`/insights/pinnacle-market`), serial premiums, squeeze (all 11-23)**. **Candy** — its own `/insights/candy-mlb` (scarcity, serials, holders, deals, offer spread, and — since 11-24 — a **Floor movers** tab that stays empty by design until the 12-01 lane row, because OpenSea asks joined the book 11-23), trophies, **serial premiums (`/insights/candy-serial-premiums`) and listed-share squeeze (`/insights/candy-squeeze` for the 2026 sets, `/insights/candy-squeeze/set/<id>` for every other verifiable set) (both 11-23 evening)**. Candy's book now holds **Magic Eden and OpenSea** asks and offers (OpenSea read key-free from the chain since 11-23/24) and its sales carry `opensea` for the 7Aru program; Tensor's book is not read (measured and declined 11-24). An RPC Index leg is deferred until the reopened market (from 11-09) has ~60 days. **Golazos, UFC** — cross-collection boards only.

## 5. The numbers behind the cells (read tonight, 10:10 PM PT)

| Collection | Editions | With an FMV | HIGH/MED share | Sales, 7 d | Wallets cached |
|---|---|---|---|---|---|
| NBA Top Shot | 14,840 | 14,840 | 46.1 % | 19,864 | 415 |
| NFL All Day | 6,190 | 6,190 | 28.7 % | 3,987 | 325 |
| Panini | 42,898 | 42,898 | 44.7 % | own table | by username |
| Candy (re-read 12-24) | 22,012 | 3,316 | 4.9 % of priced | 118 | not re-read |
| UFC Strike | 617 | 617 | 0.0 % | 0 (closed 05-13) | 152 |
| LaLiga Golazos | 575 | 575 | 0.2 % | 0 | 155 |
| Disney Pinnacle | own catalog | own catalog | own gate | own table (268 / 24 h on the Sentinel) | 191 |

Price accuracy against realised sales, 7 days (`fmv_sales_backtest`, published, ALL): **Top Shot** ratio 1.00, 14.2 % median error, 69.2 % within ±25 % (n 18,253). **All Day** ratio 0.92, 20.0 %, 59.0 % (n 3,811).

## 6. Gaps ranked — what parity work is actually left

A gap is listed only where the data exists or could exist; "—" cells above are not work.

1. **Candy: 22,578 of 22,768 editions have no price.** The 11-08 scope decision catalogued every Candy collection; the census created the editions, and FMV only follows sales. Candy sales stopped 10-12. This is the Sentinel's Edition Coverage warn (74.3 %). Options are a decision, not a build — see "Needs Trevor".
2. **All Day Top Owners / Top Collectors.** ✅ Top Collectors done 12-14 (census); edition Top Owners shipped 12-24, first rows with the 01-18 census. Original: Needs an ownership walk; the free Dune plan's datapoint cap is ~88 % used by Top Shot. Blocked on spend (no spend before revenue).
3. **Golazos Hot Floors and Pack Sniper.** Both would be empty boards today (0 sales in 7 days; 0 priced pack rows). Build only if the market wakes — the 10-20/21 burst (87 sales) is the kind of event to re-check on.
4. **Golazos Top Owners.** `wallet_moments_cache` holds ~155 wallets: a lower bound too thin to rank honestly. ✅ UFC done 12-24, exact, from the Aptos census.
5. **Pinnacle in the trade room.** Trevor's 11-03 rule holds assets in the Dapper account; whether a Flow Wallet can move a Pinnacle pin held there is untested.
6. ✅ **Golazos and UFC concierge substitution check — probed and fixed 11-10 ~12:05 AM PT.** On a Golazos page "hot floors" was answered with Top Shot's sweep board; `get_hot_floors` and `get_edition_sweep` now refuse any named collection other than Top Shot (Pinnacle, All Day and Candy keep their own arms). The other three probes were clean: Golazos trophies answered from Golazos rows and declined holders; UFC challenges and offers were declined with the closed-market fact. On a UFC page a "best deals" question was answered with Top Shot deals by the model's own choice, stated up front — left as is.
7. **Two h1 defects (fixed tonight).** Panini Collection / Analytics / Product shipped two `<h1>`; the Packs tab of Panini and Candy shipped none.

## Needs Trevor

> ✅ **Candy coverage DECIDED 11-09 ~11:24 PM PT (under Trevor's "make your own decisions"): option (b).** `sentinel_edition_coverage` reports legacy Candy collections as their own scope beside the headline (`20261110072431`); live coverage 99.5 %. Option (c), pricing from collection floors, was not taken.

- **Candy coverage (gap 1).** Three ways to make the Sentinel line honest: (a) leave it — the warn stays until Candy trades again; (b) count coverage only over collections with an open market, and report Candy beside it the way sales ingest already says "silent by decision"; (c) price legacy Candy editions from Magic Eden's per-collection floor, labelled as a collection floor. (c) is a pricing-method decision and the least defensible number.
- **Dune spend for All Day ownership (gap 2)** — only if All Day owner boards are worth a paid plan before revenue.
