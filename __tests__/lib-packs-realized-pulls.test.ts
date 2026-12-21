import { describe, it, expect } from "vitest"
import { shapeRealizedPulls, fetchRealizedPulls, REALIZED_PULLS_MIN_OPENS } from "@/lib/packs/realized-pulls"

// Pack-page realized pull rates (2026-12-20). Pinned:
//   · fewer than 20 valued openings → "thin", never a distribution;
//   · every opening at one value → "flat" (one sentence), never bands;
//   · a band no percentile point reaches is null ("under 1%"), NEVER 0;
//   · drop retail is the price basis before market; no price → no bands;
//   · a failed quantile read is ok:false, a failed PRICE read keeps the distribution.

// 99 points: 1..99 dollars (p1 = $1 ... p99 = $99)
const ramp = Array.from({ length: 99 }, (_, i) => i + 1)

describe("shapeRealizedPulls", () => {
  it("returns null when there is no row", () => {
    expect(shapeRealizedPulls(null, null)).toBeNull()
  })
  it("is thin under the floor", () => {
    expect(shapeRealizedPulls({ n: REALIZED_PULLS_MIN_OPENS - 1, q: ramp }, null)).toEqual({ kind: "thin", n: 19 })
  })
  it("is flat when every point is equal", () => {
    const d = shapeRealizedPulls({ n: 3041, q: Array(99).fill("0.15") }, { retail_price_usd: 5, ev_pack_price: null })
    expect(d).toMatchObject({ kind: "flat", n: 3041, value: 0.15 })
  })
  it("reads median, 1-in-10 and 1-in-100 from the points", () => {
    const d = shapeRealizedPulls({ n: 500, q: ramp }, null)
    expect(d).toMatchObject({ kind: "spread", median: 50, p90: 90, p99: 99, price: null, bands: null, atLeastPricePct: null })
  })
  it("withholds the 1-in-100 claim under 100 openings", () => {
    const d = shapeRealizedPulls({ n: 60, q: ramp }, null)
    expect(d && d.kind === "spread" && d.p99).toBeNull()
  })
  it("prefers the drop price over the market price and bands against it", () => {
    const d = shapeRealizedPulls({ n: 500, q: ramp }, { retail_price_usd: "40", ev_pack_price: "10" })
    if (!d || d.kind !== "spread") throw new Error("expected spread")
    expect(d.price).toBe(40)
    expect(d.priceKind).toBe("drop")
    expect(d.atLeastPricePct).toBe(61) // 60 of 99 points are >= $40
    const pcts = d.bands!.map((b) => b.pct)
    expect(pcts).toEqual([19, 20, 40, 20, null]) // <$20, $20–40, $40–80, $80–200, $200+
    expect(d.bands![4].range).toBe("$200+")
    expect(d.bands![0].range).toBe("under $20")
  })
  it("never reports a zero share — an unreached band is null", () => {
    const d = shapeRealizedPulls({ n: 500, q: ramp }, { retail_price_usd: null, ev_pack_price: 1000 })
    if (!d || d.kind !== "spread") throw new Error("expected spread")
    expect(d.priceKind).toBe("market")
    expect(d.atLeastPricePct).toBeNull()
    expect(d.atLeastPriceUnder1).toBe(true)
    expect(d.bands!.slice(2).every((b) => b.pct === null)).toBe(true)
    expect(d.bands!.some((b) => b.pct === 0)).toBe(false)
  })
  it("rejects a malformed point list", () => {
    expect(shapeRealizedPulls({ n: 500, q: [1, 2, 3] }, null)).toBeNull()
  })
})

function db(qRes: unknown, pRes: unknown) {
  return {
    from: (t: string) => {
      const res = t === "pack_rip_value_quantiles" ? qRes : pRes
      const chain: Record<string, unknown> = {}
      for (const m of ["select", "eq"]) chain[m] = () => chain
      chain.maybeSingle = () => Promise.resolve(res)
      chain.limit = () => Promise.resolve(res)
      return chain
    },
  }
}

describe("fetchRealizedPulls", () => {
  it("a failed quantile read is ok:false, not an empty pack", async () => {
    const r = await fetchRealizedPulls("c", "d", db({ data: null, error: { message: "timeout" } }, { data: [], error: null }))
    expect(r).toEqual({ ok: false })
  })
  it("a failed price read keeps the distribution and drops the bands", async () => {
    const r = await fetchRealizedPulls("c", "d", db({ data: { n: 500, q: ramp }, error: null }, { data: null, error: { message: "x" } }))
    expect(r.ok).toBe(true)
    if (!r.ok || !r.data || r.data.kind !== "spread") throw new Error("expected spread")
    expect(r.data.median).toBe(50)
    expect(r.data.bands).toBeNull()
  })
})
