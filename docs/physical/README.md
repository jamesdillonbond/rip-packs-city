# Physical cards — where this stands (2026-11-23)

> **Forward plan (2026-12-24): [roadmap-2026-12-24.md](roadmap-2026-12-24.md)** — what is live, what is built and waiting, what comes next, and what the research found.

Start here before touching anything under `lib/physical/`, `app/api/physical/`, `components/physical/`, `scripts/physical/` or this folder. Every number below is a DATED SAMPLE; re-derive before quoting it.

> **2026-12-22 — scan-to-claim is live for Trevor's account only.** TCG cards (Pokémon, One Piece, Lorcana,
> Riftbound) are scanned at `/cards/scan` and claimed into `physical_card_claims`; PSA slabs are checked by cert.
> This needs no paid key (it matches against the TCGCSV catalogue in `tcg_singles`) and is separate from the
> HCI-keyed prototype below. Current state, decisions and open items: [scan-to-claim.md](scan-to-claim.md).

## The ask, and what is decided

- **Trevor, 2026-11-21:** consider letting collectors add the paper cards they own (sports RPC already covers, plus Topps Marvel, Pokémon, Magic…), valued as a RANGE by grade or condition.
- **2026-11-22 8:07 PM PT:** "Are we able to start drawing comparisons of FMV and sale price across digital and physical Panini products?" — the answer is no, not until a licensed paper sold-price feed is in place. The matching was built so the comparison can start the day it is.
- **Standing that day:** "Don't send anything to anyone." No vendor has been contacted. Drafts sit in the Project doc `claude/physical-cards-outreach-drafts-2026-11-22.md`.

**Trevor's decisions (1 to 3 still open on 12-25):**
1. HobbyCardIndex (HCI) free setup month: internal testing only. Public display needs Commercial Lite, ~$99/mo.
2. eBay Partner Network application, then Buy API production access. This is a revenue decision.
3. Apply `panini-physical-crosswalk-draft.sql` as a migration. (`physical-holdings-draft.sql` is superseded: scan-to-claim
   shipped its own tables on 12-22 and 12-24.)
4. ~~Where physical cards appear on the site.~~ Settled: `/cards`, plus an opt-in section on the public profile.

## Everything in THIS prototype is OFF (scan-to-claim is not; see the note above)

| Part | Off because |
|---|---|
| `app/api/physical/cert`, `app/api/physical/holdings` | 404 unless `PHYSICAL_CARDS=1` **and** `HCI_API_KEY` are set (`lib/physical/flags.ts`). Neither is set. |
| `components/physical/PaperCardListings.tsx` | No page imports it. It also needs `PHYSICAL_EBAY_LISTINGS=1` + `EBAY_CLIENT_ID` + `EBAY_CLIENT_SECRET`. The mount line is in its header. |
| `physical-holdings-draft.sql`, `panini-physical-crosswalk-draft.sql` | Drafts kept out of `supabase/migrations/` on purpose, because migration-parity expects every file there to be applied. **Not applied.** |
| `scripts/physical/*` | Offline backtest runner and read-only Polygon probes. Nothing schedules them. |

## Rules the code keeps (do not loosen without a reason)

- **A paper value never enters RPC FMV.** It lives in `physical_value_cache`, credited to its source, as a range. A holding without a range is **unpriced**, never $0 (`lib/physical/portfolio.ts`).
- **Only confirmed paid sales count, at the exact grader and grade.** A Best Offer row that reports the asking price is dropped. Prices are never borrowed across grades. A STALE value is capped at the last sale (`lib/physical/valuation-range.ts`). `internalConfidence` is never rendered.
- **A paper value goes public only after it passes the walk-forward backtest:** median absolute error ≤ 20 % and ≥ 60 % of sales within ±25 % (`lib/physical/backtest.ts`, `scripts/physical/backtest-run.ts`).
- **eBay licence:**
  - listings shown are never more than 6 h old, refused at read (§8.1(c));
  - eBay content sits in its own section (§8.1(b)(2));
  - asks never suggest or model a price (§9.6).

  The cache refreshes at 5 h, and a daily cap that fails closed bounds calls (`ebay-listings-*.ts`).
