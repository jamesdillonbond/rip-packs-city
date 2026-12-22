import { describe, it, expect, vi, afterEach } from "vitest"
import { sealedOgLine } from "@/lib/sealed/product-history"

// /api/og/sealed?id=<product> (2026-12-21): the link-preview card for one /sealed/<id> page. Gated like the page;
// gated out, or any read failed, it falls back to the board card — it never reads the product for a hidden page.

const ID = "11111111-2222-3333-4444-555555555555"
const pageSpy = vi.fn()
const statusSpy = vi.fn()
const boardSpy = vi.fn(async () => ({ ok: false }))
vi.mock("@/lib/sealed/public-board", async (orig) => ({
  ...(await orig<typeof import("@/lib/sealed/public-board")>()),
  fetchSealedLaunchStatusCached: (...a: unknown[]) => statusSpy(...a),
  fetchSealedPublicBoardCached: (...a: unknown[]) => boardSpy(...(a as [])),
}))
vi.mock("@/lib/sealed/product-history", async (orig) => ({
  ...(await orig<typeof import("@/lib/sealed/product-history")>()),
  fetchSealedProductPage: (...a: unknown[]) => pageSpy(...a),
}))
vi.mock("@/lib/og/img-data", () => ({ ogImageDataUri: async () => null }))

afterEach(() => { delete process.env.SEALED_BOARD_PUBLIC; pageSpy.mockReset(); statusSpy.mockReset() })

const okPage = (game = "lorcana", product_type = "booster_box") => ({
  ok: true,
  product: { id: ID, game, name: "Fabled Booster Box", set: "Fabled", product_type, image_url: null, tcgplayer_url: null, msrp_usd: 143.99, msrp_standard: false, released_on: "2025-08-29" },
  points: [{ d: "2026-11-01", market: 700, low: null }, { d: "2026-12-21", market: 804.46, low: null }],
  summary: { latest: { d: "2026-12-21", market: 804.46, low: null }, stale: false, preorder: false, vs_msrp_pct: 458.7, change: { d7: null, d30: 14.9, d90: null, d365: null }, high: null, low: null, first: "2026-11-01", reads: 2 },
})
const get = async (q: string) => (await import("@/app/api/og/sealed/route")).GET(new Request(`https://www.rippackscity.com/api/og/sealed${q}`))
const isPng = async (r: Response) => Buffer.from(await r.arrayBuffer()).subarray(0, 8).toString("hex") === "89504e470d0a1a0a"

describe("/api/og/sealed?id=", () => {
  it("switch off: no product read, the board card still renders", async () => {
    const r = await get(`?id=${ID}`)
    expect(r.status).toBe(200)
    expect(await isPng(r)).toBe(true)
    expect(pageSpy).not.toHaveBeenCalled()
  })
  it("a launched game + board type renders the product card; unlaunched, hidden type, a failed read or no price falls back", async () => {
    process.env.SEALED_BOARD_PUBLIC = "1"
    statusSpy.mockResolvedValue({ ok: true, launched: ["lorcana"], byGame: {} })
    const cases: Array<[unknown, boolean]> = [
      [okPage(), true],
      [okPage("pokemon_jp"), false],
      [okPage("lorcana", "deck"), false],
      [{ ok: false, reason: "read_failed" }, false],
      [{ ...okPage(), summary: { ...okPage().summary, latest: null } }, false],
    ]
    for (const [p, productCard] of cases) {
      pageSpy.mockResolvedValueOnce(p)
      boardSpy.mockClear()
      const r = await get(`?id=${ID}`)
      expect(r.status).toBe(200)
      expect(await isPng(r)).toBe(true)
      // The board card is the one that reads the board; the product card never does.
      expect(boardSpy.mock.calls.length > 0).toBe(!productCard)
    }
    expect(pageSpy).toHaveBeenCalledTimes(5)
    pageSpy.mockReset()
    await get("?id=not-a-uuid")
    expect(pageSpy).not.toHaveBeenCalled()
  })
})

describe("sealedOgLine", () => {
  it("places points by date across the width, highest price at the top; null with fewer than 2 reads", () => {
    const line = sealedOgLine([{ d: "2026-12-01", market: 100 }, { d: "2026-12-11", market: 200 }, { d: "2026-12-21", market: 150 }], 640, 150)
    expect(line).toBe("0.0,146.0 320.0,4.0 640.0,75.0")
    expect(sealedOgLine([{ d: "2026-12-21", market: 1 }], 640, 150)).toBeNull()
    expect(sealedOgLine([{ d: "2026-12-01", market: 18000 }, { d: "2026-12-20", market: 18000 }], 640, 150)).toBe("0.0,75.0 640.0,75.0")
  })
  it("keeps only the last 400 days", () => {
    const line = sealedOgLine([{ d: "2020-01-01", market: 1 }, { d: "2026-12-01", market: 100 }, { d: "2026-12-21", market: 120 }], 640, 150)
    expect(line?.split(" ")).toHaveLength(2)
  })
})
