import { describe, it, expect } from "vitest"
import {
  trimmedMedian,
  weightedAveragePrice,
  liquidityRating,
  wapWithoutOutliers,
  medianOf,
  medianOfMostRecent,
  FMV_RECENT_SALES_N,
  typicalSalesPrice,
  FMV_ALGO_VERSION,
  lowSerialThreshold,
  isPremiumSerial,
  dampenGrailSpike,
  burstIndices,
  oneVotePerBuyerInBursts,
  type BuyerSale,
  GRAIL_SERIAL_MAX,
  LOW_SERIAL_FLOOR_ABS,
  type SerialSale,
} from "@/lib/fmv-recalc-math"
import { MIN_SALES_30D_HIGH } from "@/lib/fmv-confidence"

// Pins the FMV price-math primitives extracted from app/api/fmv-recalc/route.ts.
// These decide the displayed fair-market value of every edition, so every branch
// (empty sets, medians, decay tiers, serial-premium thresholds, grail dampening)
// is asserted. A fixed `now` keeps the recency-weighted functions deterministic.

const NOW = new Date("2026-01-15T00:00:00Z")
const daysAgo = (d: number): Date => new Date(NOW.getTime() - d * 24 * 60 * 60 * 1000)
const sale = (price: number, d = 1): { price: number; soldAt: Date } => ({ price, soldAt: daysAgo(d) })
const ssale = (price: number, serial: number | null, d = 1): SerialSale => ({ price, soldAt: daysAgo(d), serial })

describe("trimmedMedian", () => {
  it("returns 0 for an empty array", () => expect(trimmedMedian([])).toBe(0))
  it("returns the single element for length 1", () => expect(trimmedMedian([42])).toBe(42))
  it("averages the two for length 2 (even, no trim)", () => expect(trimmedMedian([10, 20])).toBe(15))
  it("sorts before computing", () => expect(trimmedMedian([20, 10])).toBe(15))
  it("trims 10% each end for length >= 3 (odd result)", () => {
    // trimCount=1 → drops min+max → [middle]
    expect(trimmedMedian([1, 50, 1000])).toBe(50)
  })
  it("trims and averages the middle two (even after trim)", () => {
    // len 4, trimCount=1 → slice(1,3) = [10,20] → 15
    expect(trimmedMedian([1, 10, 20, 1000])).toBe(15)
  })
})

describe("weightedAveragePrice", () => {
  it("returns 0 for no sales", () => expect(weightedAveragePrice([], NOW)).toBe(0))
  it("weights recent sales 3x, mid 2x, old 1x", () => {
    // 100@3d (w3), 100@10d (w2), 100@20d (w1) → all same price → 100
    expect(weightedAveragePrice([sale(100, 3), sale(100, 10), sale(100, 20)], NOW)).toBe(100)
  })
  it("skews toward the recent price", () => {
    // 300@1d (w3) + 100@20d (w1) → (900+100)/4 = 250
    expect(weightedAveragePrice([sale(300, 1), sale(100, 20)], NOW)).toBe(250)
  })
  it("applies the 7- and 14-day tier boundaries inclusively", () => {
    // 10@7d → w3, 10@14d → w2 → weighted mean still 10 (equal prices)
    expect(weightedAveragePrice([sale(10, 7), sale(10, 14)], NOW)).toBe(10)
  })
})

describe("liquidityRating", () => {
  it("maps sale counts to the 0–5 scale at every boundary", () => {
    expect(liquidityRating(0)).toBe(0)
    expect(liquidityRating(5)).toBe(1)
    expect(liquidityRating(6)).toBe(2)
    expect(liquidityRating(20)).toBe(2)
    expect(liquidityRating(21)).toBe(3)
    expect(liquidityRating(50)).toBe(3)
    expect(liquidityRating(51)).toBe(4)
    expect(liquidityRating(100)).toBe(4)
    expect(liquidityRating(101)).toBe(5)
  })
})