- **HCI terms:** stored data must be deleted within 30 days of a plan ending; the cache table cascades for that.
- **Holdings:**
  - each user is capped at 1,000 rows, in the route and by a trigger in the draft;
  - a typed date is either stored or refused;
  - cost basis is the total paid for the row (the whole lot);
  - signed-in clients may only SELECT, and every write goes through the route.

## Digital ↔ paper matching (Panini)

`lib/physical/panini-crosswalk.ts` (matcher) + `panini-physical-crosswalk-draft.sql` (view) + `panini-hci-lookup-list.sql` (which cards to look up first).

- **The paper card is derived from the NFT:**
  - Paper product = NFT product name minus " NFT ". The 2021 "NFT NFL Prizm / Donruss Optic" lines map to "2021 Panini Prizm Football / Donruss Optic Football".
  - The BC reprint sets carry the paper year in `set_name`.
  - The paper card number is the last `_` segment of `panini_editions.external_id`. 23 of 23 checked against published paper checklists on 11-22.
- **Person:** resolved via `editions.player_id → players`, matched against the ESPN crosswalk keys with trailing dashes trimmed (the Jr./Sr. fix, migration `20261123050843`, applied). Multi-person cards are excluded; ambiguous names are never picked.
- **Coverage:** 42,311 comparable editions carry $1.37M of $1.44M of 90-day digital sales on paper-program cards.
- **Print runs usually DIFFER.**
  - 2026 Prizm World Cup matches paper only on Gold /10, Black 1/1 and Choice Nebula 1/1. Old Glory, for example, is /7 digital and /94 paper.
  - 2026 Prizm WNBA matches on Gold /10, Mojo /25, Black Gold /5, Plum Blossom /8 and Gold Vinyl 1/1.
  - Show both print runs and never call the gap a premium on the same object. The matcher flags `printRunMatch`.
