# Panini pack EV — where it stands and the plan (2026-11-22)

Trevor, 2026-11-22: "Do we have panini pack EV accurate and dialed in?" → fix pass (ledger 2026-11-22 ~9:15 AM PT) → "Keep going and digging and probing and come up with a strategy." All figures below are **dated samples (2026-11-22 ~9:30 AM PT)** — re-derive before quoting.

Companion: [panini-fmv-packev-methodology.md](panini-fmv-packev-methodology.md) (how card FMV is built), [collections/panini.md](collections/panini.md) (the live Panini roadmap).

---

## 0. Progress (dated — newest first)

**2026-12-14 ~1:25 PM PT — backtest re-run, one week on (read-only; nothing published or changed)** (scheduled task set 12-06). Source: `select * from panini_pack_ev_pull_backtest()`, `panini_pack_ev_board`, `panini_pack_ev_tier_shadow`, `pipeline_runs`. All figures are samples from this read.

- ✅ **WC Stickers 1058 still holds.** Board: EV **$9.72** (12-06: $9.41), typical pull **$5**, `ev_modeled` true, pack $7. Realized ÷ expected **0.98** over ~5,059 opened packs (12-06: 1.01 over 4,120). Shadow `gate_ok` true. `panini-pack-ev-tier-shadow`: 75 of 75 runs ok in the last 3 days (hourly, no errors). Every run stops at its 80-second budget and covers 25–80 products, oldest first; every live pack's row is under 2 hours old against the 6-hour publish limit. No withdraw needed.
- **Every pack with at least 500 pulled cards:**

  | Pack | Opened (est.) | Realized vs expected per pack | Ratio (12-06) | Passes (12-06) |
  |---|---|---|---|---|
  | WC Stickers 1058 | 5,059 | $7.06 vs $7.19 | 0.98 (1.01) | yes (yes) |
  | Rolling Stones 1060 | 5,249 | $22.95 vs $24.95 | 0.92 (0.76) | **yes (no)** |
  | Mosaic Road to WC 719 | 2,751 | $7.52 vs $5.15 | 1.46 (1.49) | no (no) |
  | Prizm Black NWSL 1065 — new | 1,832 | $12.46 vs $13.04 | 0.96 | yes |
  | 2022 WC Prizm 755 | 1,666 | $7.14 vs $7.17 | 1.00 (1.00) | yes (yes) |
  | WNBA Hobby 1056 | 717 | $22.21 vs $18.88 | 1.18 (1.09) | **no (yes)** |
  | WNBA FOTL 1055 | 579 | $35.39 vs $30.74 | 1.15 (1.06) | **no (yes)** |
  | Mangaverse Football 1069 — new | 494 | $10.92 vs $10.77 | 1.01 | yes |
  | 2021 NFL Prizm 580 | 148 | $34.31 vs $6.65 | 5.16 | no |
  | WC Prizm Hobby 1038 / FOTL 1039 | 143 / 117 | $105.81 vs $75.04 / $162.80 vs $112.79 | 1.41 / 1.44 | no |

  These cover catalogued cards only (no Legendary pulls are visible in any pack), so a pass is still necessary, not sufficient. 580, 1038 and 1039 are far short of 500 opened packs.
