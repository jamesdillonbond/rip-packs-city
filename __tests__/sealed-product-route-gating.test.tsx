import { describe, it, expect, vi, afterEach } from "vitest"

// /sealed/<id> (2026-12-21) is shown only when the board is on, the product's game is launched and its type is one
// the board shows; everything else is 404 (noindex). A failed read renders a message, not a 404 and not a chart.

const ID = "11111111-2222-3333-4444-555555555555"
const pageSpy = vi.fn()
const statusSpy = vi.fn()
vi.mock("@/lib/sealed/public-board", async (orig) => ({
  ...(await orig<typeof import("@/lib/sealed/public-board")>()),
  fetchSealedLaunchStatusCached: (...a: unknown[]) => statusSpy(...a),
}))
vi.mock("@/lib/sealed/product-history", async (orig) => ({
  ...(await orig<typeof import("@/lib/sealed/product-history")>()),
  fetchSealedProductPage: (...a: unknown[]) => pageSpy(...a),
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
})
