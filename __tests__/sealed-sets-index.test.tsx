import { describe, it, expect, vi, afterEach } from "vitest"

// /sealed/sets (2026-12-21): every set of a launched game with a priced sealed product, newest first, linking to
// /sealed/set/<id>. Off or no launched game → 404; a failed read says so, never an empty list.

const statusSpy = vi.fn()
const setsSpy = vi.fn()
vi.mock("@/lib/sealed/public-board", async (orig) => ({
  ...(await orig<typeof import("@/lib/sealed/public-board")>()),
  fetchSealedLaunchStatusCached: (...a: unknown[]) => statusSpy(...a),
}))
vi.mock("@/lib/sealed/sets-index", async (orig) => ({
  ...(await orig<typeof import("@/lib/sealed/sets-index")>()),
  fetchSealedSetsCached: (...a: unknown[]) => setsSpy(...a),
}))
vi.mock("next/navigation", () => ({ notFound: () => { throw new Error("NEXT_NOT_FOUND") } }))

afterEach(() => { delete process.env.SEALED_BOARD_PUBLIC; statusSpy.mockReset(); setsSpy.mockReset() })

const run = async (game?: string) => (await import("@/app/sealed/sets/page")).default({ searchParams: Promise.resolve(game ? { game } : {}) })

describe("/sealed/sets", () => {
  it("off or nothing launched → 404", async () => {
    await expect(run()).rejects.toThrow("NEXT_NOT_FOUND")
    process.env.SEALED_BOARD_PUBLIC = "1"
    statusSpy.mockResolvedValue({ ok: true, launched: [], byGame: {} })
    await expect(run()).rejects.toThrow("NEXT_NOT_FOUND")
    expect(setsSpy).not.toHaveBeenCalled()
  })
  it("lists each set linked to its page; an unlaunched game falls back to the first launched one", async () => {
    process.env.SEALED_BOARD_PUBLIC = "1"
    statusSpy.mockResolvedValue({ ok: true, launched: ["lorcana", "magic"], byGame: {} })
    setsSpy.mockResolvedValue({ ok: true, game: "lorcana", sets: [{ group_id: 23821, name: "Fabled", released_on: "2025-08-29", products: 7, with_msrp: 2, top_market: 804.46 }] })
    const { renderToStaticMarkup } = await import("react-dom/server")
    const html = renderToStaticMarkup(await run("pokemon_jp"))
    expect(setsSpy).toHaveBeenCalledWith("lorcana")
    expect(html).toContain('href="/sealed/set/23821"')
    expect(html).toContain("7 products · 2 with MSRP")
    expect(html).toContain("$804.46")
  })
  it("a failed read says so", async () => {
    process.env.SEALED_BOARD_PUBLIC = "1"
    statusSpy.mockResolvedValue({ ok: true, launched: ["lorcana"], byGame: {} })
    setsSpy.mockResolvedValue({ ok: false, game: "lorcana" })
    const { renderToStaticMarkup } = await import("react-dom/server")
    const html = renderToStaticMarkup(await run())
    expect(html).toContain("sealed-sets-unavailable")
    expect(html).not.toContain("sealed-sets-rows")
  })
})

describe("fetchSealedSets", () => {
  it("a failed read is ok:false; unusable rows are dropped", async () => {
    const { fetchSealedSets } = await vi.importActual<typeof import("@/lib/sealed/sets-index")>("@/lib/sealed/sets-index")
    expect(await fetchSealedSets("lorcana", { rpc: async () => ({ data: null, error: { message: "boom" } }) })).toEqual({ ok: false, game: "lorcana" })
    const r = await fetchSealedSets("lorcana", { rpc: async () => ({ data: [{ group_id: 1, group_name: "A", released_on: "2025-01-01", products: 3, with_msrp: 1, top_market: "10" }, { group_id: "x", products: 2 }, { group_id: 2, products: 0 }], error: null }) })
    expect(r).toEqual({ ok: true, game: "lorcana", sets: [{ group_id: 1, name: "A", released_on: "2025-01-01", products: 3, with_msrp: 1, top_market: 10 }] })
  })
})
