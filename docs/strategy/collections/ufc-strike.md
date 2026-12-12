# UFC Strike — collection roadmap (refreshed 2026-12-11, PT)
> Dated snapshot; every number is a dated sample — re-derive before quoting. Canonical plan: [roadmap-2026-10-17.md](../roadmap-2026-10-17.md). Defects: [known-issues.md](../../reference/known-issues.md) (item text wins over this file).

## 2026-12-11 — Fight Card on the overview, fight-day results, the migration woke up (Cowork cloud)

**Ask (Trevor, 12-11 4:16 PM PT):** "continue to further our progress on our UFC Strike roadmap … rolling out additional features, both specific to this collection, and those from other collections we have yet to bring over. What makes sense to do here? Do research on recent updates and news from the collection." Ledger 12-11 4:45 PM PT.

**News read (12-11):** the official blog's last post is 2025-12-05 (the Telegram "Gifts" auction: 10 fighters, Base and Golden, each with a free Series 3 Base Pack "slated for Q1 2026"). Series 3 has not shipped beyond the 8 Aptos-only editions RPC already maps; the in-platform marketplace stays off (trading is on Rarible / Tradeport). UFC Strike's X account now posts a free "Strike Now" pick'em for every UFC event (Qatar 11-19, Saudi Arabia 12-05, UFC 335 12-12), rewarded in Fight.ID points. So the product rhythm is the UFC calendar, not drops.

- **Shipped: Fight Card** (`/ufc/overview`, `components/ufc/UfcFightCard.tsx`, `/api/ufc/fight-card`, `get_ufc_fight_card()` `20261212003000`). The next UFC card (or one that started < 30 h ago) from ESPN, each fighter joined to UFC Strike editions: how many editions, the cheapest live Aptos ask (linked to that edition), the fighter page; winners after the fight. UFC 335 at ship: 13 bouts, 11 of 26 fighters with Moments. Exact name-key match only (no surname guess on the card side). Reads only the event's latest ESPN pass (the lane is add-only: dropped bouts and pre-rename rows stay in the table).
- **Shipped: fight-day refresh** (`20261212003100`): ESPN's current year is re-read every 3 h when a card is within 6 h ahead / 30 h behind, so results land the same night (was once a day, ~1:16 AM PT).
- **Measured: the Flow → Aptos migration resumed.** 526,733 → 529,058 Moments on Aptos (12-07 → 12-11, +2,325) and 76 new wallets (median 30 Moments each) — collectors migrating, not an airdrop; wallets 3,010 → 3,086. Nothing in the news explains the timing. **Recorded from now on:** `ufc_aptos_supply_daily` (pg_cron `rpc-ufc-aptos-supply-daily`, 2:23 PM PT; wallets exclude listing objects).

### Roadmap (ranked, 12-11)

