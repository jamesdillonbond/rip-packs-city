import { describe, it, expect, vi, afterEach } from "vitest"

// /sealed answers 404 and noindex until SEALED_BOARD_PUBLIC=1 (Trevor's call on public TCGplayer
// prices, 2026-12-20). The page must not read the database while it is off.

const fetchSpy = vi.fn()
vi.mock("@/lib/sealed/public-board", async (orig) => ({ ...(await orig<typeof import("@/lib/sealed/public-board")>()), fetchSealedPublicBoard: (...a: unknown[]) => fetchSpy(...a) }))
vi.mock("next/navigation", () => ({ notFound: () => { throw new Error("NEXT_NOT_FOUND") } }))

afterEach(() => { delete process.env.SEALED_BOARD_PUBLIC; fetchSpy.mockReset() })

describe("/sealed while off", () => {
  it("404s without reading, and is noindex", async () => {
    const mod = await import("@/app/sealed/page")
    await expect(mod.default({ searchParams: Promise.resolve({}) })).rejects.toThrow("NEXT_NOT_FOUND")
    expect(fetchSpy).not.toHaveBeenCalled()
    const meta = await mod.generateMetadata({ searchParams: Promise.resolve({}) })
    expect(meta.robots).toEqual({ index: false, follow: false })
  })
  it("renders when switched on", async () => {
    process.env.SEALED_BOARD_PUBLIC = "1"
    fetchSpy.mockResolvedValue({ ok: true, game: "pokemon", rows: [], pricedOn: null })
    const mod = await import("@/app/sealed/page")
    const el = await mod.default({ searchParams: Promise.resolve({ game: "magic" }) })
    expect(el).toBeTruthy()
    expect(fetchSpy).toHaveBeenCalledWith("magic")
  })
})

describe("/sealed is a public path (the env var is the only launch step)", () => {
  it("isPublicPath('/sealed') is true; deeper paths are not", async () => {
    const { isPublicPath } = await import("@/proxy")
    expect(isPublicPath("/sealed", "GET")).toBe(true)
    expect(isPublicPath("/sealed/anything", "GET")).toBe(false)
  })
})