describe("wapWithoutOutliers", () => {
  it("returns 0 for no sales", () => expect(wapWithoutOutliers([], NOW)).toBe(0))
  it("drops >5x and <0.2x-median wash/fat-finger sales", () => {
    // median of [9,10,11,9000] is 10.5; 9000 (>5x) dropped → wap of the three ~9.67
    const r = wapWithoutOutliers([sale(9), sale(10), sale(11), sale(9000)], NOW)
    expect(r).toBeGreaterThan(9)
    expect(r).toBeLessThan(12)
  })
  // The 0.2x-median band below is, since the 2026-08-02 removal of the absolute $0.50
  // dust floor, the ONLY low-side protection in the FMV path. The test above named the
  // low side but only exercised the >5x arm, so pin it directly: a lone near-zero sale
  // must not be able to drag an edition's published price down.
  it("drops a sale below 0.2x the median without dragging the price down", () => {
    // median of [0.01, 2, 2, 2] is 2; 0.01 (<0.2x) dropped => wap of the three ~2
    const r = wapWithoutOutliers([sale(0.01), sale(2), sale(2), sale(2)], NOW)
    expect(r).toBeCloseTo(2, 10)
  })
  it("falls back to plain weighted average when the median is non-positive", () => {
    // all-zero prices → median 0 → fallback path (returns 0)
    expect(wapWithoutOutliers([sale(0), sale(0)], NOW)).toBe(0)
  })
})

describe("medianOf", () => {
  it("returns 0 for empty", () => expect(medianOf([])).toBe(0))
  it("returns the middle for odd length (sorted)", () => expect(medianOf([30, 10, 20])).toBe(20))
  it("averages the middle two for even length", () => expect(medianOf([10, 20, 30, 40])).toBe(25))
})

// ── 1.8.0 (2026-10-03, register R125): the FMV is the median of the N most
// recent typical sales. The out-of-sample backtest (`fmv_sales_backtest()`)
// showed the recency-weighted average trailing this median every week and
// running 4–20 % high in a falling market. These pin the PROPERTIES that made
// the median win: it follows the market by RECENCY (not by price order), it
// ignores a single bad print the grail guard let through, and with fewer than
// N sales it still prices from what there is rather than returning 0.
describe("typicalSalesPrice (1.9.1, All Day under $0.25)", () => {
  // Newest first. A real shape from 12-28: the market moved from $0.08 to $0.11.
  const at = (prices: number[]) => prices.map((price, i) => sale(price, i + 1))
  const rising = at([0.11, 0.11, 0.1, 0.08, 0.08, 0.08, 0.07])

  it("reads the last 3 for All Day cents and the last 7 for everyone else", () => {
    expect(typicalSalesPrice(rising, true)).toBe(0.11)
    expect(typicalSalesPrice(rising, false)).toBe(0.08)
  })
  it("still shrugs off one odd print", () => {
    expect(typicalSalesPrice(at([0.99, 0.11, 0.1, 0.08, 0.08, 0.08, 0.07]), true)).toBe(0.11)
  })
  it("keeps 7 from $0.25 up, and with fewer than 7 sales", () => {
    expect(typicalSalesPrice(at([0.4, 0.4, 0.4, 0.25, 0.25, 0.25, 0.2]), true)).toBe(0.25)
    expect(typicalSalesPrice(at([0.11, 0.11, 0.1, 0.08, 0.08, 0.08]), true)).toBeCloseTo(0.09, 5)
    expect(typicalSalesPrice([], true)).toBe(0)
  })
})

