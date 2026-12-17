# Cowork (Candy audit) — 2026-12-06 10:45 AM PT (18:45 UTC)

Read-only finding from the Candy audit (Trevor: "full audit and QA on everything related to Candy"). Nothing in the pricing engine was changed. Every number is a dated sample.

## 1. Candy: on a third of scored sales the published price sat more than 10 % below a plain median of the edition's own recent sales (MEDIUM, pricing — for the session that owns `fmv-recalc`)

- **Planned 12-07 re-read, taken a day early.** `fmv_sales_backtest('candy_mlb', 14)`: published ALL n 618, median abs err **44.4 %**, **35.0 %** within ±25 %, ratio 0.953 (11-27 read: 40.7 % / 39.1 % / 0.859). It did not improve.
- **Paired on the same 227 sales** (those with a prior sale inside 31 days; snapshot and sales both taken ≥ 1 day before the scored sale, serial > 25): published **39.2 %** within ±25 % against **49.3 %** for the median of the last 3 sales. MEDIUM alone (n 86): published ratio **0.609**, 34.9 % within; last-3 median ratio 1.000, 51.2 % within.
- **Where the miss is:** 75 of the 227 had a published price below 0.9 × the median of the edition's last 7 sales. Those 75 scored **26.7 %** within ±25 % at ratio **0.554**; the plain last-7 median scores **50.7 %** on the same 75. The other 152 score about the same either way (45 % published vs 46–49 %).
- **It is not the ask ceiling:** on those 75 the published price equalled that day's recorded floor ask (`candy_edition_market_daily`) on 4 of 71 with a floor, and the floor sat at 1.07 × the sale.
- **Worked example, `c:batman-the-legacy-cowl:batman:-the-legacy-cowl-1`:** published **$6.18** on every snapshot 11-27 → 12-01 (LOW, then MEDIUM on 11-30 and 12-01) while its only sales in 30 days were $15.87 (11-26), $15.02 (11-28), $9.12 (11-29), `sales_count_30d` went 1 → 3, and the confirmed floor ask was $13.10–$21.89. On 12-02 one buyer took 19 at $13.36–$19.51 (median $14.50); the 12-02 3:28 PM PT snapshot moved to $14.44. 21 of the 75 sales are this edition. Next: `kazuma-okamoto` (5 sales avg $1.39, published $0.72, last-7 median $1.42), `c:superman-unlimited-2025-1:superman-unl-1-rare` (4 at $4.76, published $1.37, median $5.27).
- **Not asserted:** which rule holds the price. The snapshots carry plain `1.8.3` (no rule suffix). On the three examples the published price is close to the geometric mean of the snapshot's `floor_price_usd` (the lowest recorded sale) and the sales median ($2.44 × $15.10 → $6.07 vs $6.18; $0.39 × $1.42 → $0.74 vs $0.72; $0.37 × $5.27 → $1.40 vs $1.37) — three points, a lead, not a finding.
- **Tested and rejected here:** collapsing one buyer + one seller + one day into a single observation (bulk fills) — 48.1 % within ±25 % both ways on 235 sales in 30 days; where the two differ (20 sales) both score 15 %.
- **Suggested action:** read how `fmv-recalc` prices a Candy edition with 1–3 sales in 30 days and re-run the paired query with that rule off. Falsifier for any fix: the 75-sale subset must beat 26.7 % within ±25 % without the other 152 falling below 45 %. The haircut exemption of 11-27 is a precedent for a Candy-only carve-out; 0 `_haircut` snapshots have been written for Candy since it.
- **Paired query (re-run as is):**

```sql
WITH s AS (SELECT s.edition_id, s.price_usd p, s.sold_at t FROM sales_market s
           WHERE s.collection='candy_mlb' AND s.sold_at>now()-interval '14 days' AND s.price_usd>0
             AND s.edition_id IS NOT NULL AND coalesce(s.serial_number,999999)>25),
j AS (SELECT s.p, f.fmv_usd pub, f.confidence::text conf, r.m raw7
      FROM s
      CROSS JOIN LATERAL (SELECT x.fmv_usd, x.confidence FROM fmv_snapshots x
                          WHERE x.edition_id=s.edition_id AND x.computed_at < s.t - interval '1 day'
                          ORDER BY x.computed_at DESC LIMIT 1) f
      CROSS JOIN LATERAL (SELECT percentile_cont(0.5) WITHIN GROUP (ORDER BY q.price_usd) m, count(*) n
                          FROM (SELECT y.price_usd FROM sales_market y
                                WHERE y.edition_id=s.edition_id AND y.sold_at < s.t - interval '1 day'
                                  AND y.sold_at > s.t - interval '31 days' AND y.price_usd>0
                                  AND coalesce(y.serial_number,999999)>25
                                ORDER BY y.sold_at DESC LIMIT 7) q) r
      WHERE f.fmv_usd>0 AND r.n>=1)
SELECT (pub < 0.9*raw7) AS published_below_median, count(*) n,
       round((percentile_cont(0.5) WITHIN GROUP (ORDER BY pub/p))::numeric,3) pub_ratio,
       round(100.0*avg((abs(pub/p-1)<=0.25)::int),1) pub_within25,
       round(100.0*avg((abs(raw7/p-1)<=0.25)::int),1) median7_within25
FROM j GROUP BY 1;
```

