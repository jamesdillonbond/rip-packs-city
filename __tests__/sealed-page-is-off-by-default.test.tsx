import { describe, it, expect, vi, afterEach } from "vitest"

// /sealed answers 404 and noindex until SEALED_BOARD_PUBLIC=1 (Trevor's call on public TCGplayer
// prices, 2026-12-20). The page must not read the database while it is off.

const fetchSpy = vi.fn()
const statusSpy = vi.fn()
vi.mock("@/lib/sealed/public-board", async (orig) => ({
  ...(await orig<typeof import("@/lib/sealed/public-board")>()),
  fetchSealedPublicBoardCached: (...a: unknown[]) => fetchSpy(...a),
  fetchSealedLaunchStatusCached: (...a: unknown[]) => statusSpy(...a),
}))
vi.mock("next/navigation", () => ({ notFound: () => { throw new Error("NEXT_NOT_FOUND") } }))

afterEach(() => { delete process.env.SEALED_BOARD_PUBLIC; fetchSpy.mockReset(); statusSpy.mockReset() })
const cov = (meetsBar: boolean) => ({ core: 4, verified: meetsBar ? 4 : 1, share: meetsBar ? 1 : 0.25, meetsBar })

describe("/sealed while off", () => {
  it("404s without reading, and is noindex", async () => {
    const mod = await import("@/app/sealed/page")
    await expect(mod.default({ searchParams: Promise.resolve({}) })).rejects.toThrow("NEXT_NOT_FOUND")
    expect(fetchSpy).not.toHaveBeenCalled()
    expect(statusSpy).not.toHaveBeenCalled()
    const meta = await mod.generateMetadata({ searchParams: Promise.resolve({}) })
    expect(meta.robots).toEqual({ index: false, follow: false })
  })
  it("when on, shows only games that clear the launch bar; an unlaunched game falls back to the first launched one", async () => {
    process.env.SEALED_BOARD_PUBLIC = "1"
    statusSpy.mockResolvedValue({ ok: true, launched: ["one_piece", "riftbound"], byGame: { one_piece: cov(true), riftbound: cov(true), pokemon: cov(false) } })
    fetchSpy.mockResolvedValue({ ok: true, game: "one_piece", rows: [], pricedOn: null })
    const mod = await import("@/app/sealed/page")
    const el = await mod.default({ searchParams: Promise.resolve({ game: "pokemon" }) })
    expect(el).toBeTruthy()
    expect(fetchSpy).toHaveBeenCalledWith("one_piece", { view: "spread", type: null, query: null })
    // Find the board element's props in the tree (2026-12-21: a next/link in the page made JSON.stringify circular).
    const findGames = (n: unknown): unknown => {
      if (!n || typeof n !== "object") return undefined
      const p = (n as { props?: Record<string, unknown> }).props
      if (p && Array.isArray(p.games)) return p.games
      const kids = p?.children
      for (const k of Array.isArray(kids) ? kids : [kids]) {
        const g = findGames(k)
        if (g) return g
      }
      return undefined
    }
    expect(findGames(el)).toEqual(["one_piece", "riftbound"])
    fetchSpy.mockClear()
    await mod.default({ searchParams: Promise.resolve({ game: "riftbound", sort: "below", type: "booster_box" }) })
    expect(fetchSpy).toHaveBeenCalledWith("riftbound", { view: "below", type: "booster_box", query: null })
    fetchSpy.mockClear()
    await mod.default({ searchParams: Promise.resolve({ game: "riftbound", sort: "x", type: "deck" }) })
    expect(fetchSpy).toHaveBeenCalledWith("riftbound", { view: "spread", type: null, query: null })
  })
  it("each launched game is its own canonical; the default game is /sealed; view and type params are stripped", async () => {
    process.env.SEALED_BOARD_PUBLIC = "1"
    statusSpy.mockResolvedValue({ ok: true, launched: ["pokemon", "magic"], byGame: {} })
    const mod = await import("@/app/sealed/page")
    const first = await mod.generateMetadata({ searchParams: Promise.resolve({ game: "pokemon" }) })
    expect(String(first.alternates?.canonical)).toMatch(/\/sealed$/)
    const magic = await mod.generateMetadata({ searchParams: Promise.resolve({ game: "magic", sort: "below", type: "etb" } as never) })
    expect(String(magic.alternates?.canonical)).toMatch(/\/sealed\?game=magic$/)
  })
  it("when on, 404s if no game clears the bar or the coverage read fails (fail closed)", async () => {
    process.env.SEALED_BOARD_PUBLIC = "1"
    const mod = await import("@/app/sealed/page")
    statusSpy.mockResolvedValue({ ok: true, launched: [], byGame: {} })
    await expect(mod.default({ searchParams: Promise.resolve({}) })).rejects.toThrow("NEXT_NOT_FOUND")
    statusSpy.mockResolvedValue({ ok: false })
    await expect(mod.default({ searchParams: Promise.resolve({}) })).rejects.toThrow("NEXT_NOT_FOUND")
    expect(fetchSpy).not.toHaveBeenCalled()
  })
})

describe("/sealed is a public path (the env var is the only launch step)", () => {
  it("isPublicPath('/sealed') is true; deeper paths are not", async () => {
    const { isPublicPath } = await import("@/proxy")
    expect(isPublicPath("/sealed", "GET")).toBe(true)
    expect(isPublicPath("/sealed/anything", "GET")).toBe(false)
  })
})