describe("medianOfMostRecent", () => {
  it("returns 0 for no sales or a non-positive N", () => {
    expect(medianOfMostRecent([], 7)).toBe(0)
    expect(medianOfMostRecent([sale(10)], 0)).toBe(0)
  })
  it("takes the N most RECENT sales by soldAt, not the first N in array order", () => {
    // oldest-first array; the three most recent are 5, 6, 7 (days 1-3) → median 6
    const sales = [sale(100, 30), sale(90, 20), sale(80, 10), sale(7, 3), sale(6, 2), sale(5, 1)]
    expect(medianOfMostRecent(sales, 3)).toBe(6)
    // same sales shuffled → same answer (order-independent)
    expect(medianOfMostRecent([...sales].reverse(), 3)).toBe(6)
  })
  it("follows a falling market where the weighted average lags it", () => {
    // 20 sales at $20 over days 8-27, then 7 sales at $10 over days 1-7
    const sales = [
      ...Array.from({ length: 20 }, (_, i) => sale(20, 8 + i)),
      ...Array.from({ length: 7 }, (_, i) => sale(10, 1 + i)),
    ]
    expect(medianOfMostRecent(sales, FMV_RECENT_SALES_N)).toBe(10)
    const wap = wapWithoutOutliers(sales, NOW)
    expect(wap).toBeGreaterThan(13) // the average is still being pulled up by the old prints
  })
  it("is not moved by one bad print among the last N", () => {
    const sales = [sale(10, 1), sale(10, 2), sale(400, 3), sale(10, 4), sale(10, 5), sale(10, 6), sale(10, 7)]
    expect(medianOfMostRecent(sales, 7)).toBe(10)
  })
  // 1.8.1 (2026-10-10): the last N, but only within 30 days of the newest, never
  // fewer than 3. The Murakami Green /15 shape: one sale in a month, older prints
  // weeks apart, so the last seven spanned ten weeks and lagged the crash.
  it("on a THIN edition ignores prints more than 30 days older than the newest (keeping at least 3)", () => {
    const sales = [sale(36, 1), sale(194, 20), sale(203, 40), sale(296, 50), sale(724, 60), sale(732, 70)]
    // 1.8.0 took all six (median 249.5); 1.8.1 keeps 36/194 (within 30 d) + the 3-sale floor → 36, 194, 203
    expect(medianOfMostRecent(sales, FMV_RECENT_SALES_N)).toBe(194)
  })
  it("on a LIQUID edition is unchanged: seven sales inside a few days are all kept", () => {
    const sales = [sale(10, 1), sale(11, 1), sale(12, 2), sale(9, 2), sale(10, 3), sale(13, 3), sale(8, 4), sale(50, 40)]
    expect(medianOfMostRecent(sales, 7)).toBe(10)
  })
  it("never drops below the 3 most recent sales, however old", () => {
    expect(medianOfMostRecent([sale(5, 1), sale(50, 200), sale(60, 300), sale(70, 400)], 7)).toBe(50)
  })
  it("with fewer than N sales prices from what there is", () => {
    expect(medianOfMostRecent([sale(4, 1), sale(8, 2)], 7)).toBe(6)
    expect(medianOfMostRecent([sale(3, 1)], 7)).toBe(3)
  })
  it("N is the HIGH-confidence sales floor and the version was bumped with the model", () => {
    expect(FMV_RECENT_SALES_N).toBe(MIN_SALES_30D_HIGH)
    expect(FMV_ALGO_VERSION).toBe("1.9.1")
  })
})

describe("lowSerialThreshold", () => {
  it("uses the absolute floor for null / non-positive circulation", () => {
    expect(lowSerialThreshold(null)).toBe(LOW_SERIAL_FLOOR_ABS)
    expect(lowSerialThreshold(0)).toBe(LOW_SERIAL_FLOOR_ABS)
    expect(lowSerialThreshold(-5)).toBe(LOW_SERIAL_FLOOR_ABS)
  })
  it("floors at 15 when 10% of circ is smaller", () => {
    // circ 100: band=max(15,10)=15, cap=max(1,25)=25 → min 15
    expect(lowSerialThreshold(100)).toBe(15)
  })
  it("scales the band up with circulation", () => {
    // circ 200: band=max(15,20)=20, cap=50 → 20
    expect(lowSerialThreshold(200)).toBe(20)
  })
  it("lets the 25% cap bind on small print runs", () => {
    // circ 40: band=max(15,4)=15, cap=max(1,10)=10 → min 10
    expect(lowSerialThreshold(40)).toBe(10)
    // circ 1: band=15, cap=max(1,0)=1 → 1
    expect(lowSerialThreshold(1)).toBe(1)
  })
})