1. ✅ **"Migrated since" on the overview — shipped 12-11 6:17 PM PT, without waiting a week:** the clause anchors on the newest daily snapshot ≥ 7 days old, else the oldest ≥ 3 days old, so the oldest handoff sample (12-06) serves until the record has a week — live 12-11 evening PT: "2,329 migrated since Dec 6."
2. ✅ **Fight-week sniper filter — shipped 12-11 5:40 PM PT:** "On the UFC 335 card · N fighters" chip on `/ufc/sniper` (`?card=1`), linked from the overview Fight Card before the fight. Binder filter not built (a collector's binder rarely holds many of one card's fighters).
   - ✅ **Found building it, fixed on Trevor's approval (`20261212012405`):** three fighters split across two `players` rows each — Bobby Green → King Green, Daniel Hooker → Dan Hooker, Jailton Malhadinho → Jailton Almeida (ufc.com headings; old slugs 308). **The probe for more (run 12-11, 6 PM PT): map every edition to its ESPN athlete (`get_ufc_moment_fight`, in chunks of ~160) and its Aptos token's athlete trait, then look for one athlete under two RPC names — 0 left after the merge.** Same sweep renamed "Renato Carneiro" to Renato Moicano (`20261212020601`, ufc.com's name; it also gave his UFC 281 edition its fight context). ESPN-only spelling differences (Shogun Rua / Mauricio Rua, Ian Garry / Ian Machado Garry, …) are one person on one row and were left: ledger 12-11 6:07 PM PT lists them.
2b. ✅ **"UFC Fights" on fighter pages — shipped 12-11 6:56 PM PT** (Recent Games' UFC counterpart; `get_ufc_fighter_fights` `20261212024424`, `components/ufc/UfcFighterFights.tsx`): UFC record, next bout when ESPN lists one, last 5 fights with finish. The ESPN athlete is anchored on the fighter's own editions (two Bruno Silvas resolve; "Shogun Rua" → "Mauricio Rua"), only each event's latest ESPN pass counts (replaced bouts dropped), Contender Series excluded. 368 of 371 fighters with editions resolve after seven ESPN-name aliases (`20261212025728`); unmatched: Ming Shi, Mingyang Zhang, Maria Godinez Gonzalez (no section). Verified live at 390 px on 5 fighters.
2c. ✅ **Fight week, rest of the set — shipped 12-11 evening PT (Trevor: "Do it all"):** Fight Card shows each fighter's UFC record coming in (`get_ufc_fight_card` v2 `20261212032902`; "UFC debut" for 0); UFC edition pages say "Fights Dec 12, 2026 at UFC 335 vs Diego Lopes →" (then "Won / Lost at …" for 30 h; `components/ufc/UfcFightWeekNote.tsx`); fighter "UFC Fights" lists **fights with a UFC Strike Moment** and links a recent fight to its Moment (`get_ufc_fighter_fights` v2 `20261212034722`; max 4 per fighter); the concierge answers one fighter's fights (`get_player_games`, `collectionId: ufc` — it used to say UFC "is not linked to fight results") and the whole card (`get_ufc_fight_card` tool). Three more ESPN-name aliases (`20261212032725`): all 371 fighters with editions now resolve.
3. **Strike Now companion** — only if UFC Strike publishes picks/results in a readable form; today it is a logged-in app page. Watch.
4. **Series 3 / new drops:** the supply lane's new-edition alert turns red on the first unmapped issuer collection; mapping an Aptos-only edition still needs an `editions` row (build that the first time it fires).
5. Carried: Dec 14 Dune link for the Aug–Oct 2025 migrants; the 12-13 scheduled read (census cadence, 7-day market cap, weekly re-price).
6. **Not bringing over (measured):** Hot Floors (needs sweeps; UFC on Aptos had 1 sale in 30 days), Packs / Pack Sniper (no Aptos pack market), Market tab (the sniper already lists every live Aptos ask by edition; a second browse of 446 floors adds a tab, not an answer). Re-open Hot Floors at ≥ 20 Aptos UFC sales in 30 days (the 11-16 reopen bar).

## 2026-12-06 — audit pass: prices follow APT, Aptos supply on the page, Series 3 (Cowork cloud)

**Ask (Trevor, 12-06 10:18 AM PT):** "Do a full audit and QA on everything related to UFC Strike. Work our roadmap, features around UFC Strike, and look for new features we should bring over from other collections ... Look for pipeline improvements. Fix anything you encounter." Handoff: `claude/handoff-2026-12-06-ufc-audit-pass.md` (claude.ai Project). Dated samples, 12-06 ~10:20–11:15 AM PT.

- **Fixed: 367 of 445 priced-and-listed editions sat ABOVE their live ask.** The 11-26 cap converts the APT ask at the day's close when a snapshot is written; UFC is re-priced about weekly and APT fell 16 % on 12-04 ($0.3775 → $0.3156). The sniper showed 371 store asks as "-11 % to -14 %" deals. `recap_ufc_fmv_to_live_aptos_ask()` (pg_cron `rpc-ufc-fmv-aptos-recap`, 4×/day, `20261206182728`) re-inserts a capped snapshot whenever a price is above its ask at the latest close. After the first run: 0 above, 0 phantom discounts on the live feed. The cap still only lowers.
- **New: how much of each edition exists on Aptos.** Only **526,719 of 1,990,001** minted Moments (26.5 %) have migrated; +232 since 11-15, so migration has nearly stopped. The rest sit on Flow, where nothing trades. `scripts/ufc-aptos-supply.mjs` (workflow step 6) refreshes `ufc_aptos_collections.current_supply` every run (it had been read once, on 11-15) and fills `holders` / `issuer_held` stalest-first (`20261206182729`). The edition page shows an **On Aptos** tile (count, share of mint, holders, UFC-held stock) and **% Listed** now reads the Aptos book over the Aptos supply (it was a permanent "—").
- **Fixed: Series 3 had no page.** The 8 Aptos-only editions carry the chain's own `Series: 3` trait; `collection_series` held 0–2, so `/ufc/series/series-3` 404'd while the sitemap listed it (`20261206183801`).
- **Fixed copy:** the overview About card named "Challenger and Contender tiers" (the fabricated tiers removed from the data on 10-18); sniper / binder / sets tab titles and descriptions still said "Flow blockchain wallet" and "Live deals below FMV across Top Shot, All Day…"; fighter pages said "PLAYER" / "(Player)" (now **Fighter**, one switch in `lib/entity-labels.ts`; URLs unchanged); the sniper's "updated 01:33:22 AM" (the listings lane's last check, hours old) now reads "asks checked 9h ago".
- **Binder:** Aptos rows carry SERIES and LOW ASK (both were "—" beside Flow rows that had them).
- **Read clean:** 17 UFC URLs rendered at 1280 px and 8 at 390 px — no console errors, failed requests, broken images or overflow; every tab self-canonical and indexable; sitemap holds 1,123 UFC URLs (625 editions, 374 fighters, 115 sets, 4 series); all five Aptos lanes 7/7 ok over 10 days; trust arms ok; 0 holdings with a missing edition other than the 2 Emerald Key pack inserts (by design); chain tier agrees on every mapped edition (the 14 untiered ones are catchphrase Moments the chain gives no tier).
- **Not changed, recorded:** the 14 untiered catchphrase editions; six editions whose only single asks are above $1,000, one at $812k (medians and caps unaffected: the cap only lowers); `ufc-enrichment-drain` still fires about 1.5×/day from a trigger its 10-18 retirement note does not name (0 rows, harmless); ipfs.io now answers scripted requests with a "service worker gateway only" notice (UFC media already goes through `/api/public/ipfs-media`, which has other gateways).

- **Second batch (12-06 ~11:20 AM → noon PT, Trevor: "Keep going"):** the overview's third KPI for UFC is **Moments on Aptos** (it was "24h Sales Volume — None indexed") with one sentence under the row: the migrated share, the number listed on Rarible, and UFC Strike's own stock once every edition's holder read exists (`lib/ufc-aptos-supply.ts`, riding `/api/collection-stats`); "Cheapest Aptos Asks" shows one row per edition; the Analytics tab window above.

### Aptos lanes and tables as of 12-06 (one workflow: `.github/workflows/ufc-aptos-sales-ingest.yml`, scheduled 4×/day, delivered about 2×)

| step | script | writes | pipeline row |
|---|---|---|---|
| sales | `scripts/ufc-aptos-sales-ingest.mjs` | `sales` (APT), `apt_usd_daily` | `ufc-aptos-sales-ingest` |
| wallet links | `ufc-aptos-wallet-link.mjs`, `ufc-aptos-identity-link.mjs` | `ufc_aptos_wallet_links` (internal) | `ufc-aptos-wallet-link` |
| linked holdings | `ufc-aptos-holdings.mjs` | `ufc_aptos_holdings` | `ufc-aptos-holdings` |
| listings | `ufc-aptos-listings.mjs` | `ufc_aptos_listings` → `v_ufc_aptos_edition_floor` | `ufc-aptos-listings` |
| fight traits | `ufc-aptos-traits.mjs` (missing editions only, ESPN-unplaced first, one at a time: the IPFS gateways throttle the runner; ~105 per run) | `ufc_aptos_edition_traits` → `get_ufc_moment_fight_context` | `ufc-aptos-traits` |
| supply | `ufc-aptos-supply.mjs --budget-sec 0` (supply re-read + new-edition alert; holder reads moved to the census) | `ufc_aptos_collections.current_supply` | `ufc-aptos-supply` (red = an unmapped new edition) |
| holder census | `ufc-aptos-census.mjs` (~12 min unchanged, 23 min first fill) | `ufc_aptos_census`, per-edition `holders` / `issuer_held` / `census_read_at` | `ufc-aptos-census` |

Readers of the census: `refresh_entity_top_fans` (pg_cron 957, 2:56 AM PT, source `aptos_census`), `market_cap_edition_rows` (source `aptos_census`), `/api/ufc/aptos-holdings?aptos=` for accounts above 2,500 Moments, the overview supply lists. All four fall back or go "unknown" when `ufc_aptos_census_is_complete()` is false (no full pass in 4 days). In-database: `rpc-ufc-fmv-aptos-recap` (pg_cron 978, 4×/day).

**Read 12-07 (3:45 PM PT, scheduled read-only task):** every check passed. Census complete, 526,733 rows = Aptos supply 526,733, 0 editions without holders, last pass 2:48 AM PT; leaderboard rebuilt 2:56 AM PT from `aptos_census` (3,010 collectors, 521,754 Moments); market cap $1,107,666 (590 editions with known supply; 4,969 issuer-held); fight traits 343 of 590 (the 2:36 AM run wrote 107 with 0 refusals; 247 left, about three more runs), 5 editions without fight context as designed; all seven lanes 0 failed since the 4:01 PM PT 12-06 traits refusal; `/ufc/player/conor-mcgregor` signed out renders the leaderboard (10 ranked rows) and "$60.2K · collector-held on Aptos × FMV". GitHub delivered the workflow once in the 24 h (2:28 AM PT). Detail: the Project handoff doc, "Read 12-07".

### Roadmap from this pass (ranked; none started unless marked)

1. ✅ **Aptos holder census → Top Collector Leaderboard — shipped 12-06 (1:08 PM PT).** `ufc_aptos_census` (526,719 Moments, 591 / 591 editions), lane `scripts/ufc-aptos-census.mjs`, leaderboard source `aptos_census` (3,008 collectors). **Market cap shipped the same day (1:27 PM PT), decided under the standing delegation:** collector-held = Moments on Aptos minus UFC Strike's own wallets and listings; Flow Moments are counted nowhere. $1,107,652 at apply. Trevor can overturn it (revert in the 1:52 PM ledger entry).
2. ✅ **Fight context for the 63 editions ESPN cannot place — shipped 12-06.** `get_ufc_moment_fight_context` falls back to UFC Strike's own token traits (`ufc_aptos_edition_traits`, lane `scripts/ufc-aptos-traits.mjs`): opponent, weight class, event, win method. Filled 12-06 2:38 PM PT: 58 of 63 show a fight; four catchphrase Moments name no opponent in the token and stay blank by design; the 63rd ("…KO TKO ORIGIN", Cheyanne Buys) has none and stays blank.
3. ✅ **UFC store stock — shipped 12-06 as "Still Held by UFC Strike" on the overview** (`components/ufc/UfcAptosSupplyBoards.tsx`). UFC Strike's wallets hold 4,508 directly plus 461 in their own listings. A full board (every edition, sortable) is the follow-up if the short list earns clicks.
4. ✅ **Float-aware scarcity — shipped 12-06 as "Fewest on Aptos" on the overview** (smallest collector float with mint and holders). Not built: float ÷ holders as its own ranking; same follow-up condition as item 3.
5. ⛔ **Aptos offers — measured 12-06, not worth a lane.** Rarible's on-chain `offers::Activity` counter, all Aptos collections, all time: 36 made, 25 cancelled, 6 accepted (at most 5 open anywhere). Accepted offers already land as sales. Re-check that counter before reopening this.
6. ✅ **New-edition alert — shipped 12-06.** The supply lane logs `ufc-aptos-supply` `ok=false` naming any issuer collection with no edition mapped. Mapping a new edition is still by hand (an Aptos-only edition has no `editions` row to map to; building that is the next step the first time it fires).
7. ✅ **Analytics tab window — shipped 12-06 (second batch).** A 30D / 90D / This year selector on every collection; the default widens to the year to date once a collection's own 30-day answer has fewer than 50 sales (`lib/analytics/market-period.ts`). UFC: 0 sales at 30 days, 4,343 / $24,997 year to date.
8. Carried: the Dec 14 Dune link for the Aug–Oct 2025 migrants; the first full weekly re-price read under the 12-04 withdrawal rule (from 12-11).

## 2026-11-26 — REOPENED, chain-agnostic (supersedes the "Reopen flip HELD" line and "There is no sniper tab" below)

**Decision (Trevor, 11-26 9:35 AM PT):** "Do it all … visibility be interchangeable … a Flow or Aptos tag … aggregate across the multiple chains/wallets". Not a site-wide Aptos push: only per item (binder asset, sniper listing, moment-page sale).

Dated sample, 11-26 ~3:30 PM PT. Sessions log 2026-11 holds the full list, and the ledger 11-26 ~11:45 AM → 3:18 PM PT holds the revert paths.
- **Market open.** UFC is out of `CLOSED_MARKETS`. FMV is capped at the cheapest live single Rarible ask × APT/USD (trigger `fmv_snapshots_cap_ufc_to_aptos_ask`). Tabs: overview, collection, **sniper**, sets, analytics.
- **Per-item chain tags** (`components/collection/ChainTag.tsx`) appear on:
  - binder rows (one table and one value across chains; an Aptos address searchable directly);
  - every UFC sale row;
  - each Moment page (`/api/ufc/moment-chain`; owner never returned);
  - sniper rows.
- **Aptos is aggregated into:** the binder total, saved-wallet stats (dashboard / profile / email), the Set Tracker, the overview "Cheapest Aptos Asks" panel, the analytics Order Book Depth card, and concierge floors.
- **Lanes** (4×/day, `.github/workflows/ufc-aptos-sales-ingest.yml`): sales, wallet links, holdings, listings, identity link. `ufc-aptos-listings` is on the cadence watchlist; the rest auto-arm about 11-28.
- **Market reality:** 465 live Aptos asks, median $1.49. The last Aptos sale was 10-22, so "Priced from recent sales" reads 0 % and that is true.
- **Open:**
  - The Aug–Oct 2025 migrants link on 12-14 (Dune).
  - ~~No sales-silence ceiling (≈1 sale/month).~~ **Decided and shipped 12-04 (`20261204184349` + `20261204184705`):** an edition with no live single ask on Aptos and no sale in the trailing 365 days publishes no price (29 editions that day, $13,717 of a $20,567 catalog sum; a 1/1 at $6,300 on one sale 680 days old). Not a day count on the whole collection: at about one sale a month, silence is this market's normal state, and the 435 editions with a live ask have a price a buyer can act on. A new ask or a new sale restores the price on the next weekly re-price. First full re-price read owed from 12-11 (`docs/overnight/focus.md`, 12-04 steer).
  - A $1.86M troll ask sits in the book (medians are safe).

## 2026-11-15/16 — UFC Strike on Aptos is being built (supersedes "Aptos: watch, don't build" below)

**Decision (Trevor, 11-15):** UFC Strike on Aptos extends the existing `ufc_strike` collection. Plan: `claude/ufc-reopen-on-aptos-plan-2026-11-16.md` (claude.ai Project). Dated sample, 11-15 ~9 PM PT:
- **Lanes:** `.github/workflows/ufc-aptos-sales-ingest.yml`, 4×/day, applying. Its three steps:
  - `scripts/ufc-aptos-sales-ingest.mjs` → `sales` with `source='aptos_indexer_v1'`, `currency='APT'`, priced from `apt_usd_daily`;
  - `scripts/ufc-aptos-wallet-link.mjs` → `ufc_aptos_migration_matches` / `ufc_aptos_wallet_links` (Flow burn ↔ Aptos mint);
  - `scripts/ufc-aptos-holdings.mjs` → `ufc_aptos_holdings`.
- **First applied run:** 1,746 sales inserted (1,772 Aptos sales in all, $16.9k, 529 editions, cursor 5.56B of 8.07B). 93 wallet links, filling at about 320 mints per run. 35,238 holdings rows across 93 wallets.
- **Two ingest fixes vs the patch:**
  - Keyset paging: offset paging 408'd forever in busy windows.
  - Address normalisation: the indexer pads token addresses (`0x0…`) and events don't, so every `0x0…` token was skipped.
- **Binder (shipped 11-15, `aeded751b`):**
  - Flow holdings at current FMV with "Still on Flow — migrate to Aptos to trade".
  - An "On Aptos" section from `/api/ufc/aptos-holdings`, which is anon-public. It renders nothing for an unlinked collector, never $0.
- **Reopen flip HELD — decided 11-16 ~5:30 PM PT** (Claude Code; Trevor: "Do what you think is best"). The Aptos lane is at the chain head and the newest Aptos UFC sale is 10-22 (2,156 in all; 1 edition sold in the last 30 days), so a flip would label a dormant market live while every FMV stays STALE. Resume at ≥ 20 Aptos UFC sales in the trailing 30 days, or on Trevor's ask. The 458 editions priced before their Aptos history landed were re-priced the same evening (migration `20261117011341`). Previously: **Not done, waiting for Trevor to see the binder:** the reopen flip (`collections.market_closed_at`, `CLOSED_MARKETS`, the marketplace-status row, Rarible collection-page buy link, concierge copy). Every UFC FMV stays STALE until then.
- **Decided 11-15 10:08 PM PT** (Claude Code; Trevor: "do what you think is best"), measured over all 1,772 Aptos sales:
  - **UFC inventory-wallet sales stay in** `sales` / FMV: 22 sales, $259.64, 1.5 % of volume. This is the Top Shot / All Day rule: issuer sales and buy-backs are market sales, because a collector paid that price.
  - **No wash-trade exclusion:** only 2 round-trip sales (same token, same two wallets, both directions) on 1 edition, $0.12 in total.
  - **Wallet search keeps the chain player names.** The cache-canonical spellings would cost an alias lookup on the hot path, for a cosmetic difference.
  - Re-measure all three if Aptos volume grows ~10×.
- **Open:**
  - ✅ **Re-read 2026-11-24 ~7:15 PM PT (Claude Code cloud): all three resolved by the sweep.** `edition_fmv_current` now reads Geoff Neal **$3.00** (last sale $3.00), Brandon Moreno **$12.80** (last sale $12.80), and Bisping UFC 199 KO/TKO **$196.60** (last sale $196.60). All are labelled STALE, which is honest for a closed Flow market. Original: FMV spot checks (Geoff Neal $0.01 vs a $3.00 sale; Moreno $0.10 vs $12.80; Bisping $134.51 vs $196.60) wait for `fmv-recalc`'s page sweep. Its hot lane keys on `sold_at` within 36 h, so backfilled history is not "hot".
  - The Aug–Oct 2025 migrants (mainnet26 Flow node is gone) link via Dune on 12-14.
  - ✅ `scan-ufc-wallet` FIXED 11-15 ~9:50 PM PT (v56): its metadata script was rebuilt for the current `UFC_NFT` API, and it now reads the wallet from the query its caller sends. Every binder scan had failed since 04-14. Keep it: it fills the "On Flow" tile. `/api/ufc-wallet-scan` stays gated for anonymous visitors (an unbounded write path with no rate limit).

## 2026-11-09 night — audit-pass note

- Unchanged archive: 617 / 617 editions with an FMV row, 0.0 % HIGH/MEDIUM, 0 sales. Concierge probes on a UFC page declined challenges and offers with the closed-market fact; the sweep tools now refuse UFC outright. The Terms page no longer names Flowty.

## Where it stands
**A closed-market archive, published on purpose.** The Flow market is closed: the native studio feed ended 2025-08-07, and the last Flow sale of any kind was **2026-05-13 10:06 AM PT** ([lib/market-closed.ts](../../../lib/market-closed.ts); `v_collection_marketplace_status` = `shutdown`, buy CTAs off). UFC itself moved to Aptos.

Live reads, ~6:00 PM PT 10-17:
- **846,344** UFC sales. **0** in the last 30 days and **0** in the last 90.
- **617** editions (re-read 10-18 ~1:00 PM PT, after 99 chain-only moments were added that morning; 518 on 10-17). FMV is **573 STALE + 44 NO_DATA**, so HIGH/MED is **0.0%**. **That number is the honest label, not a regression.** The roadmap says "the only correct product answer is a label" ([roadmap-2026-08-03](../roadmap-2026-08-03.md) §141, §132).
- Holdings cache: 4,525 rows across 120 wallets, **0** with a null `edition_key`.
- Tabs: overview, collection, sets and analytics. **There is no sniper tab** (Trevor, 09-06; `pages` in [lib/collections.ts](../../../lib/collections.ts)).
- `MarketplaceStatusBanner` and the closed-market chrome label every surface.

## Shipped recently (since mid-September)
- **10-04:** 13,016 chain-verified Flowty/Dapper sales named from the chain's set metadata and promoted (`ufc_chain_set_editions`). UFC now holds **32,410** sales from the `flowty_chain_*` / `dapper_chain_tx_v1` sources, dated 2023-11 → 2026-04. Also: `get_edition_recent_sales` dropped from 7.1 s to 63 ms on the UFC editions that had timed out, and the market-cap rank line stopped saying "of 0 players".
- **10-10:** #186 closed as **not a defect**. The chain confirms our UFC holdings, and Dapper's `searchUFCNft` owner index is stale in both directions. UFC lock UI was removed after an on-chain check found no locking.
- **10-14:** the `/ufc/overview` About card no longer promises a sniper. The closed-market guard gained a trading-claim arm. The `ufc-listing-cache` route got an E5 heartbeat.
- **10-17:** UFC Series 0 (0 editions) is now `noindex` with honest copy (`3bcf40138`), and it is out of the sitemap (`f5a4aa06e`, verified live 4:10 PM PT).
- **10-22 (Cowork cloud, ~10:50 PM PT):** the edition hero clip plays again. The 10-18 registry change had switched UFC heroes to video, but `page.tsx` passed the bare `ipfs.io` URL and ipfs.io now sends `Cross-Origin-Resource-Policy`, so the browser blocked the `<video>` on every UFC edition page (6/6 in a 390 px sweep) and the hero fell back to the still. It now goes through `/api/public/ipfs-media/<cid>` like the grid tiles (`proxyIpfsUrl`).

## Open issues
No numbered register item is open for UFC. Recorded but not changed:
- ✅ **TIER and SERIES were wrong across the catalogue — corrected from the chain 2026-10-18 (~9:30 AM PT).** Every UFC tier was FABRICATED by `inferTier()` from edition size: <=999 "CHALLENGER", <=25,000 "CONTENDER". Neither exists on chain. The chain's TIER trait (`UFC_NFT.getSetMetadata`, stored in `public.ufc_chain_set_metadata`, 628 sets, migration `20261018160339`) is Common / Uncommon / Rare / Epic / Champion / Ultimate / Fandom. Over the 517 chain-mapped editions, 503 carried a fabricated tier, and the chain said Common 185, Rare 139, Uncommon 72, Fandom 64, Epic 33, Champion 9. Series disagreed on 405 (the old "371 NULL" line, plus 25 stored 1 where the chain says 0 and 17 stored 1 where it says 2). `tier_type` gained EPIC (`20261018160852`); the data fix is `20261018163000`. `enrich-ufc-wallet` now copies tier and series from editions instead of inventing them. The 14 catchphrase moments carry no TIER on chain, so they read NULL (unknown).
  - **Still open from this:** (a) ✅ ~~EPIC sorted below Common~~ — fixed 10-18 11:27 AM PT in `get_set_editions`, the only one of the seven tier-CASE functions that orders by the rank (series / player sort by FMV; team functions serve hubs UFC lacks). (b) `seed-ufc-editions` (edge, no caller) still carries an `inferTier`; fix it if it is ever revived.
- ⚠ **The chain's own SET taxonomy is not RPC's.** On chain, `SET` is a separate trait: Base 479, Maple Rush 37, Lights Out II 33, Collector's Choice 15, Dojo / Lights Out / Tapped 10 each, PRIDE FC 9, Icons and The 209 4 each, Starter Pack 1, plus 15 catchphrase / promo sets with no SET. RPC's UFC "sets" are EVENT + FIGHT TYPE groups ("UFC 260 KO TKO", 394 of them), an RPC convention since the May ingest. The 10-18 morning fixes repaired names inside that convention. They did not move moments into the chain's sets, and the ledger's "real on-chain set" wording overstates them. **Decided 10-18:** keep the event groups as the set label (see Needs Trevor).
- ✅ **FIXED 2026-10-18 ~8:22 AM PT from the chain:** `KHABIB-TIME-901` → Khabib Nurmagomedov / set "KHABIB TIME", `YOU-SUCK-2-0-750` → Matt Frevola / set "YOU SUCK 2.0" (on-chain Display + Editions, chain set ids 234 and 328). ~~**Two malformed rows:** `KHABIB-TIME-901` and `YOU-SUCK-2-0-750` (the mint number was parsed into the name). The literal UPDATE is held ([afternoon handoff 10-17](../../handoff-2026-10-17-cowork-afternoon-pass.md)).
- ✅ **Name-parsing bug FIXED across the catalogue 2026-10-18 8:32 AM PT from the chain** (migration `20261018153214`, backup table `audit_20261018_ufc_names_backup`): 19 sets with a leaked surname fragment, 10 Pride FC / Noche fighters carrying the set string, and 10 catchphrase moments whose fighter was the phrase. Each catchphrase fighter comes from the NFT's on-chain Display description. ✅ **Follow-up done the same morning (8:51–8:56 AM PT, Trevor "Do it all")**: the 147 tier-word-set editions moved to their chain sets (102 sets created), the 72 editions with no set link were linked (43 created), and six fighters got their chain spelling back (Sean O'Malley, Georges St-Pierre, Benoit Saint-Denis, Marc-Andre Barriault, Da'Mon Blackshear, Terrance McKinney). Script: `docs/audits/2026-10-18-ufc-tier-word-sets-and-fighter-punctuation.sql`. **Residue:** the three now-EMPTY `sets` rows "Contender" / "Challenger" / "Fandom" are not deleted (the MCP holds a DELETE). They are harmless (nothing lists an empty set), and removing them is the one-line DELETE in that script's comment.
- ✅ **Sales the catalogue could not name — FIXED 10-18 (10:52–11:07 AM PT).** The 100 real chain sets with no RPC edition now have one: 99 created from `getSetMetadata` (54 Champions, 13 Ultimates, 35 Origin 1/1s, …) and 1 linked. 671 historical sales ($83,036) were promoted onto 56 of them, and all 617 real chain sets are mapped. UFC now has 617 editions (was 518). Not created: 10 retired contract sets and the EMERALD KEY pack insert. Sets 621 and 623's gigantik videos were moved to ipfs at 11:25 AM; no UFC media references gigantik.
- ✅ ~~**Zero-yield lanes are still scheduled**~~ — disabled 10-18 ~7:15 AM PT (see Now 1).
- ✅ **Stale text — FIXED 2026-10-18 ~8:10 AM PT** (the registry header and `pitch` had already been corrected by another session; this pass fixed the rest: the `/analytics` methodology line, the UFC banner and moment-page copy ("is migrating" → "moved to Aptos; Flow trading closed in May 2026"), and the `collection_config` marketplace notes). Original list kept below:
  - The [lib/collections.ts](../../../lib/collections.ts) header says "UFC Strike — unpublished". It is `published: true`.
  - The UFC `pitch` says "147 editions tracked, 29 with FMV… backfill in progress". Live: 518 editions, all STALE, no backfill running.
  - The `v_collection_marketplace_status.notes` row still says "sales-indexer kept loose… studio history backfill + wallet walks continue" and "813k". Those lanes were retired 08-27 (#44), and the total is now 846k. ↳ ✅ **Already fixed (re-read 2026-10-23 ~10 PM PT, Claude Code cloud):** the live notes were rewritten 10-18 and read "~846k historical Flow sales … sales indexer and history backfills were retired 08-27 (#44)".
  - [roadmap-2026-08-02](../roadmap-2026-08-02.md) calls Flowty's UFC history "essentially absent… likely unrecoverable". That is now true only before the 2023-11 floor.

## Next — prioritized
**Now**
1. ✅ **DONE 2026-10-18 ~7:15 AM PT (Cowork cloud, Trevor: "Yes do it") — both cron-job.org entries DISABLED, not deleted (7804392, 7585607), confirmed Inactive on the jobs list; their `pipeline_cadence_watchlist` arms deactivated with notes.** Caller census: no pg_cron, `vercel.json`, GHA or in-repo caller. Re-measured over 30 d from `pipeline_runs_daily`: drain 1,417 runs, 0 written; resolver 1,415 runs, 0 found. The falsifier is already watched: `check_wmc_null_edition_key()` is collection-agnostic, and UFC had 0 null-key rows at retirement. `wallet-backfill-ufc` was NOT slowed: it has no console entry of its own (fired per wallet by `wallet-backfill-multicollection`, plus an in-route 12 h gate), so slowing it is a code change, not a console edit. ⓘ **Measured 10-18 ~7:45 AM PT and NOT changed:** 48 h = 720 runs at ~0.5 s each (~6 min of compute a day), in waves at 4–7 PM and 5–6 AM PT, still catching real holdings changes (391 rows in 30 d). A code change to slow it would cost more than it saves; re-open only if a run gets expensive. ~~Retire `ufc-enrichment-drain` and `ufc-stub-thumbnail-resolver`.~~
   - ↳ ✅ **Verified 10-18 ~6:48 PM PT (Claude Code cloud):** 0 `pipeline_runs` rows for either lane since the disable (last: drain 7:07 AM PT, resolver 7:12 AM PT).
   - *Why:* over 30 days, each ran 48 times a day. The drain wrote **0** rows, and since 10-16 it has found nothing ("no null-edition_key UFC rows"). The resolver found and wrote **0**, every day since 09-18. #44's rule: retire by measured yield.
   - *Gate:* neither job is in pg_cron, `vercel.json` or GHA, so the trigger is probably cron-job.org, which a sandbox cannot see. Enumerate every caller first, and add a ledger revert path.
   - *Falsifier:* a new null-key row appears. The wallet walk can create one, so leave a cheap weekly check or the watchlist row.
2. ~~**Correct the stale text listed above.**~~ ✅ Done 2026-10-18 ~8:10 AM PT (see "Stale text — FIXED" above).
   - The registry header, `pitch` and status-view notes are pure honesty fixes.
   - *Gate:* `grep -rl` `__tests__` for the pitch string before editing (registry-value rule). The view notes change through a migration.

**Next**
3. ✅ **DECIDED 10-18 ~5:44 PM PT (Claude Code cloud): leave `wallet-backfill-ufc` as it is — measured, it is not worth code.** It is a fire-and-forget child of `wallet-backfill-multicollection` (one call per saved wallet per 6-hourly seed refresh), not a schedule of its own. Over 30 d (`pipeline_runs_daily`): ~340 runs/day at ~0.5 s avg (p95 < 1 s since 09-21) = **~170 s of function time a day**, 0 failed runs since 10-03. It still writes: 14 (10-15), 14 (10-05), 11 (10-03), 5 (09-30), 36 (09-29), 74 (09-27). So the falsifier below (a 30-day total of 0) is NOT met. A per-collection cooldown in the orchestrator would save ~2 min a day and delay a real holdings change by up to 24 h. Re-open only if its p95 duration rises above ~10 s or the 30-day write total reaches 0. *Original item:* **Right-size `wallet-backfill-ufc`. Do not retire it.**
   - *Why:* about 340 runs a day re-read about 5,674 rows and usually write 0. It still catches real changes, though: 198 on 09-23, 74 on 09-27 and 14 on 10-15. Holdings change even without a market (transfers, migration burns).
   - *Falsifier:* if a 30-day total writes 0, drop it to daily.
4. ~~Repair the two malformed edition rows~~ — **decided 10-17: only from source metadata, never a guessed UPDATE** (see Needs Trevor).

**Later**
5. ✅ **DONE 2026-10-18 ~2:00 PM PT (`c417e7e5`): six routes + 13 route-only tests deleted, seven guards re-pinned, lint baseline 684 → 663; `wallet-backfill-ufc` and `ufc-enrichment-drain` kept (still running).** ~~Delete the dead UFC route code:~~ `ufc-listing-cache`, `ufc-listings-indexer`, `ufc-pipeline`, `ufc-sales-indexer` and the two history backfills. *Gate:* their callers are confirmed gone (#44 removed the last trigger), and the guards that read them are re-pinned.
6. ✅ ~~Back-fill `series` for the 371 NULL editions~~ — done from chain metadata 10-18 with the tier correction (it was an accuracy defect after all: 42 stored series were wrong, not just missing).
7. **Aptos:** watch, don't build. Revisit only if UFC on Aptos develops a real, indexable market.

## Decisions on record (do not re-litigate)
- **No sniper tab** while the market is closed (Trevor, 09-06). Restoring it is a one-word `pages` change if the market reopens.
- **Retire UFC search pipelines once history is ingested** (Trevor, 08-27, #44). Retire by per-pipeline yield, never by collection name.
- **HIGH/MED 0.0% stays.** No model manufactures a price for a dead market. Treat UFC volume and FMV as a floor, not a census.
- **No Offers in JSON-LD** for UFC (deliberate honesty, roadmap 08-03 §83). No lock UI (no on-chain locking). ~~There is no on-chain burn counter either, so market cap stays "Unknown"~~ **superseded 12-06: market cap = FMV × Moments on Aptos in collectors' wallets (see the two 12-06 decisions below)** (ledger 10-03).
- **Aptos is watch-only** ([roadmap-2026-07-10](../roadmap-2026-07-10.md)). *(Superseded 11-15 / 11-26: UFC is built on Aptos.)*
- **Market cap counts Aptos only (12-06, decided under Trevor's standing delegation; his to overturn).** Collector-held = Moments on Aptos minus UFC Strike's own wallets and its own live listings. A Moment that never left Flow is counted nowhere: it cannot be bought or sold. Burned stays unknown. Revert: ledger 12-06 1:52 PM PT.
- **Top Collector Leaderboard owners are shortened Aptos addresses, no usernames (12-06, same delegation).** RPC holds Flow→Aptos wallet links internally; printing a username beside an Aptos wallet would publish that link. Change only on Trevor's word.
- **No Aptos offers lane (12-06, measured).** Rarible's `offers::Activity` counter: 36 made, 25 cancelled, 6 accepted, all Aptos collections, all time. Re-read the counter before reopening.
- **Never read UFC holdings from `searchUFCNft`** (#186; [packs.md](../../reference/packs.md)).

## Needs Trevor

- ✅ **DONE 2026-10-18 8:19 PM PT — the 7 empty UFC set rows are deleted** (Trevor approved; a one-off pg_cron job returned `DELETE 7`, then was unscheduled; 0 of the 7 ids remain in `sets`). The rows were the 3 tier words (Contender, Challenger, Fandom) and 4 leaked-fragment sets emptied by `20261018153214`. Revert: re-insert from `audit_20261018_ufc_names_backup` (tbl `sets_empty_pending_delete`, 7 rows kept) via `jsonb_populate_record`. Statement: [the audit script](../../audits/2026-10-18-ufc-tier-word-sets-and-fighter-punctuation.sql).
- ✅ **UFC set pages: DECIDED 10-18 (Trevor delegated: "Do what you think is best") — keep the event + fight-type groups as the catalogue's set label; do not move editions into the chain SET trait.** Why: `set_name` is where the event and fight type live for UFC. `editions.name` is filled on only 219 of 518, and every surface renders "fighter — set name" (edition title, holdings, trophies, search). Moving to the chain sets would turn "Sean O'Malley — UFC 260 KO TKO" into "Sean O'Malley — Base Series 2", and a fighter's several Base moments would be told apart only by tier. The chain SET trait stays available in `ufc_chain_set_metadata.set_trait` (Base by series, Maple Rush, Lights Out II, Collector's Choice, Dojo, Lights Out, Tapped, PRIDE FC, Icons, The 209, Starter Pack). If a chain-set completion view is ever wanted, build it as an ADDITIONAL grouping over that table, not a re-parent of editions.

- ✅ **Zero-yield lanes: DECIDED 10-17 — retire them** at the next cron-job.org console session; slow `wallet-backfill-ufc` there too ([roadmap-status.md](../../reference/roadmap-status.md), "Decisions taken — the docs-refresh open list"). Not a Trevor decision any more, just console access.
- ✅ **Two malformed rows: DECIDED 10-17 — leave them as they are.** Re-read live ~8 PM PT: `KHABIB-TIME-901` ("Khabib Time 901", set "901") and `YOU-SUCK-2-0-750` ("You Suck 2 0 750", set "2 0"). Their true names cannot be verified on a closed market with no source metadata, and a guessed UPDATE would fabricate a label. Repair them only from source metadata.

## Where the detail lives
- [lib/market-closed.ts](../../../lib/market-closed.ts) · [lib/collections.ts](../../../lib/collections.ts)
- [known-issues.md](../../reference/known-issues.md): #44, #105/#106 (OG art), #186
- [ledger.md](../../overnight/ledger.md): 10-04, 10-10, 10-14 and 10-17 entries
- [roadmap-2026-08-03.md](../roadmap-2026-08-03.md) · [roadmap-2026-08-02.md](../roadmap-2026-08-02.md)
- [cron-and-schedulers.md](../../reference/cron-and-schedulers.md) · [sessions/2026-10.md](../../sessions/2026-10.md)
- [handoff-ufc-enrichment-decoupled-cron.md](../../handoff-ufc-enrichment-decoupled-cron.md) (why the drain exists)
