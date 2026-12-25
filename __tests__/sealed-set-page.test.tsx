import { describe, it, expect, vi, afterEach } from "vitest"

// /sealed/set/<group id> (2026-12-21): one set's sealed products, read through the board's own function (p_group_id).
// Three states: not_found (404), read_failed (the page says so), ok with rows. Gated like the board: switch on and the
// set's game launched; a set with no priced product is 404, never an empty page.

const statusSpy = vi.fn()
const setSpy = vi.fn()
vi.mock("@/lib/sealed/public-board", async (orig) => ({
  ...(await orig<typeof import("@/lib/sealed/public-board")>()),
  fetchSealedLaunchStatusCached: (...a: unknown[]) => statusSpy(...a),
}))
vi.mock("@/lib/sealed/set-page", async (orig) => ({
  ...(await orig<typeof import("@/lib/sealed/set-page")>()),
  fetchSealedSetPageCached: (...a: unknown[]) => setSpy(...a),
}))
// The set's singles are their own read (2026-12-24); the panel is pinned in sealed-set-singles.test.tsx.
const singlesSpy = vi.fn(async (): Promise<unknown> => ({ state: "none" }))
vi.mock("@/lib/sealed/set-singles", async (orig) => ({
  ...(await orig<typeof import("@/lib/sealed/set-singles")>()),
  fetchSetSinglesCached: () => singlesSpy(),
}))
vi.mock("next/navigation", () => ({ notFound: () => { throw new Error("NEXT_NOT_FOUND") } }))

afterEach(() => { delete process.env.SEALED_BOARD_PUBLIC; statusSpy.mockReset(); setSpy.mockReset() })

const PID = "11111111-2222-3333-4444-555555555555"
const row = (o: Record<string, unknown> = {}) => ({
  product_id: PID, game: "lorcana", set: "Fabled", name: "Fabled Booster Box", product_type: "booster_box", image_url: null,
  tcgplayer_url: null, msrp_usd: 143.99, market_usd: 804.46, priced_on: "2026-12-21", spread_pct: 458.7, change_7d_pct: 1.2,
  change_30d_pct: 4.5, released_on: "2025-08-29", preorder: false, ...o,
})
const okSet = (rows = [row()]) => ({ ok: true, groupId: 23821, game: "lorcana", set: "Fabled", released_on: "2025-08-29", board: { ok: true, game: "lorcana", rows, pricedOn: "2026-12-21" } })
const run = async (id = "23821") => (await import("@/app/sealed/set/[groupId]/page")).default({ params: Promise.resolve({ groupId: id }) })

describe("/sealed/set/<id> route", () => {
  it("off, a bad id, an unlaunched game, a missing set or a set with no priced product → 404", async () => {
    await expect(run()).rejects.toThrow("NEXT_NOT_FOUND")
    expect(setSpy).not.toHaveBeenCalled()
    process.env.SEALED_BOARD_PUBLIC = "1"
    statusSpy.mockResolvedValue({ ok: true, launched: ["magic"], byGame: {} })
    await expect(run("abc")).rejects.toThrow("NEXT_NOT_FOUND")
    setSpy.mockResolvedValue(okSet())
    await expect(run()).rejects.toThrow("NEXT_NOT_FOUND")
    statusSpy.mockResolvedValue({ ok: true, launched: ["lorcana"], byGame: {} })
    setSpy.mockResolvedValue({ ok: false, reason: "not_found" })
    await expect(run()).rejects.toThrow("NEXT_NOT_FOUND")
    setSpy.mockResolvedValue(okSet([]))
    await expect(run()).rejects.toThrow("NEXT_NOT_FOUND")
  })
  it("renders every product linked to its page, MSRP and % vs MSRP; a pre-order gets no %", async () => {
    process.env.SEALED_BOARD_PUBLIC = "1"
    statusSpy.mockResolvedValue({ ok: true, launched: ["lorcana"], byGame: {} })
    setSpy.mockResolvedValue(okSet([row(), row({ product_id: "22222222-2222-3333-4444-555555555555", name: "Next Box", preorder: true, spread_pct: null })]))
    const { renderToStaticMarkup } = await import("react-dom/server")
    const html = renderToStaticMarkup(await run())
    expect(html).toContain("Fabled sealed prices")
    expect(html).toContain(`/sealed/${PID}`)
    expect(html).toContain("+458.7% vs MSRP")
    expect(html).toContain("pre-order")
    expect(html.match(/href="\/sealed\/[0-9a-f-]{36}"/g)).toHaveLength(2)
    // Breadcrumb JSON-LD (2026-12-22): Sealed › Fabled, each a 200 URL.
    const ld = JSON.parse(html.match(/<script type="application\/ld\+json">(.*?)<\/script>/)![1])
    expect(ld.itemListElement.map((i: { item: string }) => i.item)).toEqual(["https://www.rippackscity.com/sealed", "https://www.rippackscity.com/sealed/set/23821"])
  })
  it("a failed singles read says so and leaves the sealed prices standing", async () => {
    process.env.SEALED_BOARD_PUBLIC = "1"
    statusSpy.mockResolvedValue({ ok: true, launched: ["lorcana"], byGame: {} })
    setSpy.mockResolvedValue(okSet())
    singlesSpy.mockResolvedValueOnce({ state: "failed" })
    const { renderToStaticMarkup } = await import("react-dom/server")
    const html = renderToStaticMarkup(await run())
    expect(html).toContain("set-singles-unavailable")
    expect(html).toContain("+458.7% vs MSRP")
  })
  it("a failed read says so, never an empty list", async () => {
    process.env.SEALED_BOARD_PUBLIC = "1"
    statusSpy.mockResolvedValue({ ok: true, launched: ["lorcana"], byGame: {} })
    setSpy.mockResolvedValue({ ok: false, reason: "read_failed" })
    const { renderToStaticMarkup } = await import("react-dom/server")
    const html = renderToStaticMarkup(await run())
    expect(html).toContain("sealed-set-unavailable")
    expect(html).not.toContain("sealed-set-rows")
  })
})

