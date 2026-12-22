import { describe, it, expect, vi, afterEach } from "vitest"

// /sealed/<id> (2026-12-21) is shown only when the board is on, the product's game is launched and its type is one
// the board shows; everything else is 404 (noindex). A failed read renders a message, not a 404 and not a chart.

const ID = "11111111-2222-3333-4444-555555555555"
const pageSpy = vi.fn()
const statusSpy = vi.fn()
const siblingsSpy = vi.fn(async () => ({ ok: true, rows: [] }))
vi.mock("@/lib/sealed/public-board", async (orig) => ({
  ...(await orig<typeof import("@/lib/sealed/public-board")>()),
  fetchSealedLaunchStatusCached: (...a: unknown[]) => statusSpy(...a),
}))
vi.mock("@/lib/sealed/product-history", async (orig) => ({
  ...(await orig<typeof import("@/lib/sealed/product-history")>()),
  fetchSealedProductPage: (...a: unknown[]) => pageSpy(...a),
  fetchSealedSetSiblings: (...a: unknown[]) => siblingsSpy(...(a as [])),
}))
vi.mock("next/navigation", () => ({ notFound: () => { throw new Error("NEXT_NOT_FOUND") } }))

afterEach(() => { delete process.env.SEALED_BOARD_PUBLIC; pageSpy.mockReset(); statusSpy.mockReset() })

const ok = (game: string, product_type = "booster_box") => ({
  ok: true,
  product: { id: ID, game, name: "Box", set: "Set", product_type, image_url: null, tcgplayer_url: null, msrp_usd: null, msrp_standard: false, released_on: null },
  points: [],
  summary: { latest: null, stale: true, preorder: false, vs_msrp_pct: null, change: { d7: null, d30: null, d90: null, d365: null }, high: null, low: null, first: null, reads: 0 },
})
const run = async () => (await import("@/app/sealed/[id]/page")).default({ params: Promise.resolve({ id: ID }) })

describe("/sealed/<id> gating", () => {
  it("off → 404 without reading", async () => {
    await expect(run()).rejects.toThrow("NEXT_NOT_FOUND")
    expect(pageSpy).not.toHaveBeenCalled()
  })
  it("a launched game and a board type renders; an unlaunched game, a hidden type or a missing product is 404", async () => {
    process.env.SEALED_BOARD_PUBLIC = "1"
    statusSpy.mockResolvedValue({ ok: true, launched: ["lorcana"], byGame: {} })
    pageSpy.mockResolvedValue(ok("lorcana"))
    expect(await run()).toBeTruthy()
    pageSpy.mockResolvedValue(ok("pokemon_jp"))
    await expect(run()).rejects.toThrow("NEXT_NOT_FOUND")
    pageSpy.mockResolvedValue(ok("lorcana", "deck"))
    await expect(run()).rejects.toThrow("NEXT_NOT_FOUND")
    pageSpy.mockResolvedValue({ ok: false, reason: "not_found" })
    await expect(run()).rejects.toThrow("NEXT_NOT_FOUND")
    statusSpy.mockResolvedValue({ ok: false })
    pageSpy.mockResolvedValue(ok("lorcana"))
    await expect(run()).rejects.toThrow("NEXT_NOT_FOUND")
  })
  it("a failed read renders the unavailable message", async () => {
    process.env.SEALED_BOARD_PUBLIC = "1"
    statusSpy.mockResolvedValue({ ok: true, launched: ["lorcana"], byGame: {} })
    pageSpy.mockResolvedValue({ ok: false, reason: "read_failed" })
    const { renderToStaticMarkup } = await import("react-dom/server")
    expect(renderToStaticMarkup(await run())).toContain("sealed-product-unavailable")
  })
  it("More from this set: links each product, and a failed read SAYS so — never an empty section (2026-12-21)", async () => {
    process.env.SEALED_BOARD_PUBLIC = "1"
    statusSpy.mockResolvedValue({ ok: true, launched: ["lorcana"], byGame: {} })
    pageSpy.mockResolvedValue(ok("lorcana"))
    const { renderToStaticMarkup } = await import("react-dom/server")
    const OTHER = "99999999-2222-3333-4444-555555555555"
    siblingsSpy.mockResolvedValueOnce({ ok: true, rows: [{ id: OTHER, name: "Set Booster Bundle", product_type: "booster_bundle", image_url: null, market_usd: 80, msrp_usd: 49.99, vs_msrp_pct: 60.03 }] } as never)
    const html = renderToStaticMarkup(await run())
    expect(html).toContain("sealed-set-siblings")
    expect(html).toContain(`/sealed/${OTHER}`)
    expect(html).toContain("+60.0% vs MSRP")
    expect(html).not.toContain("/sealed/set/")
    const withSet = ok("lorcana")
    withSet.product = { ...withSet.product, set_id: 23821 } as typeof withSet.product
    pageSpy.mockResolvedValue(withSet)
    siblingsSpy.mockResolvedValueOnce({ ok: true, rows: [{ id: OTHER, name: "X", product_type: "etb", image_url: null, market_usd: 50, msrp_usd: null, vs_msrp_pct: null }] } as never)
    const linked = renderToStaticMarkup(await run())
    expect(linked.match(/href="\/sealed\/set\/23821"/g)).toHaveLength(2)
    const ld = JSON.parse(linked.match(/<script type="application\/ld\+json">(.*?)<\/script>/)![1])
    expect(ld["@type"]).toBe("BreadcrumbList")
    expect(ld.itemListElement.map((i: { name: string }) => i.name)).toEqual(["Sealed", withSet.product.set, withSet.product.name])
    pageSpy.mockResolvedValue(ok("lorcana"))
    siblingsSpy.mockResolvedValueOnce({ ok: false } as never)
    const failed = renderToStaticMarkup(await run())
    expect(failed).toContain("sealed-set-siblings-unavailable")
    expect(failed).not.toContain('data-testid="sealed-set-siblings"')
  })
})
