// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from "vitest"
import { summarizeSealedHistory, fetchSealedProductPage, fetchSealedSetSiblings, isSealedProductId, largerImage } from "@/lib/sealed/product-history"
import { sealedChartGeometry } from "@/components/sealed/SealedPriceChart"

// /sealed/<id> (2026-12-21): one product's price history. A failed read is read_failed (never an empty chart);
// an MSRP shows only when verified; a pre-order or a stale price gets no vs-MSRP; a change with no read that far
// back is null, never 0.

const ID = "11111111-2222-3333-4444-555555555555"
const pt = (d: string, market: number) => ({ d, market, low: null })

describe("summarizeSealedHistory", () => {
  const pts = [pt("2025-01-01", 100), pt("2026-11-20", 150), pt("2026-12-14", 180), pt("2026-12-21", 200)]
  it("changes look back from the latest read; null when no read is that old", () => {
    const s = summarizeSealedHistory(pts, { msrp_usd: 160, released_on: "2025-01-01" }, "2026-12-21")
    expect(s.latest?.market).toBe(200)
    expect(s.change.d7).toBe(11.1)
    expect(s.change.d30).toBe(33.3)
    // 2026-12-21: the only read a year back is 2025-01-01, 354 days before the 365-day cut minus its 30-day slack — no figure.
    expect(s.change.d365).toBeNull()
    expect(s.vs_msrp_pct).toBe(25)
    expect([s.low?.market, s.high?.market, s.first, s.reads]).toEqual([100, 200, "2025-01-01", 4])
    const short = summarizeSealedHistory([pt("2026-12-20", 50), pt("2026-12-21", 60)], { msrp_usd: null, released_on: null }, "2026-12-21")
    expect(short.change).toEqual({ d7: null, d30: null, d90: null, d365: null })
    expect(short.vs_msrp_pct).toBeNull()
  })
  it("a move is measured only against a read inside its window, never one months back", () => {
    const s = summarizeSealedHistory([pt("2026-09-01", 50), pt("2026-12-21", 100)], { msrp_usd: null, released_on: null }, "2026-12-21")
    expect(s.change).toEqual({ d7: null, d30: null, d90: null, d365: null })
    const w = summarizeSealedHistory([pt("2025-12-01", 40), pt("2026-09-15", 60), pt("2026-11-14", 80), pt("2026-12-11", 90), pt("2026-12-21", 100)], { msrp_usd: null, released_on: null }, "2026-12-21")
    expect(w.change).toEqual({ d7: 11.1, d30: 25, d90: 66.7, d365: 150 })
  })
  it("a pre-order or a stale price gets no vs-MSRP figure", () => {
    expect(summarizeSealedHistory(pts, { msrp_usd: 160, released_on: "2027-03-05" }, "2026-12-21")).toMatchObject({ preorder: true, vs_msrp_pct: null })
    expect(summarizeSealedHistory(pts, { msrp_usd: 160, released_on: null }, "2026-12-30")).toMatchObject({ stale: true, vs_msrp_pct: null })
    expect(summarizeSealedHistory([], { msrp_usd: 160, released_on: null }, "2026-12-21")).toMatchObject({ latest: null, stale: true, reads: 0 })
  })
})