// Candy (2026-12-06): the band is serials 1..15 alone; the bottom 10 % of a large run is typical there.
describe("lowSerialThreshold / isPremiumSerial with the absolute band", () => {
  it("does not scale with the print run", () => {
    expect(lowSerialThreshold(11000)).toBe(1100)
    expect(lowSerialThreshold(11000, true)).toBe(15)
    expect(lowSerialThreshold(200, true)).toBe(15)
  })
  it("keeps the 25% cap on small runs, so a run of 150 or fewer is unchanged", () => {
    for (const c of [1, 15, 40, 100, 150]) expect(lowSerialThreshold(c, true)).toBe(lowSerialThreshold(c))
    expect(lowSerialThreshold(null, true)).toBe(LOW_SERIAL_FLOOR_ABS)
  })
  it("a serial inside the 10% band but above 15 is typical; #1, the last serial, the jersey and 2..15 stay premium", () => {
    expect(isPremiumSerial(589, 11000, null)).toBe(true)
    expect(isPremiumSerial(589, 11000, null, true)).toBe(false)
    expect(isPremiumSerial(16, 11000, null, true)).toBe(false)
    expect(isPremiumSerial(15, 11000, null, true)).toBe(true)
    expect(isPremiumSerial(1, 11000, null, true)).toBe(true)
    expect(isPremiumSerial(11000, 11000, null, true)).toBe(true)
    expect(isPremiumSerial(44, 11000, 44, true)).toBe(true)
  })
})

describe("isPremiumSerial", () => {
  it("treats a null serial as typical (not premium)", () => {
    expect(isPremiumSerial(null, 100, 23)).toBe(false)
  })
  it("flags serial #1", () => expect(isPremiumSerial(1, 500, null)).toBe(true))
  it("flags the last-mint / perfect serial (serial === circ)", () => {
    expect(isPremiumSerial(500, 500, null)).toBe(true)
  })
  it("flags the jersey-match serial", () => {
    expect(isPremiumSerial(23, 500, 23)).toBe(true)
  })
  it("flags a low serial below the circulation-scaled threshold", () => {
    // circ 200 → threshold 20; serial 12 <= 20 → premium
    expect(isPremiumSerial(12, 200, null)).toBe(true)
  })
  it("treats a typical mid-run serial as non-premium", () => {
    expect(isPremiumSerial(120, 200, 7)).toBe(false)
  })
})