- **WNBA Hobby 1056 / FOTL 1055 are past 500 opened packs and now FAIL** (1.18 and 1.15 against the 15 % limit; they read 1.09 / 1.06 a week ago on fewer pulls). The whole miss is the Epic tier: pulled Epics are worth $45.25 against the model's $34.96 (481 pulls; FOTL $45.88 vs $37.67). Uncommon and Ultra Rare match; Rare is 9 % low. The three WNBA packs still share one card pool in this test.
  - `gate_ok` is still false for both. Hobby: its Epic tier matches 1,151 catalogued cards against the 738 Panini lists (the note still says the serial range cannot separate this pack's parallels). FOTL: no over-match, but the price check on held-back cards fails in the Epic tier (Dual Color Blast 0.31 and Fearless Prizms Gold 0.38 predicted ÷ observed; Base Prizms Gold 0.88 on 191 cards). Both notes say 3 live packs share the product.
  - Legendary slot: 124 of 296 cards catalogued (42 %), the rest priced at an estimated $588 each. Not checkable.
  - Published Hobby EV (sales model) **$18** vs shadow design **$26.08** (12-06: $18 vs $26.03). Realized catalogued value is $22.21 per Hobby-sized pack, but that pools FOTL and White Sparkle pulls, so it is not a clean read of Hobby.
  - **Nothing has changed in the 12-06 finding**; the backtest now adds that the tier model under-prices WNBA Epics. Not publishable.
- **Prizm Black NWSL 1065 (new) is the closest candidate, not there yet.** Passes the backtest (0.96, 1,832 opened, every tier within 6 %), one pack on the product, design EV $19.17 ≈ catalogued EV $19.39. `gate_ok` is false on one held-back check: the Rare parallel Kaleidoscopic reads 0.899 against a 0.90 limit (15 cards). Its Legendary slot (48 % catalogued) carries about $3.50 of the $19.17. The board today shows $13.62 for it as an "at least" figure from the remaining-pool model, against an $18 pack.
- **Mangaverse Football 1069 (new) — not a candidate.** Passes on catalogued cards (1.01, ~494 opened), but `gate_ok` fails on seven Ultra Rare parallels (0.76–1.32), and the Legendary slot (28 % catalogued, estimated $552 a card) is about $9.40 of its $23.14 design EV.
- **Rolling Stones 1060 moved: 0.76 → 0.92, now a pass.** Epic pulls are $64.66 against $72.59 expected (12-06: $59.50 vs $86.45); the other tiers are within 3 %. The card-matching problem is not gone: the single-card pack 1063 still reads 0.23 ($21.12 vs $93.26, 57 pulls) and the two packs still share the Epic pool. `gate_ok` false (two small held-back checks in fully catalogued tiers). Design EV $39.91 on a $16 pack, with about $25 of it from the shared Epic tier. Not publishable.
- **755 and 719: no material change.** 755 design EV $30.71 vs catalogued $18.41 (1.67×). 719 still 1.46, same under-priced tiers (Rare $5.41 vs $3.46, Ultra Rare $18.17 vs $9.00).
- **Publishable from the tier model today: Stickers only (already published).** `panini_pack_ev_tier_publish` still holds the single 1058 row.
- **Decision for Trevor:** whether to publish 1065 from the tier model once its `gate_ok` reads true (it needs a `panini_pack_ev_tier_publish` row; the gate is not to be loosened to get there). It would replace the "at least $13.62" with about $19 on an $18 pack. No other decision is open.

**2026-12-06 ~2:20 PM PT — the three backtest decisions, done** (Trevor: "Do it all"). Migration `audit_20261206_panini_pack_ev_tier_model_published_for_backtested_packs`.
- ✅ **WC Stickers 1058 is published from the tier model's design view.** Live on the board: EV **$9.41**, typical pull **$5** (one card slot at its median card × 5), +$2 against the $7 pack floor. The pack card says the EV includes an estimate for cards nobody has listed yet.
- **How a pack gets published from the tier model:** a row in `panini_pack_ev_tier_publish` (an explicit approval after a backtest), plus the model's own `gate_ok`, a design EV, a typical pull and a run under 6 hours old. Removing the row un-publishes the pack at once. The tier branch wins over the remaining-pool model and never over the guaranteed-contents, WC or WNBA models.
- **Control:** every other pack's board row was identical before and after (390 rows, same hash, 35 modeled both times).
- ✅ **The "remaining" view is retired.** `ev_remaining_usd` is no longer computed (the column is kept, empty, and commented as retired).
- ✅ **The gate is counted from pulls, with a per-tier test for slow products:** `select * from panini_pack_ev_pull_backtest()` (read-only, on demand, every live pack with a `rarity_distribution`). Per pack it gives pulls, opened packs estimated from pulls, and realized vs expected value per pack over the **catalogued** cards (each tier's pulled cards against the same cards weighted by what was still in packs). `passes` = at least 500 pulled cards, at least 30 in every tier that is 1 % or more of expected pulls, and realized within 15 % of expected. It never publishes anything.
- **First read of it (12-06):**

  | Pack | Opened (est.) | Realized ÷ expected | Passes |
  |---|---|---|---|
  | WC Stickers 1058 | 4,120 | 1.01 | yes |
  | 2022 WC Prizm 755 | 1,354 | 1.00 | yes |
  | WNBA Hobby 1056 / FOTL 1055 (pooled: 3 packs share the cards) | 547 / 442 | 1.09 / 1.06 | yes |
  | Rolling Stones 1060 | 4,626 | 0.76 | no |
  | Pack 719 | 2,521 | 1.49 | no |

  Only Stickers is published. This test covers the catalogued part of the model only, so a pass is necessary, not sufficient: 755's rare tiers are thinly catalogued (it passed the shadow's own validation on 11-22 with one live pack), and WNBA Hobby is still blocked by `gate_ok` (its Epic tier matches more cards than Panini lists) and by the un-catalogued Legendary slot.
- **The open items, closed the same day (~3:35 PM PT; reads from `panini_pack_ev_pull_backtest()` and the shadow's `validation`):**
  - **2022 WC Prizm 755 is not a candidate.** Its catalogued cards pull as expected (0.99), but the design EV ($31.94) is 1.7× the catalogued EV ($18.87): the estimate for uncatalogued cards is carrying it (uncatalogued Epics predicted at $244 against $59 for the catalogued ones, with Epic 39 % and Rare 51 % catalogued). The shadow's own gate is false (Common holdout 1.13 at 90 % coverage), and its Ultra Rare pulls came in at $3.58 against $9.59 expected (55 pulls).
  - **Rolling Stones 1060 (0.77) is a card-matching problem, not a price problem.** Uncommon, Rare and Ultra Rare pull within 2 % of expected; only Epic is off ($59.50 realized vs $86.45, 758 pulls). Two packs share the product (1060 and the single-card pack 1063, which reads 0.27), so the Epic tier pools cards that ship in different packs. Same over-match class as WC Hobby; neither pack can be priced by tier until the packs' Epic parallels are told apart.
  - **Pack 719 (2022 Mosaic Road to World Cup, 1.49) — the model under-prices its rarer cards.** Common is right ($1.22 vs $1.18); Rare $5.58 vs $3.58 (1,029 pulls), Ultra Rare $21.15 vs $9.89, Epic $205 vs $78 (16 pulls). The shadow's holdout says the same thing from the other side (predicted ÷ observed 0.46–0.77 on its Rare, Ultra Rare and Epic parallels), with those tiers 25–58 % catalogued. Not a candidate.
  - **Typical pull above design EV: one real defect, fixed (`audit_20261206_panini_tier_typical_pull_counts_uncatalogued_cards`).** The typical pull took its median over catalogued cards only, so pack 786 (one Epic tier, 4 of 400 cards catalogued) read $200 on a $102 design EV. Uncatalogued cards now enter the median at their predicted mean: 786 reads $101.75. Packs 93 and 787 were not defects — a median can sit above a mean when most cards are worth about the same and a few are worth less ($6.00 vs $5.96 and $4.91). Correction: the earlier line here said a correct median "cannot" exceed the mean; it can. Stickers is unchanged at $5.
  - **So nothing else is publishable from the tier model today.** What would change that: telling apart the parallels of packs that share a product (WC, WNBA, Rolling Stones), and a way to check the price given to cards nobody has listed (755, 719, the Legendary slots).
- **Left as is, on purpose:** the empty `ev_remaining_usd` column (removing it needs a confirmation at the Supabase prompt; it is harmless). The Stickers card has no "packs that beat the price" tile: that figure comes from the pack simulation, which does not cover tier-model packs yet.
- 🗓 **One scheduled task remains, outside this thread:** "Panini pack-EV backtest re-run (WNBA)", 12-14 1:20 PM PT, fresh session, read-only.

**2026-12-06 ~1:50 PM PT — first pull-ledger backtest (read-only; no EV published or changed)** (scheduled task set 11-22). Window: each card's first and last ledger reading, 11-14 → 12-06, median 15.1 days. Queries: read-only SELECTs, recorded in `claude/panini-pack-ev-backtest-2026-12-06.sql` in the project.

*Step 1 — enough readings?* Yes. Cards with ≥ 2 readings: WC Stickers 3,341 / 3,681 (91 %) · Moonbirds 108 / 108 · WC Prizm 5,391 / 5,400 · WNBA 2,058 / 2,069. No card's `still_in_packs` ever rose between readings. The cards without 2 readings are mostly 1/1s, which are pulled before they are ever catalogued.

**Three findings change the method before any number is used:**
1. **A drop in `packs_remaining` counts packs SOLD, not packs OPENED.** In the same windows, the catalogued pulls came to:
   - WNBA Hobby + FOTL: **1.58×** the cards sold (holders are opening a backlog).
   - WNBA White Sparkle 1062: **0.40×** — 626 packs sold, only ~145 opened.
   - WC Stickers: 0.95×. Only its fully catalogued tiers (Common 0.976, Uncommon 0.983 of Panini's share) let us calibrate opens against sales.
   
   So "≥ 500 opened packs" is counted here from **pulls ÷ cards per pack**, not from the sales counter.
2. **Packs are uniform random draws — every rarity tier empties at the same rate.** `still_in_packs ÷ minted` per tier, catalogued cards (12-06):
   - Stickers: Common 26.7 % · Uncommon 26.6 % · Ultra Rare 26.4 % · Epic 24.5 % — against 25.8 % of packs unsold.
   - WNBA: 28–30 % in every tier.
   - WC Prizm: 9.6–10.3 % in every tier.
   
   **The remaining pool's tier mix therefore equals Panini's `rarity_distribution` (the "design" mix).** The shadow's "remaining" view comes out lower only because it reads uncatalogued sealed cards as ~0 (the Stickers pool's cover ratio is 1.006, but the catalogued `still_in_packs` figures are a day or two stale).
3. **Pulls of uncatalogued cards are invisible, and they are the rare ones.** Stickers pulls per opened card, catalogued only, against design:
   - Common 0.585 vs 0.600 and Uncommon 0.317 vs 0.322 — short by the same ~2 % sales-vs-opens gap.
   - Ultra Rare 0.042 vs 0.059 and Epic 0.006 vs 0.018 — short by 28 % and 66 %, exactly the tiers that are 84 % and 43 % catalogued.
   - Legendary 0 vs 0.0012 — a 1/1 shows up only after it has been pulled. 91 new Legendary editions were catalogued during the window, against ~25 expected pulls.
   
   The missing ~2.7 % of pulls is what uniform depletion predicts for the uncatalogued sealed cards (~2,050 Epic + ~1,680 Ultra Rare + ~250 Legendary).

**Step 3a — which mix is right:** the **design** mix. The catalogued-only "remaining" mix (Stickers 61.8 / 33.4 / 4.2 / 0.6 / 0 %) matches the catalogued pulls (62.1 / 33.6 / 3.8 / 0.5 / 0 %) only because both leave out the same uncatalogued cards. The depletion rates show that the full remaining pool has the design shares. WNBA Hobby + FOTL catalogued pulls were Uncommon 45.1 / Rare 29.6 / Ultra Rare 12.4 / Epic 12.9 %. That sits between the Hobby design (50 / 28.6 / 12.5 / 8.7) and the FOTL design (47.7 / 27.3 / 11.9 / 12.8), consistent with the mix of packs being opened.

**Step 3b — realized value per opened pack** (each card at its latest FMV, capped at its lowest live ask, as the models price):

| Pack | Opened (pulls ÷ cards) | Realized, catalogued pulls | + invisible pulls | Realized estimate | Published | Shadow design | Shadow remaining |
|---|---|---|---|---|---|---|---|
| **WC Stickers 1058** | **~4,100** | $7.66 (5 × $1.533 per opened card) | +$1.3 to +$2.4 | **≈ $9.0–10.0** | withheld¹ | **$9.41** | $7.29 |
| WNBA Hobby + FOTL 1056/1055 | ~470 (2,117 pulls) | $5.83 per catalogued pull | Legendary 0.25 % × ~$536 | n/a² | Hobby $18 (sales model) | Hobby $26.03 · FOTL $48.22 | n/a |
| WNBA White Sparkle 1062 | ~145 | $53.80–60.67 per pack | — | n/a | withheld | $85.50 (over-match flagged) | n/a |
| WC Prizm Hobby + FOTL 1038/1039 | ~80 (360 pulls) | $17.35 per pull | — | n/a | Hobby $61 | Hobby $64.45 | n/a |
| WC Animal Print 1051 | ~25 | ~$392–400 per pack | — | n/a | withheld | $455.55 (over-match) | n/a |
| Moonbirds 1049 | ~7 | $9.30 per pull | — | n/a | withheld | $95.97 | $51.27 |

¹ **Stickers has no published EV today.** `panini_pack_ev_pool` (12-06 12:53 PM PT): "too little of the remaining pool value is priced with confidence or backed by recorded sales". The board shows "not modeled · mixed pool". The 11-22 "at least $6.75" floor is no longer live.
² Too few opens to test. Directional only.

How the invisible-pull adjustment was priced: the share uniform depletion implies per tier (Ultra Rare 0.0156, Epic 0.0119, Legendary 0.0012 of opened cards), valued at the shadow's own `missing_e_usd` (Ultra Rare $3.82, Epic $23.03, Legendary $116.60) → +$2.37 per pack. With Epics at their catalogued median ($5.50) instead → +$1.32. **The verdict does not depend on these prices.** Design passes unless the invisible cards average under ~$3.80. Remaining fails even if every invisible Epic is worth $0: the Legendaries and Ultra Rares alone add ~$1.0, which puts realized above $8.58.

Tier sanity (Stickers, realized value per catalogued pull vs the shadow's catalogued tier mean): Common $1.066 vs $1.07 · Uncommon $1.054 vs $1.04 · Ultra Rare $3.58 vs $3.98 · Epic $67.4 vs $35.2. Epic rests on n = 96 heavy-tailed pulls: ±~$16 on its mean, about ±$0.5 per pack.

**Step 4 — the gate (|EV − realized| ≤ 15 % over ≥ 500 opened packs):**
- **WC Stickers 1058 — the design view PASSES:** $9.41 vs realized ≈ $9.0–10.0, between −6 % and +5 %, over ~4,100 opened packs. The remaining view **fails** ($7.29 is 19–27 % low). The other publication conditions hold too: `gate_ok = true` (no over-match, every tier priced, holdout within bounds), and its cards live in its linked set 850180.
- **WNBA Hobby/FOTL — not yet testable** (~470 opened). The pull rate is ~140 a day, so it crosses 500 within days and can be re-run then. Directional: realized catalogued value per card is $5.8 against a design blend of ~$7.6. The un-catalogued Legendary slot (0.25 % × ~$536 ≈ $5.4 per 4-card pack) is most of that gap, so the backtest cannot settle WNBA without a way to price the invisible 1/1s.
- **WNBA White Sparkle, WC Prizm, Animal Print, Moonbirds — untestable** (7–145 opened). At their current rates, Moonbirds and Animal Print sell out before they reach 500. **The 500-pack rule cannot validate slow products.** The only test left for them is per-tier: realized value per pulled card vs the model's tier mean, pooled across products.
- Everything stays as it is until Trevor decides (below). Nothing was published.

**Decisions for Trevor (from this backtest):**
1. **Publish WC Stickers 1058 from the tier model's design view ($9.41, typical pull leading)?** It is the only product that passed, and it has had no EV on the board since the pool model's confidence gate withheld it. Recommendation: yes, with "typical pull" leading and the EV labelled as including cards nobody has listed yet.
2. **Retire the "remaining" view** (`ev_remaining_usd`). Uniform depletion shows it is biased low wherever the catalogue is incomplete, so it should not stand in for remaining-pool EV. Recommendation: yes.
3. **Re-count the 500-pack gate from pulls, not `packs_remaining`, and add a per-tier pooled test for slow products.** Otherwise Moonbirds, the special packs and the older products can never qualify. Recommendation: yes. Re-run the WNBA Hobby test after 12-13.

**2026-11-22 ~1:15 PM PT — follow-ups after close-out** (Trevor: "Keep going").
- The 12:49 PM shadow run covered every newly linked product (68 products, 368 packs, 66 s of its 80 s budget; stalest-first rotation absorbs any overflow).
- **A Panini product's cards can span several card-set ids.** The art paths prove it:
  - "2024-25 Best of The NBA" (pack 998, linked to 2170) draws inserts from sets 2200 and 2205.
  - WNBA Select Inserts Craft (1018 → 2215) draws from 2283.
  - 2023-24 Artistic Selections (896 → 1964) draws from 2015.

  All three packs are withheld today, so nothing wrong is published. But the tier model reads ONE set per product, so **no pack may be published from the tier model unless its product's cards live in its linked set** — add this to the publication gate alongside the backtest.
- **Never give two `panini_products` rows the same name.** The route builds a name → set map, and the last row read wins, which could flip a pack to the wrong set. So the insert-only sets 2200 / 2205 / 2015 / 2283 / 2460 stay unnamed on purpose.
- **NWSL #1065 ("2026 Panini NFT Prizm Black NWSL Soccer Packs", sold out 11-20) — open, owned by the NWSL thread.**
  - Its card sets 2478 + 2460 were admitted at 11:40 AM PT. The pack-page cap fix (12:40 PM PT) should capture the drop page on the 2 PM PT runner pass.
  - It links only when set **2478** carries Panini's exact `collection_name`, which the page does not expose outside its signed queries.
  - **Next step:** after the pack row exists, set `panini_products.name` for 2478 = that row's `product_name`, and set its `product_set_id`. Leave 2460 unnamed.
  - **Scheduled** (Trevor approved, 1:19 PM PT): a one-time task at **4:37 PM PT 11-22** does exactly this step, or reports and changes nothing if the pack is still uncaptured.

**2026-11-22 ~12:40 PM PT — thread close-out** (Trevor: "Do what you think is best, and research the answers yourself … leaving nothing unresolved").
- ✅ **P2.9 decided and shipped** (`20261122203555`). Research first: C8's premise was stale. Since 11-12 every Panini LOW/MEDIUM/HIGH/STALE FMV reaching the cross-collection `fmv_snapshots` (edition pages, wallets, portfolio) is already capped at the lowest live ask by `fmv_snapshots_cap_panini_low_to_live_ask()` — its shadow read: within ±25 % of the next sale 11.8 → 30.3 %, ratio 2.17 → 1.40. The gap was four boards reading Panini's own UNcapped table as a VALUE (squeeze, player, nation, special serials): 483 of 5,285 WC editions (9.1 %) above a fresh ask, median 1.64×, sealed exposure overstated 6.9 %. **Rule: a VALUE is capped at the live ask everywhere; a DEAL is not** (a deal is an ask below FMV — capping would delete every deal by construction; `panini_deal_board_all` is unchanged and already also requires the ask to undercut recent sales). One helper, `panini_fmv_capped_at_live_ask()`, mirrors the trigger's ask exactly. Verified: squeeze exposure $680,616 → $633,468, the board now shows exactly the edition page's number (`_askcap`), squeeze refresh 726 ms, deals 1,583.
- ✅ **P2.7 closed.** The two "missing" Bad Eggs products were never missing — set **850147** (Introducing the Clans, 172 cards) and **850179** (New Yolk City, 273 cards) were registered and walked but unnamed, the same gap as 2130/850130 (found on Panini's own Entertainment grid in Trevor's Chrome; matched by mint caps). Also found **2123 = 2024 WNBA Rookie Royalty** (same tier structure as pack 1000). Named and linked (`20261122203835`): packs 1012/1013, 1053/1057/1061, 1000. Two newly priced by the existing guaranteed-contents model on real sales: New Yolk City Green (4 × Base Green #/49, 173 sales) $13.48 vs $13; Bronze (1 × #/45, 35 sales) $8.58 vs $18. The rest stay correctly withheld (mixed-pool contents or thin sales).
- Left as-is, on purpose: 2022 NFL Dilfer's Dimes (6 packs, 11–31 sealed each) and 2022 NRJ Music Awards (2 sealed) — no walked card set to link; not worth a runner change.
- **Nothing from this thread is open** except the dated backtest (scheduled task, 2026-12-06 1:23 PM PT), which decides whether any product moves to the tier model.

**2026-11-22 ~12:25 PM PT — follow-ups** (Trevor: "Do what you can").
- ✅ **Over-match gate applied** (`20261122201452`): 87 of 358 shadow packs over-match and no longer pass; 50 pass (was 95). None of WC/WNBA Hobby, FOTL or the special packs passes.
- ✅ **Rolling Stones + 2025 Bad Eggs packs linked now** (`20261122201616`, the value the route would write at its next pack capture): 1060/1063 → 2130, 979/990 → 850130. The board's note for them is now accurate — 979/1060 "contents aren't fixed slots", 990/1063 "not enough recorded sales" — all four correctly withheld. They join the shadow at its next :49 run.
- 🗓 A scheduled task runs the pull-ledger backtest on ~2026-12-06.

**2026-11-22 ~11:25 AM PT — P1 + P2 pass** (Trevor: "Work through all you can for p1 and p2").

| Item | State |
|---|---|
| P0.1 Moonbirds sales fix + key-shape watch | ✅ live (sales ingest accepts `packcard-a_b_c_d_e`; Sentinel warns on any unrecognised key shape) |
| P0.2 tier-coverage gate + "at least $X" | ✅ live — Moonbirds (Legendary 5/24) and WC Stickers (Epic 406/1,920) read "at least" |
| P0.3 pull ledger | ✅ live since 11-22 (`panini_edition_supply_obs`, job :54). **Backtest not yet measurable:** ~1 reading per card so far. Re-read ~2026-12-06. |
| **P1.4 tier-composition model** | 🟡 **built as a SHADOW, not published** — `panini_pack_ev_tier_shadow` / `refresh_panini_pack_ev_tier_shadow()` hourly at :49; 63 products, 358 packs, ~52 s/run. Gate: validation (below) **and** the pull-ledger backtest. |
| P1.5 special single-parallel packs | 🟡 in the shadow, matched by Panini's per-tier serial range (`min_end_seq..max_end_seq`); several over-match (see below) |
| P1.6 FOTL slots | 🟡 in the shadow (1039 design $110 vs cost $114; 1055 $47.52 vs $55) but their Epic tier over-matches → the 90 %-indexed withhold stays |
| P2.7 link Bad Eggs / Rolling Stones | ✅ closed 12:40 PM PT (see the close-out above). Earlier state: 🟡 **half done** — set 2130 = 2026 Prizm The Rolling Stones, set 850130 = 2025 Prizm Bad Eggs (evidence: mint caps vs each product's serial ranges) named in `panini_products`, so the next ingest run links packs 979, 990, 1060, 1063. **Bad Eggs "Introducing the Clans" and "New Yolk City" have no set id** — the runner's Entertainment grid has never reported their cards; needs a runner-side look. |
| P2.8 older products | 🟡 in the shadow; 3 packs pass validation with a single live pack (Hoops 772 $6.03 vs $8 cost; 2022-23 Prizm Bball 791 $9.90 vs $27; 2022 WC Prizm 755 $21.15 vs $18) — **not published**, see "what the shadow taught" |
| P2.9 pricing rule (cap FMV at ask everywhere) | ✅ decided 12:35 PM PT — values capped everywhere, deals not (see the close-out above) |

**What building the tier model taught (11-22, measured):**
1. **A per-parallel slope model is unstable.** `log p = b_q + k_q·player` fitted slopes of ~6.8 on rare parallels and over-predicted held-out cards 2.3–5.8× (pooled, 5-fold). Rejected.
2. **A decile-binned model never extrapolates past an observed price** (a missing card is priced at the catalogued mean of its parallel within its player's decile). 5-fold holdout, pooled pred/obs, WC Stickers: Silver 1.03 · Blue 1.03 · Red 0.79 · Black 0.86 · Gold 0.67 · Green 0.58; Moonbirds: every parallel 0.94–1.15. **Complete tiers pass ±10 %; rare tiers run 14–42 % LOW with wide fold swings** (a few star cards carry each tier's mean). Shipped as the shadow's engine.
3. **"As designed" ≠ "what's left in the packs".** Panini's `rarity_distribution` is the MINTED mix. The remaining pool is bounded by supply: `packs_remaining × cards − catalogued still_in_packs` is the only room left for uncatalogued cards. Moonbirds: that room is ~3 cards, so its true EV is at most ~$66 (floor $57.22, shadow remaining $60.43) even though the design-mix EV is $104 — most Legendaries are already pulled. Stickers: shadow remaining $7.59, design $9.43 (floor $6.75). **The pull ledger decides which view predicts pulls; until then neither is published.**
4. **A tier's serial range is necessary but not sufficient.** Hobby, FOTL-exclusive and insert parallels share caps: WC Hobby Epic matches 3,071 catalogued cards vs Panini's 1,982 distinct; special pack 1051 values at $651 on a $220 cost. Such packs must never pass the gate — the "over-match" gate is written (`claude/patches/2026-11-22-panini-pack-ev-pool/…overmatch_gate.sql` in the project) but **not applied**: its approval prompt was auto-cancelled twice. Applied 12:14 PM PT on the third attempt (`20261122201452`).
5. **A >2× published-vs-tier gap was a matching bug, not a pricing bug** (Serie A 1041 $6.26 vs $37.67 → $8.74 after the serial-range fix; the rest is median vs mean).

**Next (in order):** at ~12-06 build the backtest on the pull ledger (realized pull mix per tier vs `rarity_distribution` vs remaining; realized value per opened pack vs shadow and published) · find the two missing Bad Eggs set ids on the runner · decide P2.9.

---

## 1. Where it stands

| Measure | Value |
|---|---|
| Live Panini pack listings | 375 (32 with an EV) |
| Packs opened, last 30 days | **88,042** — 84,685 of them on a pack with an EV (96 %) |
| …of which WC Stickers (1058) | 83,993 |
| Opened **excluding Stickers** | **4,049 — only 692 priced (17 %)** |
| Packs with any opens in 30 days | 81 |

The headline coverage is one product. Outside WC Stickers, five of every six packs collectors actually opened had no EV.

**Where the openings are (30 days, excluding Stickers):** WNBA Hobby 575 (priced) · WNBA White Sparkle 1062 468 · WNBA FOTL 1055 409 · 2022-23 Prizm Basketball 398 · Hoops 196 · NFL Draft Emoji 174 · Bad Eggs 149 · 2025 Prizm Football 145 · 2021 Select Football 139 · WC White Sparkle 1043 135 · Mosaic Football 127 · WC FOTL 104 · Rolling Stones 101 + 73. Sealed-dollar rankings are useless here (asks like $455,000 for one pack); **openings are the demand signal.**

## 2. What the probes found — the constraints, in order of how much they cost

### C1. The catalogue only sees a card once someone lists it — and the rare tiers are the ones nobody has listed
Panini publishes, per pack, its own composition (`panini_pack_state.raw → pack_config_info.rarity_distribution`: tier, share of cards, distinct cards, cards minted, serial cap). Against that, our catalogue (`panini_editions`) holds:

| Product | Distinct cards (Panini) | Catalogued | Share |
|---|---|---|---|
| 2021-22 Select Basketball | 3,916 | 426 | 11 % |
| 2021 Select Football | 4,880 | 651 | 13 % |
| 2022 Mosaic Football | 4,922 | 556 | 11 % |
| 2022-23 Prizm Basketball | 4,037 | 1,276 | 32 % |
| 2022 Hoops | 3,752 | 1,381 | 37 % |
| 2021 NFL Prizm | 3,238 | 1,583 | 49 % |
| 2026 WC Prizm | 6,570 | 5,355 | 82 % |
| 2026 WNBA Prizm | 2,310 | 2,019 | 87 % |

And the gap is not random. **WC Stickers by tier:** Common 926/960 catalogued, Uncommon 954/960, Ultra Rare 550/960, **Epic 406/1,920**, **Legendary (1/1) 80/960 — none of them still in packs.** The remaining-pool model's supply check (0.975) passed because cheap cards dominate the card count; it is blind to which *tiers* are missing.

**Consequence:** a remaining-pool EV is biased **low** wherever the rare tiers are under-catalogued. Stickers: pool EV **$6.75**; Panini's tier shares × catalogued per-tier prices give **~$12** (Common 60 % × $1.12, Uncommon 32.2 % × $1.03, Ultra Rare 5.9 % × $3.77, Epic 1.8 % × $59.49, Legendary 0.12 % × $126). The truth is between: the catalogued Epics skew to stars (median $5.50 vs mean $59.49), and the missing 1/1s are not worth $0. **The published $6.75 is a floor, not an estimate.** The same bias applies, smaller, to the WC and WNBA product models (82–87 % catalogued).

### C2. Panini's published composition is listing-independent — and nothing uses it
Sealed packs are random draws, so the expected composition of a remaining pack equals the published tier shares (cards minted per tier ÷ total; verified: Stickers 480,960 / 801,600 = 60.0 % = the published Common share). That turns the problem from "find every card" into "**price each tier**", which needs a representative price per tier, not a complete catalogue.

### C3. Sales capture holes look like thin markets
`panini_sales_ingest` accepted only `<card>__<serial>_<cap>` keys. Moonbirds (850178) keys its sales `packcard-850178_104_7_7_10` (single underscore), so **every Moonbirds sale was dropped** — 0 rows while 1,160 of its serials carry a last sale. Its FMVs still read MEDIUM (fed from serial last sales), which is how the pool model's sale-backed gate surfaced it. Only 850178 uses this shape (850180, 850179, 2130 all use `__`). **Fix written and verified, not applied** (blocked by the session's safety gate because it backfills 1,160 rows into production): `claude/patches/2026-11-22-panini-pack-ev-pool/20261122173500_…accepts_single_underscore_card_keys.sql` in the project. Nothing alarms on `offered ≠ valid` in that function's return.

### C4. New non-sports products are not linked at all
Bad Eggs (1053, 1061) and The Rolling Stones (1060, 1063) have `product_set_id = NULL` in `panini_pack_state` and no `panini_products` row — no cards, no sales, no prices. 348 packs opened in ~2 weeks. Runner-side (the grid enumerates by sport tab; these may have none).

### C5. Special single-parallel packs of modeled products
WNBA White Sparkle (1062, 468 opened, one /8 card), WC White Sparkle (1043), WC Animal Print (1051): each is one parallel. Today they fall to the guaranteed-slot model and fail its sale-count gate. Their cards were also, until today, inside the Hobby pools (fixed 11-22).

### C6. FOTL exclusive slots are under-indexed
WC FOTL 730 / 1,296 exclusive cards indexed, WNBA FOTL 1,780 / 2,161 → both withheld (90 % rule). This is C1 for one slot; the tier model (C2) is the way out.

### C7. No ground truth for pack EV
We never observe a pull, so no pack-EV number has ever been backtested. Card FMV has out-of-sample backtests; pack EV has only internal consistency checks (three methods agreeing on WC Hobby $61–63 today).

### C8. Card prices above the cheapest listing
FMV 1.4.x caps only LOW prices at the live ask; 38 % of the Stickers pool was priced above its own ask (median 2×). Pack EV now caps at the ask; edition FMV does not. A pricing-rule decision for Trevor.

> **Correction (11-22 PM):** the premise was stale — `fmv_snapshots` has capped every Panini sale tier at the live ask since 11-12; only `panini_fmv_snapshots` (Panini's own table) is uncapped. Resolved in §0: values capped everywhere, deals not.

## 3. Principles (unchanged, restated)
- **Accuracy is the gate.** A withheld EV beats a wrong one; a floor is labelled a floor.
- **Typical pull leads**; a positive mean edge is never the headline (page already does this).
- **Every published number names its evidence** — tier coverage, sale backing, supply cover — and is gated on it.
- **One engine, not one model per product.** Today: a WC view, a WNBA sales model, a guaranteed-slot view and a pool model. Each new product has meant a new model.

## 4. The plan

### P0 — this week (small, unblock and stop understating)
1. **Apply the Moonbirds sales fix** (C3) — written and verified; needs approval to write 1,160 seed rows. Then add a watch: `panini_sales_ingest` `offered − valid` > 0 for 3 runs → alert, so the next key shape is caught in hours, not weeks.
2. **Tier-coverage gate + "floor" label on the pool model.** For each Panini tier with ≥ 1 % of cards or ≥ 10 % of tier value, require catalogued coverage ≥ 50 % of its distinct cards, else publish the EV as "at least $X" (floor) instead of an estimate. Stickers today becomes "at least $6.75".
3. **Start the pull ledger** (C7). **Written and guard-tested, not applied** (blocked by the session's safety gate, same as P0.1): `claude/patches/2026-11-22-panini-pack-ev-pool/20261122174500_audit_20261122_panini_edition_supply_obs_pull_ledger.sql` in the project — one table, one hourly function, revert in its header. A daily snapshot table — `panini_edition_supply_daily(edition, day, still_in_packs, pulled_count)` and `panini_pack_supply_daily(pack, day, packs_remaining)` — one pg_cron job, a few MB/day. Day-over-day drops in `still_in_packs` are realized pulls; valued at the next week's sales they give **realized value per opened pack**. Two to four weeks of Stickers alone (~3,000 opens/day) is a statistically strong first backtest. Nothing else here creates ground truth.

### P1 — next 1–2 weeks (one engine)
4. **Tier-composition model** (C1/C2/C6). For every pack with a `rarity_distribution`: EV = cards/pack × Σ_tier share × E[value | tier]. E[value | tier] from a **player × parallel price model** — the WNBA sales model's `log(price) = player effect + parallel effect` (`refresh_panini_pack_ev_sales_model`), generalized to every product: the complete Common tiers pin each player, the sold parallels pin each tier, and an uncatalogued Epic is priced as *that player × that parallel* instead of as the average catalogued Epic (which is star-biased). Cap at live ask; typical pull by simulation over the tier mix.
   - **Validate before publishing:** on WC Prizm, WNBA and Stickers it must agree with today's models where their catalogue is complete (Common/Uncommon tiers within ±10 %), and with the pull ledger once 2 weeks exist (|EV − realized mean| ≤ 15 % over ≥ 500 opened packs).
   - Replaces `panini_pack_ev_model` (WC), the WNBA sales model and the pool model; the guaranteed-slot model stays for fixed single-card packs.
5. **Special single-parallel packs** (C5): the tier model with the pack's own one-tier `rarity_distribution` (1062, 1043, 1051 already carry it).
6. **FOTL slots** (C6): price the exclusive slot from its tier share and the player × parallel model instead of from indexed cards; lift the 90 %-indexed withhold only when the backtest supports it.

### P2 — catalogue reach and the long tail
7. **Link the unlinked products** (C4): runner maps Bad Eggs / Rolling Stones packs to their set ids and walks their cards (runner + `panini_products` rows).
8. **Older products** (2021–23 Select / Mosaic / Prizm / Hoops, 11–49 % catalogued): the tier model makes them modelable without a full catalogue *if* each tier has enough sold cards to fit its parallel effect; publish per pack only when it does.
9. **Pricing rule decision** (C8): cap edition FMV at the live ask on every tier, or keep it pack-EV-only.

### Success measures (re-read monthly)
- Share of **opened packs excluding Stickers** with a published EV: **17 % → 70 %**.
- Pull-ledger backtest: realized mean per opened pack within ±15 % of published EV on every product with ≥ 500 opens.
- Zero products where a published EV and the tier-weighted estimate differ by > 2× without a label.

## 5. Decisions for Trevor
1. Approve the Moonbirds sales fix (writes 1,160 seed rows; revert in its header).
2. Floor label vs withhold for packs whose rare tiers are under-catalogued (recommendation: floor label — the typical pull is robust; the mean is what is understated).
3. Pricing rule C8: cap edition FMV at the live ask everywhere? → **Decided 11-22 under Trevor's delegation: values yes, deals no** (§0).
4. Green-light P0.3 (pull ledger) and P1.4 (tier model) — the two items that change what we can claim.
