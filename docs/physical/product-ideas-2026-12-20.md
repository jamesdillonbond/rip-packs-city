# Physical cards in the product — ideas (2026-12-20)

**Trevor, 2026-12-20 7:06 PM PT:** "start coming up with physical card ideas too to see how we can integrate and bring it into product" (after the Refractor and Rare Candy intel). Nothing here is built or decided. It extends `docs/physical/README.md`, which lists what is already on `main` (all off) and his four open decisions. Every number is a dated sample; re-derive before quoting it.

## What we already have to build on

| Asset | State (12-20) |
|---|---|
| Sealed TCG prices (TCGCSV, nightly) | 7,932 products across Magic (3,858), Pokémon EN (3,000), One Piece (467), Pokémon JP (333), Lorcana (188), Riftbound (86); ~6,500 priced on 12-20. Internal only, `/admin/sealed`. MSRP seeded on 18. |
| Paper-card valuation code | `lib/physical/*`: range by grade, confirmed sales only, backtest gate (≤ 20 % median error, ≥ 60 % within ±25 %). Off; needs a paid sold-price feed (HCI ~$99/mo, Trevor's call). |
| Panini digital ↔ paper matcher | Built; 42,311 comparable editions. Waits for the same feed. |
| Holdings table draft | `physical-holdings-draft.sql`, not applied. |
| Pulls feed | Every row carries `source: 'onchain'` so logged physical rips can join later. |
| Realized pull rates (shipped tonight) | Measured value bands per drop. The same component can show a physical product's bands once rips are logged. |

## Ideas, cheapest first

### 1. Public sealed "rip or hold" board — free, data already flowing

A public `/insights/sealed` board: each booster box, ETB and display with today's market price, its MSRP where seeded, the spread, and the 30/90-day trend from our own nightly history. Rare Candy and Refractor show pulls; nobody we looked at shows a clean MSRP vs market history for sealed product across six games.

- **Why first:** costs nothing new (TCGCSV is free, the ingest has run nightly since 12-13), it is the pack-economics view RPC is known for, and it is a search-traffic wedge (people search "is X booster box worth it").
- **Needs from Trevor:** OK to show TCGCSV prices publicly, credited to TCGplayer via TCGCSV. Today they are internal by his 12-13 approval. More MSRPs seeded (18 of 7,932).
- **Honesty rules carried over:** a product with no price today shows "—", never $0; a spread is only shown where MSRP is seeded and sourced.

### 2. Pack EV for physical sets — the RPC signature, for Pokémon first

Expected value per booster pack = sum over rarities of (pull rate × average market price of that rarity's singles), against the pack's market price. This is exactly what RPC does for Top Shot drops.

- **Data:** TCGCSV also publishes singles prices (same files we already walk; we only keep sealed today). Pull rates by rarity are not official for Pokémon; community-measured rates exist and must be labelled as such, with the sample size.
- **Better than Rare Candy:** they print illustrative odds and disclaim them. We would show the inputs and the arithmetic.
- **Cost:** one new ingest lane for singles (much larger than sealed; scope it to sets released in the last 2 years first).

### 3. Log a physical rip → it joins Pulls

A signed-in collector logs a pack they opened: pick the product from the sealed catalogue, pick the cards pulled. RPC values each pull and the rip shows on `/insights/pulls` with a "logged" chip, beside on-chain rips.

- **Rules:** a logged rip is never ranked against on-chain rips and never feeds a drop's realized pull rates until enough logs exist (and then shown as "from N logged packs", separate from verified data). Usernames only, as on Pulls.
- **Bonus:** logs are the community pull-rate dataset idea 2 needs.
- **Needs:** the holdings table (decision 3 in README) or a small `physical_rips` table; a card picker (search, later a scanner).

### 4. One binder, two kinds of card

Physical holdings sit in the same binder as digital, in their own section with their own total. A paper value never enters RPC FMV (existing rule). Raw TCG cards can be valued from TCGCSV singles market price right away; graded cards stay "unpriced" until a graded feed passes the backtest.

- The Top 9 card shipped tonight can then include paper cards with a "Paper" chip.
- Trevor's open decision 4 (where physical sits vs the digital portfolio) — this proposes: same binder, separate section, separate total, never summed into the digital number.

### 5. Same card, two formats (Panini)

For the 42,311 matched Panini editions: digital sales next to paper sales of the same card number, with both print runs shown (they usually differ). "The paper Gold /10 sells for 6× its digital twin" is a post on its own. Waits on the paid feed.

### 6. "Should I grade this?" calculator

Raw price vs PSA 9 vs PSA 10 vs grading fee and turnaround → the grade a card needs to pay for itself. Needs graded sales (HCI or eBay Partner Network). The highest-intent physical-card question collectors ask.

### 7. Scanner, later

Rare Candy reports 286M scans; a scanner is the front door for physical collectors. Expensive to build well (image matching). Start with text search over the catalogue plus grading-cert lookup (PSA/BGS cert number → card and grade), which the off-by-default `app/api/physical/cert` route already starts.

### 8. Alerts

The sealed release alert already runs for ops (Telegram/email when a new product trades $10+ over MSRP per unit). A user-facing version: "tell me when this box drops below MSRP" or "when this card's market price moves 20%".

## Suggested order

1. Sealed board (idea 1), internal → public once Trevor OKs public TCGCSV prices.
2. Singles ingest for recent Pokémon sets, then set-level pack EV (idea 2).
3. Holdings + logged rips (ideas 3, 4) with raw TCG values from TCGCSV.
4. Graded values, Panini two-format and the grading calculator (ideas 5, 6) once the paid feed decision is made.

## Decisions only Trevor can make

1. Show TCGCSV (TCGplayer) sealed and singles prices publicly, credited.
2. Pull rates: show community-measured Pokémon rates with their sample size, or only our own logged rips.
3. Apply the holdings table (README decision 3) and where physical sits in the binder (decision 4; proposal above).
4. The graded sold-price feed: HCI ~$99/mo or eBay Partner Network (README decisions 1–2).
5. Whether vaulted, tokenized cards (Courtyard, Collector Crypt, Beezie) stay intel only (his 12-13 call) or become a bridge between digital and physical.

## Built 2026-12-20 evening (Trevor: "Yes do it all")

- **Idea 1:** `/sealed` is built and OFF; it answers 404 until `SEALED_BOARD_PUBLIC=1` (decision 1). Preview it with "Public view (preview)" on `/admin/sealed`. It is already a public path, so the env var is the only launch step. Adding it to the sitemap and the insights hub would follow launch.
- **Idea 2, half:** Pokémon EN singles are priced nightly for sets released in the last two years: 3,228 cards in 19 sets on the first pass. `/admin/tcg-sets` shows per set the cards priced, the top single, the pack price and value by rarity, with Ball-pattern cards in their own bucket. Pack EV waits on pull rates (decision 2); the table is ready (`tcg_set_pull_rates`, source and sample size required).
- Details and reverts: `docs/physical/README.md` and the ledger, 12-20 ~8:55–9:30 PM PT.

## Decisions (2026-12-20 ~10:35 PM PT, under Trevor's delegation)

- `/sealed` stays OFF until a verified MSRP covers ≥75% of the boxes, ETBs and bundles shown. Only verified MSRPs are ever printed publicly.
- Pull rates: official odds, or a named company's own study of ≥1,000 packs, enforced in the table. Never community tallies.
- Full reasoning and next steps: `docs/physical/README.md`, last section.