describe("dampenGrailSpike", () => {
  // INVERTED 2026-08-02 (docs/fmv-dust-filter-decision-2026-08-02.md): this used to
  // assert that sales under $0.50 were dropped. That absolute floor discarded 46% of
  // Top Shot and 76% of All Day real 30d volume and inflated FMV to 1.55-2.28x the
  // edition's own realized median, so it was removed. Cheap sales must now SURVIVE:
  // a $0.25 Top Shot sale is the marketplace minimum and its modal trade, not noise.
  it("retains sub-$0.50 sales — there is no absolute dust floor", () => {
    const sales = [ssale(0.25, 400), ssale(0.3, 401), ssale(0.28, 402), ssale(0.35, 403)]
    const { cleaned } = dampenGrailSpike(sales, { isCommonish: false })
    expect(cleaned).toHaveLength(4)
    expect(cleaned.every(s => s.price < 0.5)).toBe(true)
    expect(cleaned.map(s => s.price)).toEqual([0.25, 0.3, 0.28, 0.35])
  })
  it("prices a wholly-cheap commonish edition instead of emptying it", () => {
    // The worst pre-fix failure mode: every sale under $0.50 => cleaned was [] and the
    // edition fell out of fmv-recalc entirely (published 2.28x its own median off a
    // stale 90d-widened trade). It must now survive with an honest cap.
    const sales = [ssale(0.2, 500), ssale(0.22, 501), ssale(0.24, 502)]
    const { cleaned, capValue } = dampenGrailSpike(sales, { isCommonish: true })
    expect(cleaned).toHaveLength(3)
    expect(capValue).toBeCloseTo(0.66, 10) // median(0.22)*3
  })
  it("returns a thin-set cap when <=1 survivor", () => {
    const { cleaned, capValue } = dampenGrailSpike([ssale(10, 6)], { isCommonish: false })
    expect(cleaned.map(s => s.price)).toEqual([10])
    expect(capValue).toBe(30) // median(10)*3
  })
  it("removes a low-serial grail that dwarfs the rest (>3x rest median, serial<=10)", () => {
    const sales = [ssale(20, 50), ssale(22, 51), ssale(21, 52), ssale(9000, 1)]
    const { cleaned } = dampenGrailSpike(sales, { isCommonish: false })
    expect(cleaned.some(s => s.price === 9000)).toBe(false)
    expect(cleaned).toHaveLength(3)
  })
  it("keeps a high top sale when its serial is not a grail serial", () => {
    // serial 500 > GRAIL_SERIAL_MAX → low-serial removal does not apply
    const sales = [ssale(20, 50), ssale(22, 51), ssale(60, 500)]
    const { cleaned } = dampenGrailSpike(sales, { isCommonish: false })
    expect(cleaned.some(s => s.price === 60)).toBe(true)
  })
  it("applies the commonish thin-window safeguard (drop lone >5x spike)", () => {
    // 2-4 sales, hi (60) > 5x lo (6), serial not a grail → generic/step-4 drops the top
    const sales = [ssale(6, 400), ssale(60, 401)]
    const { cleaned } = dampenGrailSpike(sales, { isCommonish: true })
    expect(cleaned.map(s => s.price)).toEqual([6])
  })
  it("leaves a modest high-tier spread intact", () => {
    const sales = [ssale(50, 100), ssale(60, 101), ssale(70, 102)]
    const { cleaned } = dampenGrailSpike(sales, { isCommonish: false })
    expect(cleaned).toHaveLength(3)
  })
})

describe("exported constants", () => {
  it("carry the tuning values the route relied on", () => {
    expect(GRAIL_SERIAL_MAX).toBe(10)
    expect(LOW_SERIAL_FLOOR_ABS).toBe(15)
  })
})