describe("fetchSealedProductPage", () => {
  const product = { id: ID, game: "lorcana", name: "Fabled Booster Box", group_name: "Fabled", product_type: "booster_box", image_url: "https://x/1_200w.jpg", tcgplayer_url: "https://t", msrp_usd: 143.99, msrp_source: "verified 2026-12-20: Ravensburger", group_published_on: "2025-08-29T00:00:00" }
  const db = (p: unknown, h: unknown, perr: unknown = null, herr: unknown = null) => ({
    from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: p, error: perr }) }) }) }),
    rpc: vi.fn(async () => ({ data: h, error: herr })),
  })
  beforeEach(() => vi.restoreAllMocks())
  it("a bad id or a missing product is not_found; a failed read is read_failed", async () => {
    expect(await fetchSealedProductPage("nope", db(product, []))).toEqual({ ok: false, reason: "not_found" })
    expect(await fetchSealedProductPage(ID, db(null, []))).toEqual({ ok: false, reason: "not_found" })
    expect(await fetchSealedProductPage(ID, db(product, null, null, { message: "boom" }))).toEqual({ ok: false, reason: "read_failed" })
    expect(await fetchSealedProductPage(ID, db(null, [], { message: "boom" }))).toEqual({ ok: false, reason: "read_failed" })
  })
  it("sorts the history, drops unusable rows, and shows an MSRP only when verified", async () => {
    const h = [{ snapshot_date: "2026-12-21", market_usd: "804.46", low_usd: "790" }, { snapshot_date: "2026-12-20", market_usd: "800", low_usd: null }, { snapshot_date: "2026-12-19", market_usd: null }, { snapshot_date: "bad", market_usd: 5 }]
    const r = await fetchSealedProductPage(ID, db(product, h), "2026-12-21")
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.points).toEqual([{ d: "2026-12-20", market: 800, low: null }, { d: "2026-12-21", market: 804.46, low: 790 }])
    expect(r.product).toMatchObject({ msrp_usd: 143.99, released_on: "2025-08-29", set: "Fabled" })
    expect(r.summary.vs_msrp_pct).toBe(458.7)
    const un = await fetchSealedProductPage(ID, db({ ...product, msrp_source: "UNVERIFIED guess" }, h), "2026-12-21")
    expect(un.ok && un.product.msrp_usd).toBeNull()
  })
  it("helpers", () => {
    expect(isSealedProductId(ID)).toBe(true)
    expect(isSealedProductId("../x")).toBe(false)
    expect(largerImage("https://x/1_200w.jpg")).toBe("https://x/1_400w.jpg")
    expect(largerImage(null)).toBeNull()
  })
})

describe("sealedChartGeometry", () => {
  it("spaces points by DATE, not by read count, and places the MSRP line", () => {
    const g = sealedChartGeometry([pt("2026-01-01", 100), pt("2026-12-20", 120), pt("2026-12-21", 200)], 150)!
    const xs = g.line.split(" ").map((p) => Number(p.split(",")[0]))
    expect(xs[2] - xs[1]).toBeLessThan((xs[1] - xs[0]) / 100)
    expect(g.msrpY).not.toBeNull()
    expect(sealedChartGeometry([], null)).toBeNull()
  })
})

describe("SealedPriceChart render", () => {
  it("draws the line, the MSRP line and the end dates; nothing without points", async () => {
    const { render, cleanup } = await import("@testing-library/react")
    const { default: SealedPriceChart } = await import("@/components/sealed/SealedPriceChart")
    const { container } = render(<SealedPriceChart points={[pt("2026-01-01", 100), pt("2026-12-21", 200)]} msrp={150} label="x" />)
    expect(container.querySelector("polyline")).toBeTruthy()
    expect(container.textContent).toContain("MSRP")
    expect(container.textContent).toContain("2026-12-21")
    cleanup()
    const empty = render(<SealedPriceChart points={[]} msrp={null} label="x" />)
    expect(empty.container.innerHTML).toBe("")
    cleanup()
  })
})

describe("fetchSealedSetSiblings (2026-12-21)", () => {
  const rpcDb = (data: unknown, error: unknown = null) => ({ rpc: async () => ({ data, error }) })
  const row = { id: "99999999-2222-3333-4444-555555555555", name: "Bundle", product_type: "booster_bundle", image_url: null, market_usd: "80", msrp_usd: "49.99", msrp_source: "verified 2026-12-20: PHD", group_published_on: "2025-08-29" }
  it("a failed read is {ok:false}, never an empty list", async () => {
    expect(await fetchSealedSetSiblings(ID, rpcDb(null, { message: "boom" }))).toEqual({ ok: false })
    expect(await fetchSealedSetSiblings(ID, { rpc: async () => { throw new Error("x") } })).toEqual({ ok: false })
  })
  it("MSRP only from a verified source; no % for a pre-order; unusable rows dropped", async () => {
    const r = await fetchSealedSetSiblings(ID, rpcDb([
      row,
      { ...row, id: "99999999-2222-3333-4444-555555555556", msrp_source: "UNVERIFIED guess" },
      { ...row, id: "99999999-2222-3333-4444-555555555557", group_published_on: "2027-01-30" },
      { ...row, id: "bad", market_usd: "5" },
      { ...row, id: "99999999-2222-3333-4444-555555555558", market_usd: null },
    ]), "2026-12-21")
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.rows.map((x) => [x.msrp_usd, x.vs_msrp_pct == null ? null : Number(x.vs_msrp_pct.toFixed(1))])).toEqual([[49.99, 60], [null, null], [49.99, null]])
  })
})

