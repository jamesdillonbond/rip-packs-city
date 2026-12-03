# FMV accuracy spot-check vs LiveToken — 2026-12-03

**Pass:** Cowork cloud, laptop-linked, ~12:00–12:50 PM PT (Trevor live, "run the FMV audit"). Read-only on RPC — **no FMV values written** (do-not-clobber rule honored). Method: `rpc-fmv-audit` skill.

## TL;DR — no RPC mispricing defect validated; LiveToken is the one running high

The apparent signal (RPC "under-prices" 51 of ~69 top holdings by −31% to −97%, uniformly downward) is **a LiveToken artifact, not an RPC defect.** Where realized sales exist to adjudicate, RPC is accurate and LiveToken is grossly inflated. The classic positive-control (RPC's own `sales` table) caught what would otherwise have read as a systematic under-pricing finding — the exact false-alarm class the skill and the honesty canon warn about.

## What was audited

Wallet **wjf** (`0xf6a7c01b3ab1e048`, 2,160 TS moments, pending on the seeded roster). Captured its top ~87 holdings by LiveToken `valueFMV` (FMV_DESC, page 1 of 23), joined `setID:playID` → RPC `editions` + latest `fmv_snapshots`. 69 unique editions compared; 51 diverged >30% (all RPC-below-LT).

(arielremer `0x623412c649a42fdf` was the first target but LiveToken's portfolio rebuild for it never completed in the capture window — see "LiveToken operational notes".)

## The disambiguation (RPC `sales`, last 30/90 d)

| edition | player | RPC FMV (conf) | LT valueFMV | RPC realized median 30d | verdict |
|---|---|---|---|---|---|
| 32:516 | Luka Dončić | $12.99 (**HIGH**) | $113.88 | **$14.45** (16 sales, last today) | **RPC correct; LT ~8× high** |
| 103:3769 | Jaylen Brown | $28.17 (LOW) | $873.64 | ~$40 (1–2 sales) | RPC close; **LT ~22× high** |
| 4:97 | Joel Embiid | $605.65 (ASK_ONLY) | $1,064 | — (0 in 90d; last 05-14) | illiquid — unadjudicable |
| 169:6212 | Victor Wembanyama | $389.25 (ASK_ONLY) | $942.37 | — (1 in 90d) | thin — unadjudicable |

Liquidity of the 51 flagged editions: **16 have 0 sales in 90 d, 28 have only 1–2, exactly 1 has ≥3 in 30 d.** So 44 of 51 (86%) have no usable realized anchor. Averages where a 30-d median exists: realized median is **~46% below** LT (LT inflated), and RPC is **~23% below** realized median (mild ASK_ONLY/thin-liquidity softness, within the skill's expected band).

## Conclusions

1. **No RPC FMV defect confirmed.** The one HIGH-confidence edition in the divergent set (Luka 32:516) is RPC-accurate against 16 realized sales. RPC's ASK_ONLY/LOW labels on the illiquid editions are honest about uncertainty.
2. **LiveToken `valueFMV` is unreliable as a benchmark this pass** — on every edition with realized sales, it sits far above actual market (8×–22× on the two clearest). Its portfolio value is not tracking current realized market for thin-liquidity moments. This tempers the 2026-06-02 audit's "RPC under-prices" framing, which took LT as sales-based ground truth.
3. **Mild, known residual:** on the handful of editions that actually trade, RPC runs ~10–30% below the realized median (ASK_ONLY ask×0.90 on thin liquidity). Not a gross error; consistent with the recalc pipeline's documented thin-liquidity behaviour. No handoff warranted beyond what the accuracy-gate thread already tracks.

## LiveToken operational notes (for the next pass / the skill)

- The `?address=` portfolio view now **requires a signed-in LiveToken account** (the "public by address" assumption in the skill is stale; the page shows a register wall when signed out).
- An **FMV_DESC sort triggers a server-side portfolio rebuild** ("Portfolio is being updated. Please try again in a minute."). The capture pattern that works: trigger once → wait a **full ~60 s without re-triggering** → then toggle sort (ACQUIRED_DESC → FMV_DESC) to force a fresh fetch. Re-triggering early re-queues the rebuild and never lands. Large wallets (18k+) and some mid wallets can exceed the capture window entirely.
- `javascript_tool` blocks returned strings containing `=` (query-string filter) — emit rows with non-`=` delimiters.

**Revert:** n/a — read-only, docs-only. No DB/FMV/deploy change.

---

## Addendum — estate-wide accuracy audit vs RPC's own realized sales (same day, DB-only)

After the LiveToken cross-check flagged (then exonerated) RPC, I ran the rigorous version of the accuracy question with no external dependency: latest FMV snapshot per edition vs RPC's own `sales` median over 30 d, for editions liquid enough to adjudicate (≥3 sales/30 d).

### FMV calibration by confidence band (Top Shot)

| conf | liquid editions | median FMV/realized | within ±25% | >30% under | >30% over |
|---|---|---|---|---|---|
| HIGH | 2,039 | 1.000 | 98% | 1% | 0% |
| MEDIUM | 3,766 | 1.000 | 90% | 5% | 2% |
| LOW | 586 | 0.805 | 52% | 38% | 4% |
| ASK_ONLY | 8 | 0.434 | 25% | 75% | 0% |

- **HIGH/MEDIUM (the trusted labels, 5,805 editions) are essentially perfectly calibrated** — median ratio exactly 1.00, 98%/90% within ±25%. The accuracy gate (#66) is well-supported on Top Shot.
- **LOW** runs ~20% low (conservative, by design for the low-confidence bucket). **ASK_ONLY** that have gained liquidity run low (n=8; they flip to a sales-based confidence on the next recalc — a freshness artifact, not a multiplier error).
- **Catastrophic-behind-a-trusted-label hunt:** the HIGH/MEDIUM editions off >50% vs realized are **all sub-$1–$10 penny editions** where a 3-sale median is unstable; the only liquid higher-$ outlier (Brayden Burries 281:9391, $28 FMV vs $17 30-d median, 153 sales) is **FMV-correct** — med_7d $29 / med_2d $30, i.e. the price rose and the 30-d median lagged; FMV tracks current market. No real catastrophic error found.
- **Valuable misses (NO_DATA/STALE with real sales):** zero — no TS edition trading ≥3×/30 d carries a NO_DATA/STALE label. Recalc prices everything liquid.

### Full-estate FMV (all collections, liquid editions)

Every collection with liquid editions is **unbiased at median ratio 1.000**: Top Shot 93% within ±25% (HIGH/MEDIUM), NFL All Day 83%, Candy 88%, Golazos 1.000. (Pinnacle is per-render via `pinnacle_fmv_history`, audited separately; UFC has no liquid editions.) All Day's wider spread (83% vs 93%) is thin-market noise, not bias.

## Pack-EV calibration audit (Top Shot, predicted vs realized opens)

RPC's `v_topshot_pack_realized_ev` compares the modeled pack EV to realized open outcomes and computes a `calibrated_ev` (a blend of the model and winsorized realized value, weighted `n_opens/(n_opens+40)`, migration `20261107000456`).

- The raw model over-predicts the robust (winsorized) realized value by ~13.5% at median and misses badly on the tails (31% of packs off >50% vs realized mean). **`calibrated_ev` fixes this** — calibrated/realized-winsorized median **1.027** vs raw **1.135**; and the 12-02 walk-forward (folds 80/60/40/20 d) scored calibrated_ev **53.1% within ±25%** vs raw model 34.7% and recent-rip-mean 50.0%. Calibration is the validated best estimator.
- **It is correctly wired into the price-showing surfaces:** the packs API (`app/api/packs/route.ts`), the pack detail page, and the pack-reality board all read `calibrated_ev`. (`pack_ev_latest.gross_ev` being the raw model is by design — it is one column; the published value is `calibrated_ev`.)
- **The Pack Sniper ranks on raw `pack_table_rows.gross_ev`** (lib/packs/pack-deals.ts, documented "RANK, DON'T PRICE"), with a `corrected_gross_ev` override already applied for NFL All Day but not TS. Impact check (218 packs, ≥20 opens): raw vs calibrated **agree on the +EV verdict in 216/218** (2 raw-over-optimistic flips, 0 the other way), and calibrated is closer to realized in **217/218**, median gap just 5.1% of price. So the ranking is near-identical — **not a defect.** Optional, low-priority: extend the AllDay `corrected_gross_ev` pattern to TS so the 2 edge packs don't surface as false deals; tracked here, no handoff raised (deliberate design + 2/218 impact).

## Net

Both core accuracy metrics — Moment FMV and Pack EV — are **well-calibrated against RPC's own realized market across the estate**, with no actionable mispricing defect. The only "signal" (LiveToken showing RPC 50–97% low) was a LiveToken-side inflation artifact on thin-liquidity editions, not an RPC problem.

## Addendum 2 — Pinnacle render-FMV + serial-FMV layers (completes the pricing estate)

- **Pinnacle render-FMV** (`pinnacle_fmv_history` vs `pinnacle_sales`, renders with ≥3 sales/30 d): HIGH (193) 93% within ±25%, MEDIUM (223) 90%, LOW (36) 97% — **all at median ratio 1.000.** Per-render pricing is accurate; this was the one collection excluded from the edition-level pass above.
- **Serial-FMV calibration** (`serial_fmv_calibration`, computed 2026-11-29, 90-day window) is fresh and correcting the documented premium bias: the uncalibrated model overstates premium serials (`raw_median_bias` TS #1 1.347, jersey 1.794, perfect 1.418) and the live `factor` (1.319 / 1.717 / 1.389) divides it back out, so calibrated est/sale ≈ 1.0 (11-25 walk-forward: within ±25% #1 27%, jersey 27.5%, perfect 30% — serial-level variance is inherently high, but median est/sale moved 1.41–1.72 → 1.07–1.12, i.e. **unbiased**). Fresh, validated, in force; no drift intervention needed.

**Pricing estate fully covered:** Moment FMV (NBA Top Shot, NFL All Day, Candy, Golazos edition-level + Pinnacle per-render), Pack EV (modeled → calibrated), and serial FMV — every layer calibrated and unbiased against RPC's own realized market. No actionable mispricing defect anywhere in the estate.

## Addendum 3 — Panini FMV (own pricing path, newest expansion)

Panini prices through its own `panini_fmv_snapshots` (not `fmv_snapshots`), so it was outside the edition-level pass. Calibrated vs `panini_sales` (editions ≥3 sales/30 d):

| conf | liquid editions | median ratio | within ±25% | >30% under | >30% over |
|---|---|---|---|---|---|
| HIGH | 1,914 | 1.000 | 93% | 3% | 4% |
| MEDIUM | 1,256 | 1.000 | 76% | 12% | 12% |
| LOW | 265 | 1.000 | 63% | 17% | 17% |

Unbiased (median ratio 1.000) with **symmetric** errors in every band — HIGH as tight as Top Shot (93%). A strong result for the newest, largest recent collection. **Every collection and every pricing layer in the estate is now audited and clean.**