// 2026-12-28: a burst (3+ sales of one edition in 10 minutes) used to be dropped whole.
describe("oneVotePerBuyerInBursts", () => {
  const T0 = new Date("2026-12-29T01:00:00Z").getTime()
  const at = (min: number, price: number, buyer: string | null, serial = 5000): BuyerSale => ({
    price, soldAt: new Date(T0 + min * 60_000), serial, buyer,
  })
  const prices = (s: BuyerSale[]) => s.map((x) => x.price)

  it("keeps every sale when nothing is in a burst", () => {
    const s = [at(0, 1, "a"), at(1, 2, "a"), at(30, 3, "a"), at(60, 4, "a")]
    expect(burstIndices(s).size).toBe(0)
    expect(prices(oneVotePerBuyerInBursts(s))).toEqual([1, 2, 3, 4])
  })
  it("three different buyers in a burst are three sales, not zero", () => {
    expect(prices(oneVotePerBuyerInBursts([at(0, 1, "a"), at(1, 2, "b"), at(2, 3, "c")]))).toEqual([1, 2, 3])
  })
  it("one buyer sweeping counts once, at a real sale in the middle of what they paid", () => {
    const sweep = [at(0, 0.28, "a", 7913), at(0, 0.35, "a", 2609), at(0, 0.46, "a", 11425), at(1, 0.59, "a", 11494)]
    const out = oneVotePerBuyerInBursts(sweep)
    expect(out).toEqual([sweep[1]]) // the lower middle one, serial and time untouched
  })
  it("a sale with no known buyer counts on its own", () => {
    expect(prices(oneVotePerBuyerInBursts([at(0, 1, null), at(1, 2, null), at(2, 3, null)]))).toEqual([1, 2, 3])
  })
  it("the same buyer in two separate bursts counts once in each", () => {
    const s = [at(0, 1, "a"), at(1, 1, "a"), at(2, 1, "a"), at(40, 5, "a"), at(41, 5, "a"), at(42, 5, "a")]
    expect(prices(oneVotePerBuyerInBursts(s))).toEqual([1, 5])
  })
  it("the 10-minute edge is inside the window and one millisecond past it is not", () => {
    expect(burstIndices([at(0, 1, "a"), at(5, 1, "a"), at(10, 1, "a")]).size).toBe(3)
    const late = { ...at(10, 1, "a"), soldAt: new Date(T0 + 600_001) }
    expect(burstIndices([at(0, 1, "a"), at(5, 1, "a"), late]).size).toBe(0)
  })
  it("does not reorder or change the array it was given", () => {
    const s = [at(2, 3, "a"), at(0, 1, "a"), at(1, 2, "a")]
    const copy = [...s]
    oneVotePerBuyerInBursts(s)
    expect(s).toEqual(copy)
  })

  // The report itself: Herbert Jones S3 Base (51:2006, /12,000), production sales of 12-28 PT.
  it("Herbert Jones S3 Base prices near its market, not at the median of five leftovers", () => {
    const t = (iso: string, price: number, serial: number, buyer: string | null): BuyerSale => ({ price, soldAt: new Date(iso), serial, buyer })
    const s = [
      t("2026-12-04T08:04:45Z", 0.15, 3307, "dd12"), t("2026-12-10T06:07:09Z", 0.3, 1930, "8ee1"),
      t("2026-12-10T19:48:30Z", 0.1, 8941, "fe50"), t("2026-12-19T04:48:27Z", 0.56, 9288, "01d7"),
      t("2026-12-29T01:02:36Z", 0.48, 6410, "ad5d"), t("2026-12-29T01:07:16Z", 0.72, 5279, "5d6f"),
      t("2026-12-29T01:07:16Z", 0.55, 5553, "5d6f"), t("2026-12-29T01:07:16Z", 0.69, 7236, "5d6f"),
      t("2026-12-29T01:07:16Z", 0.64, 5726, "5d6f"), t("2026-12-29T01:20:25Z", 0.85, 10109, "93dc"),
      t("2026-12-29T01:44:16Z", 0.86, 7201, null), t("2026-12-29T01:45:06Z", 0.97, 667, "dd33"),
      t("2026-12-29T01:45:50Z", 0.85, 9146, "dee3"), t("2026-12-29T01:46:10Z", 0.88, 9214, "dee3"),
      t("2026-12-29T01:46:43Z", 0.92, 11425, "828b"), t("2026-12-29T01:46:56Z", 1, 1488, null),
      t("2026-12-29T01:49:07Z", 1, 3422, "dee3"),
    ]
    const typical = (x: BuyerSale[]) => x.filter((r) => !isPremiumSerial(r.serial, 12000, 5))
    const inBurst = burstIndices(s)
    expect(medianOfMostRecent(typical(s.filter((_, i) => !inBurst.has(i))), FMV_RECENT_SALES_N)).toBe(0.3) // the bug
    expect(medianOfMostRecent(typical(oneVotePerBuyerInBursts(s)), FMV_RECENT_SALES_N)).toBeCloseTo(0.86, 2)
  })
})
