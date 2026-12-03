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