- **Comparison method (recommended, Trevor's call):** realised median against realised median, same card, grade, print run and window. Digital FMV (panini-1.4.2, HIGH: 22.2 % median error, 51.6 % within ±25 %) fails the bar set for paper, so FMV is not put against FMV until both pass the same bar.
- **Lookup list for the HCI month (500 `/sales` calls):**
  - cards need 3+ digital sales in 90 days, because a median of one sale is not a comparison;
  - confirmed same-print-run pairs rank first, then the rest by dollars;
  - live on 11-23: 248 like-for-like 2026 Prizm WNBA cards, then 252 by dollars, $436,961 of digital 90-day sales;
  - the paper side needs 3+ sales too, so expect usable pairs to cluster on the stars.

## Sealed product (TCGCSV) — internal, 2026-12-13

**Trevor, 2026-12-13 ~2:10 PM PT:** "Yes do it all. Connect the repo and proceed." This is phase 1 of the "Physical sealed product on RPC — scoping" doc: a nightly price history for sealed Pokémon (EN and JP), One Piece, Riftbound, Lorcana and Magic product. It feeds a future spread board and Trevor's own sealed buying. **Nothing here is public.** The four tables are RLS-on with no policies and revoked from anon and authenticated, the reader is service_role only, and `PHYSICAL_CARDS` stays off.

**Source decision.** TCGCSV (https://tcgcsv.com) republishes TCGplayer's own catalogue and prices daily. It is free, needs no key, and has archives back to 2024-02-08. Its FAQ says permission is implicit, and asks that apps not call it from user-facing clients. RPC's rule treats third-party aggregators as discovery only. Trevor approved TCGCSV as this pipeline's price source on 2026-12-13 after that rule was flagged. Only server-side jobs call it; no page or route does. Recorded in `docs/reference/apis-and-cadence.md` ("TCGCSV").

| Part | What it is |
|---|---|
| `supabase/migrations/20261213223755_audit_20261213_sealed_products_tcgcsv.sql` | `sealed_tcgcsv_categories` (6 games; `category_id` resolved by exact name at run time), `sealed_ingest_state` (resumable cursor per game), `sealed_products` (catalogue; manual `msrp_usd` + `msrp_source`, `pack_count`), `sealed_price_snapshots` (one row per product, day and sub-type), `get_sealed_spread_board(p_game, p_min_market, p_limit)`, and the Vault gate key. |
| `supabase/migrations/20261213225807_audit_20261213_sealed_tcgcsv_ingest_schedule.sql` + `20261213235345_…_window_to_0157z.sql` | pg_cron `rpc-sealed-tcgcsv-ingest` (job 1020), `7,17,27,37,47,57 0,1,21,22,23 * * *` UTC (1:07–5:57 PM PST, 30 ticks), after TCGCSV's ~20:00 UTC refresh. Widened the first evening so a Sunday full walk fits. |
| `supabase/functions/ingest-tcgcsv-sealed/` | One time-boxed batch (110 s) per tick on the next game not done for today's snapshot. The cursor is saved after every group. Groups published in the last 730 days are walked daily, older ones on Sundays (UTC). Logs `pipeline_runs` pipeline `sealed-tcgcsv-ingest`. Logic: `_shared/tcgcsv-sealed.ts` (tests: `__tests__/edge-tcgcsv-sealed.test.ts`). |
| `scripts/sealed/tcgcsv-backfill.mjs` + `.github/workflows/sealed-tcgcsv-backfill.yml` | Dispatch-only backfill from TCGCSV's daily archives (default weekly back to 2024-02-08). Dry run by default. Writes only for products already in the catalogue, and never overwrites a nightly row. |
| `/admin/sealed` (`app/admin/sealed/`) + `/api/admin/sealed-board` | Admin-token spread board: game tabs, an "MSRP-seeded only" toggle, and an ingest status strip per game. An unknown value shows "—". A game with no rows says "no priced products" only once its walk is `done`; otherwise it reports unmatched, errored or not finished. |
| `20261213235852_…_sealed_release_alert_candidates.sql` + `/api/cron/sealed-release-alert` | `get_sealed_release_alert_candidates(min_net, days_before, days_after)`: MSRP-seeded products in sets released in the last 7 days or the next 14, priced in the last 2 days, with net per unit ≥ `SEALED_ALERT_MIN_NET_USD` (default $10). A Vercel cron at 6:13 PM PST sends one Telegram and email through `sendOpsAlert`, debounced for 24 h per candidate set. Nothing is sent when nothing qualifies. A failed read logs `sealed-release-alert` ok=false and returns 500. |
| `docs/physical/sealed-msrp-seed.sql` | Operator SQL: preview, then apply MSRPs for 19 products. `msrp_source` says "verify against retailer listing" until each is checked against the retailer's own launch listing. |

**Rules kept.**
- An unknown price is never written as 0. A product with no price row gets no snapshot, and a missing market price stays NULL.
- The spread and net are NULL without an MSRP.
- **"Sealed" = neither a `Number` nor a `Rarity` in TCGplayer's extendedData, and not a numbered insert** (`(n of m)`, puzzle insert, lore card, case file card). The handoff tested `Number` alone. On the first live tick that let in 7,221 old-set Magic singles, which carry no collector number, and Lorcana inserts. Those rows were deleted and rebuilt 2026-12-13 3:23 PM PT (ledger).
- A category name that matches nothing is reported in `pipeline_runs.error` with the closest real TCGCSV names. It is never guessed. ⚠ The seeded names were not verified against tcgcsv.com, because the authoring sessions could not reach it. Riftbound's and Lorcana's are the likeliest misses.
- Live names, verified by the first ticks on 2026-12-13: Pokemon (3), Pokemon Japan (85), One Piece Card Game (68), Lorcana TCG (71), **Magic** (1), and **Riftbound League of Legends Trading Card Game** (no colon). The two in bold were wrong in the handoff and were corrected in the table.
- Fix a wrong name with `UPDATE sealed_tcgcsv_categories SET category_name = '<exact name>' WHERE game = '<game>'`, and the next tick resolves it.

**Net per unit** = market × 0.8675 (eBay 13.25 % trading-card fee) − $0.40 per order − shipping ($10 booster box or case, else $5) − MSRP.

**Order to finish.**
1. ~~Wait for the first full nightly pass~~: all six games `done` by 4:57 PM PT 2026-12-13.
2. ~~Backfill~~: applied 2026-12-13, 765,673 archive snapshots (149 weekly dates).
3. ~~Run the MSRP preview, then apply.~~ Done 2026-12-13 4:32 PM PT on EXACT names (17 products); 3 are still to seed once ingested (see the seed file).
4. Read `select * from get_sealed_spread_board('pokemon', 0, 50);` (7.7k buffers, about 50 ms warm on 2026-12-13).
5. **MSRP sources.** 18 rows carry a `msrp_source` (12 verified against published sources, 2 single-source, 3 unverified, ledger 6:25 PM PT); the Poster Collection's was cleared to NULL. Upgrading the five weak ones from retailer pages needs a logged-in browser. Handed off to Cowork: `docs/handoffs/2026-12-13-sealed-msrp-retailer-verify.md`, which also seeds Mega Rayquaza ex PTC once it is ingested.
6. **Mon 12-14 6:41 PM PT** one-shot cloud check of the first full day under the 12-13 fixes (`trig_01EpryvPaDQjNoMFAoUYZjKo`). It writes its paragraph above this list.

**Watched.** `sealed-tcgcsv-ingest` (silent ≤ 1,440 min) and `sealed-release-alert` (silent ≤ 1,560 min, success ≤ 3,000 min) are on `pipeline_cadence_watchlist` at severity info (migration `20261214013913`).

**Fixed after the first walk (2026-12-13).** Catch-all groups that TCGCSV stamps with today's date store a NULL release date; "Quick Starter Gift Set" groups are skipped and a product with a card field (HP, Stage, Power …) is a single; "Extra Booster: … Box" is a booster box ($10 shipping, 4 rows reclassified). Ledger 4:34–5:40 PM PT.

**Revert.**
```sql
SELECT cron.unschedule('rpc-sealed-tcgcsv-ingest');
DROP FUNCTION IF EXISTS public.get_sealed_release_alert_candidates(numeric, int, int);
DROP FUNCTION IF EXISTS public.get_sealed_spread_board(text, numeric, int);
DROP TABLE IF EXISTS public.sealed_price_snapshots, public.sealed_products,
                     public.sealed_ingest_state, public.sealed_tcgcsv_categories;
DELETE FROM vault.secrets WHERE name = 'cron_gate_key__ingest-tcgcsv-sealed';
```
Then replace the edge function with a 410 tombstone (`ingest-external-announcements` is the template) and redeploy it. To remove the backfill only: `DELETE FROM public.sealed_price_snapshots WHERE source = 'tcgcsv_archive';`.

**Built 2026-12-20 (Trevor: "Yes do it all"), all OFF or internal:**
- **Public board `/sealed`** (`app/sealed/page.tsx`, `lib/sealed/public-board.ts`, `components/sealed/SealedPublicBoard.tsx`). It is 404 and noindex until `SEALED_BOARD_PUBLIC=1`, Trevor's call on showing TCGplayer prices publicly. It shows market vs MSRP (spread only where an MSRP is seeded), 7/30-day change and booster boxes, ETBs, bundles, collections, tins and packs at $5+. It has no net and no profit math. Preview: the "Public view (preview)" button on `/admin/sealed`. It sits at `/sealed`, not `/insights/sealed`, because the board census reads every `app/insights/*` page and an off page there would red Smoke Tests. To launch: set the env var, then add it to the sitemap and the insights hub.
- **Singles** (migration `20261221041958_audit_20261220_tcg_singles_and_set_pack_ev`): the TCGCSV ingest now also keeps Pokémon EN singles for groups released in the last 730 days, in `tcg_singles` with the latest price per sub-type in `tcg_single_prices` (no history). It is service_role only.
- **Set value / pack EV** at `/admin/tcg-sets` (`get_tcg_set_overview`, `get_tcg_set_rarity_values`): per set it shows cards priced, the top single, the booster pack price and per-rarity average, median and top. The card value is its main printing (Holofoil, else Normal), and reverse holos are excluded. **Pack EV is NULL until pull rates are entered** in `tcg_set_pull_rates` (game, group_id, rarity, per_pack, source, sample_packs). Pokémon publishes no official rates, so which source to trust is Trevor's decision 2 in `product-ideas-2026-12-20.md`. Nothing is seeded.
- **Rarity buckets:** Master Ball / Poké Ball pattern cards are separate TCGplayer products carrying the base rarity. The readers put them in their own bucket, "<rarity> (Ball pattern)" (migration `20261221050411`), because they come from their own pack slot. A pull rate is entered per bucket.
- **Release dates (fixed 2026-12-20):** TCGCSV stamps undated catch-all groups with its SNAPSHOT date. `groupReleaseDate` compared that stamp with the RUN date, so a run after midnight UTC stored it as a release date: 689 Pokémon catch-all products read "released 2026-12-20" after a manual evening run. They were reset to NULL. The helper now drops both dates. Singles are kept only for a group with a real release date in the last 730 days (`singlesGroupEligible`), which removed 988 singles from 14 POP-series and promo groups (2004–2009).

**Next (not built).**
- Sports hobby boxes, which TCGplayer does not cover: eBay or HCI, Trevor's open feed decision above.

## Verification on record

Read the ledger first: entries 2026-11-22 ~8:30 PM → 2026-11-23 ~10:58 AM PT.

- **Tests:** 9 `__tests__/physical-*` files, 105 tests (96 + 9 in the components config; all green 2026-11-23 ~11 AM PT).
- **Draft SQL** was applied to scratch Postgres 16 with Supabase-style default grants:
  - the signed-in role gets SELECT only, and anon gets nothing;
  - truncate is refused;
  - RLS shows a user only their own rows;
  - the 1,001st row is refused;
  - raw-with-grade, grade 11 and negative cost are refused.
- **Review:** `review-2026-11-22-prototype.md` lists the overnight findings. All are fixed: 2 and 9 overnight, the rest 2026-11-23 ~7:30 AM PT.

## Research kept for later

Project docs: `claude/handoff-2026-11-22-physical-cards-prototype.md` and `claude/handoff-2026-11-22-panini-physical-crosswalk.md`.

- **Courtyard (Polygon):** ~94 % of "trades" are Courtyard's own buyback wallet, so a peer price can only come from the ~1,350 single-token trades a day. Pack openers got back a median 0.70 per $1, dollar-weighted 0.82. Card identity needs a data partnership.
- **Gated** by the 2026-10-17 real-world-asset decision ("a future add, not right now") and by the accuracy gate. Nothing here is promoted.
- ↳ **2026-12-13:** Trevor scoped vaulted cards. Gacha coverage is from public chain data only (platform terms bar the APIs); the 12-13 Dec 5 cohort measured 75 % of USDC paid back within 7 days on Courtyard pack-contract pulls (n = 90k). Plan: [../strategy/features/gacha-and-vaulted-cards.md](../strategy/features/gacha-and-vaulted-cards.md). Card identity for Courtyard still needs a data partnership.

## Decided 2026-12-20 ~10:35 PM PT under Trevor's delegation

Trevor: "Do what you think is best and consider RPC long term, trends, and our users."

**1. The public sealed board stays OFF until it says something TCGplayer's own page does not.**
- Its one claim beyond a market price is "vs MSRP". Tonight a verified MSRP exists on only 9 of ~156 recent booster boxes, ETBs and bundles; four more are marked UNVERIFIED or SINGLE SOURCE.
- Launching now would ship a board of "no MSRP on file", which runs against the roadmap's "accuracy is the gate" for a vertical our users have not asked for yet.
- **Launch bar:** a verified MSRP on ≥75% of the boxes, ETBs and bundles shown for a game (`SEALED_LAUNCH_MSRP_SHARE`). The `/admin/sealed` preview prints the live share.
- Price history is not the blocker: nightly archives already reach back to 2024-02 (157 days).
- Terms checked: TCGCSV's FAQ says a free site displaying the data is fine, attribution is optional, and profit-seeking products tend to be shut down. RPC is free, and the board credits TCGplayer via TCGCSV. Re-read both at launch (the 12-13 gacha precedent: a terms bar takes a board down).
- **Public MSRPs must be verified:** an MSRP whose recorded source does not start with "verified" is never printed publicly, and a failed source read hides every MSRP (fail closed).

**2. Pull rates come from strong sources only, enforced in the table.**
- `tcg_set_pull_rates.source_kind` is `official` (publisher-printed odds) or `company_study` (a named company's own openings, ≥1,000 packs, CHECK-enforced).
- Forum, Reddit, YouTube and single-collector tallies are refused, per Trevor's 11-08 "not crowdsourced" rule. A 50-pack row was refused by the CHECK in a control.
- Nothing is seeded, so Pokémon pack EV stays "needs pull rates" until such a source is entered per rarity bucket.

**Next, in order:** (a) verify MSRPs from publisher or distributor sources for the recent core products (the launch bar); (b) enter one company study's rates for one set and check the EV against that set's own reported results; (c) only then launch `/sealed` — sitemap, insights hub card and a TCGCSV thank-you link.

### Progress on the launch bar — 2026-12-20 ~11:05 PM PT (same delegation)

MSRPs now come only from the publisher (its own page or store) or an authorized distributor's sell sheet (PHD Games, UVS Games), each source written into `msrp_source`. Migrations `20261221065600_audit_20261220_sealed_msrp_verified_sources` (Pokémon, One Piece, Riftbound, Lorcana) and `20261221070144_audit_20261220_sealed_msrp_magic_verified_sources` (Magic). Old values were backed up first, in `zz_sealed_msrp_backup_20261220`.

| Game | Core products, last 24 months | Verified MSRP | Clears 75%? |
|---|---|---|---|
| One Piece | 15 | 15 | yes — official $4.99/pack (PRB-02 $5.49) × box size |
| Riftbound | 6 | 6 | yes — UVS / PHD $120 per display |
| Magic | 38 | 32 | yes — PHD sheets; Wizards' own per-pack MSRPs for Reality Fracture and Nauctis |
| Lorcana | 10 | 8 | yes — Ravensburger's own store, $143.99 per display |
| Pokémon | 70 | 37 | **no** (53%) |
| Pokémon JP | 17 | 0 | **no** — MSRPs are in yen; no USD comparison |

**Corrections made on the way:** the 30th Celebration Ultra-Premium Collection was $179.99 from fan guides; the distributor case price ($708.84 / 4) makes it $177.21. Two Pokémon Center ETB prices (one fan-sourced, one assumed) were removed.

**`/sealed` is now gated per game.** With `SEALED_BOARD_PUBLIC=1` it shows only games that clear the bar, counted from the catalogue (`fetchSealedLaunchStatus`). A failed or possibly clamped coverage read shows nothing (404). Today that would be One Piece, Riftbound, Magic and Lorcana — not Pokémon.

**Pokémon's gap is structural, not research effort.** The rest of its 70 are 11 Pokémon Center-exclusive ETBs (price published only on pokemoncenter.com, which blocks automated reads), 6 "half booster boxes" and 4 "booster bundle displays" (distributor splits with no publisher MSRP; TCGplayer's own fact sheet lists them N/A), 3 retailer exclusives (Costco, Sam's Club, Dollar General), and 3 standard products no distributor sheet lists. Two ways to close it, neither done tonight:
1. A person reads the Pokémon Center prices in a normal browser.
2. Count only products the publisher prices, and mark the rest "no publisher MSRP" with a source, never silently.

Pokémon stays off until one of these happens.

### Pull rates entered — 2026-12-20 ~11:55 PM PT (updated ~11:58 PM PT)

Eight Pokémon sets now have `company_study` pull rates from TCGplayer's Authentication Center, each from a study of 2,000–8,000+ packs: Journey Together, Destined Rivals, Mega Evolution, Phantasmal Flames, Ascended Heroes, Perfect Order, Chaos Rising and Pitch Black. Only the hit rarities are counted (Double Rare and up), so `/admin/tcg-sets` calls the number **Hit EV**. On today's prices, a pack's hits are worth 0.18–0.23× its market price for seven of the sets, and 0.30× for Ascended Heroes. That is not a full pack EV: Commons, Uncommons, Rares and reverse holos are left out. Each set's card counts per rarity match its study exactly. The set overview now prices only the plain booster pack (it used to pick up ME02's $7.69 Fun Pack).

Left out on purpose:
- **30th Celebration:** our catalogue does not have all 30 of the study's "Classic Collection" cards (no Charizard; 18 are filed as "Rare"), and the study could not measure the RGB Rares. Entering only the rarities that match would understate the set.
- **Prismatic Evolutions:** most of its value is in Poké Ball and Master Ball pattern reverse holos, which a hits-only number would leave out.
- **Black Bolt / White Flare:** our catalogue's counts are right (69 and 70 Illustration Rares, confirmed by the study), but the study opened about 350 packs per set, about 700 combined. That is under the 1,000-pack rule, so these sets stay out until a larger study exists.

### Pokémon Center ETBs — 2026-12-21 ~7:22 AM PT

Seven Pokémon Center-exclusive ETBs are verified at $59.99 from the store's own listing (read in Trevor's Chrome). Pokémon's launch bar is now 44 of 70 (63%); 75% needs 53. Page 2 of the store's ETB search was refused for unusual activity, so eight Pokémon Center ETBs are still unread: Prismatic Evolutions, Journey Together, Destined Rivals, Mega Lucario, Phantasmal Flames, Ascended Heroes, 30th Celebration and Delta Reign. Reading them gives 52 of 70, one short; one more standard product with a publisher or distributor price is needed on top.

**Update ~9:58 AM PT:** page 2 loaded on a second try, but the store no longer lists the eight missing Pokémon Center ETBs on their own; some appear only inside bundles with other items, at bundle prices. The Prismatic Evolutions Booster Bundle (PKU10025) is not on PHD Games' Prismatic sheet either; its $26.94 appears only at retailers, which does not meet the verified-source rule. Pokémon stays at 44 of 70. What would move it: a TPCi sell sheet for those products, or Trevor accepting a named retailer's launch price (e.g. Best Buy) as a source.

## Built 2026-12-24 (Trevor: "continuing to build out features, roadmaps, research … related to physical cards")

- **`/sealed/set/<id>` shows what is in the packs** (`lib/sealed/set-singles.ts`, `components/sealed/SetSinglesPanel.tsx`): the ten dearest single cards for any set with singles in the catalogue (276 sets with sealed product on 12-24: Pokémon 161, One Piece 87, Lorcana 19, Riftbound 9; Magic and Japanese Pokémon have none), and for the eight sets with a pull-rate study, what a pack's hits average against the pack price. The hit number is unknown when any rated rarity has no price, and the copy says it leaves out commons, uncommons, regular rares and reverse holos.
- It reads the tables directly, with no database function. The arithmetic matches `get_tcg_set_overview`: Journey Together $1.19 a pack and $78.74 top card in both, 12-24.
- A price more than 14 days older than the set's newest is dropped, because the nightly refresh only writes what TCGplayer still prices.
- A card whose only price is a reverse holo (21 sets have some) is priced at it in the card list and never enters the hit average.
- Second push the same day: a public-profile section (off by default) and logging packs you opened, both preview only. How they work: the last section of `scan-to-claim.md`.