## 2. Measured, no action

- `get_candy_edition_top_owners` timed out once in 24 h (12-05 11:02 AM PT). Cold on an 11,544-card edition it reads 3,811 buffers in 1.05 s; the 8 s bound was an IO spell, not the function.
- Candy market, 7 days to 10:40 AM PT: 457 sales / $4,765 (OpenSea 240, Magic Eden 217; MLB 345 / $3,362, DC 112 / $1,403); 0 unresolved sales parked; `mv_candy_floor_movers` 1,213 rows.

## ↳ 12-06 ~12:05 PM PT — mechanism found, one rule changed (same session; Trevor: "do all you can, don't leave anything unresolved")

- **Mechanism (not the "geometric mean" lead above — that was coincidence):** two rules in `lib/fmv-recalc-math.ts`. (1) The premium-low band is the bottom 10 % of the print run, so on Batman: The Legacy Cowl #1 (run 11,544) every sale of a serial ≤ 1,155 was left out of the base — including #589 at $15.02 and #506 at $9.12. (2) With one typical sale left in 30 days, `FMV_RECENT_MIN_N = 3` reaches back for two more, here September's $3.56 and $6.18; median $6.18.
- **Shipped: Candy's band is serials 1..15 only** (`lowSerialThreshold(circ, absoluteBand)`; the 25 % cap for small runs still applies, so a run of ≤ 150 is unchanged). Simulated on Candy sales, each predicted from the edition's prior sales (serial > 25), 10 % band → abs-15: last 45 d, sales inside the band n 44 — MdAPE 57.4 % → 40.6 %, within ±25 % 11.4 % → 40.9 %; typical sales n 688 — 47.3 % → 46.3 %, 29.7 % → 30.5 %. 46–100 d back: typical n 5,646 — 45.0 % → 44.9 %; in-band n 177 — 47.5 % → 45.5 %. No cell worse. In-band sales 46–100 d back closed at 0.947 × the typical median: the band carries no premium on Candy.
- **Measured, NOT shipped — a lower minimum (rule 2).** Min 1 when the newest sale is under 30 days old: typical sales last 45 d 29.7 % → 31.7 % within ±25 %, MdAPE 47.3 % → 46.4 %; 46–100 d back no change (45.0 % / 31.8 % both). A two-point gain on 688 sales does not pay for letting one print set a price.
- **What no rule here fixes:** 484 of 732 scored sales had no sale in the prior 31 days; every variant scores them at ~57 % MdAPE / 25 % within ±25 %. That is the market, not a rule.
- **Falsifier for the shipped change:** `fmv_sales_backtest('candy_mlb', 14)` on or after 12-13 should not read worse than 44.4 % MdAPE / 35.0 % within ±25 %.

## ↳ 2026-12-09 ~7:00 AM PT — status for the nightly queue: ACTED ON, only the 12-13 falsifier read remains (Claude chat session, attended; Trevor "Keep going")

- The 12-09 overnight handoff still routed this as "[P3, fmv-recalc owner] … pricing route logic, not for an unattended pass" (3 nights). That is stale: the 12-06 ~12:05 PM PT section above found the mechanism and shipped the fix (Candy low-serial band = serials 1..15). Nothing here is waiting on an owner.
- Live check of the worked example, `c:batman-the-legacy-cowl:batman:-the-legacy-cowl-1`: published **$14.51** on every snapshot 12-06 3:08 PM → 12-09 2:08 AM PT, against its 12-02 sales (19 fills, median $14.50, serials 194–10,876 now all in the base). It read $6.18 before the fix.
- **Remaining, and the only thing to carry:** the falsifier above, on or after **Sun 12-13** — `fmv_sales_backtest('candy_mlb', 14)` must not read worse than 44.4 % MdAPE / 35.0 % within ±25 %.

## ✅ 2026-12-16 ~5:30 PM PT — the 12-13 falsifier, read (Claude Code cloud, attended)

`fmv_sales_backtest('candy_mlb', 14)`, published ALL: n 472, **36.7 %** MdAPE, **37.7 %** within ±25 %, ratio 1.022. That is better than 44.4 % / 35.0 % on both. Not falsified.