// 2026-12-25: about a quarter of the set pages hold one priced product, and their search description read
// "1 sealed products — booster boxes, Elite Trainer Boxes, bundles". One product is named; two or more are counted.
describe("/sealed/set/<id> search description", () => {
  const meta = async () => (await import("@/app/sealed/set/[groupId]/page")).generateMetadata({ params: Promise.resolve({ groupId: "23821" }) })
  const on = () => {
    process.env.SEALED_BOARD_PUBLIC = "1"
    statusSpy.mockResolvedValue({ ok: true, launched: ["lorcana"] })
  }

  it("a set with one product names that product and never says \"1 sealed products\"", async () => {
    on()
    setSpy.mockResolvedValue(okSet())
    const d = String((await meta()).description)
    expect(d).not.toMatch(/\b1 sealed products\b/)
    expect(d).not.toMatch(/Elite Trainer Boxes/)
    expect(d).toBe("Lorcana · Fabled: Fabled Booster Box at TCGplayer market price, read nightly, against the launch price where one is sourced.")
  })

  it("a set with two products counts them", async () => {
    on()
    setSpy.mockResolvedValue(okSet([row(), row({ product_id: "99999999-2222-3333-4444-555555555555", name: "Fabled Booster Pack", product_type: "booster_pack" })]))
    expect(String((await meta()).description)).toMatch(/^Lorcana · Fabled: 2 sealed products — booster boxes, Elite Trainer Boxes, bundles — at TCGplayer market price/)
  })
})

describe("fetchSealedSetPage", () => {
  const db = (head: unknown, headErr: unknown = null, boardErr: unknown = null) => {
    const calls: Array<{ fn: string; args: Record<string, unknown> }> = []
    return {
      calls,
      from: () => ({ select: () => ({ eq: () => ({ limit: async () => ({ data: head, error: headErr }) }) }) }),
      rpc: async (fn: string, args: Record<string, unknown>) => {
        calls.push({ fn, args })
        if (fn === "get_sealed_board_view") return boardErr ? { data: null, error: boardErr } : { data: [], error: null }
        return { data: [], error: null }
      },
    }
  }
  it("bad id or no such set is not_found; a failed head or board read is read_failed", async () => {
    const { fetchSealedSetPage } = await vi.importActual<typeof import("@/lib/sealed/set-page")>("@/lib/sealed/set-page")
    expect(await fetchSealedSetPage("x1", db([]))).toEqual({ ok: false, reason: "not_found" })
    expect(await fetchSealedSetPage("23821", db([]))).toEqual({ ok: false, reason: "not_found" })
    expect(await fetchSealedSetPage("23821", db(null, { message: "boom" }))).toEqual({ ok: false, reason: "read_failed" })
    expect(await fetchSealedSetPage("23821", db([{ game: "lorcana", group_name: "Fabled" }], null, { message: "boom" }))).toEqual({ ok: false, reason: "read_failed" })
  })
  it("reads the board for that one set", async () => {
    const { fetchSealedSetPage } = await vi.importActual<typeof import("@/lib/sealed/set-page")>("@/lib/sealed/set-page")
    const d = db([{ game: "lorcana", group_name: "Fabled", group_published_on: "2025-08-29T00:00:00" }])
    const r = await fetchSealedSetPage("23821", d)
    expect(r).toMatchObject({ ok: true, groupId: 23821, game: "lorcana", set: "Fabled", released_on: "2025-08-29" })
    expect(d.calls.find((c) => c.fn === "get_sealed_board_view")!.args).toMatchObject({ p_game: "lorcana", p_view: "market", p_group_id: 23821 })
  })
})
