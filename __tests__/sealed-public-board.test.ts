import { describe, it, expect, vi } from "vitest"
import { isSealedBoardPublic, parseSealedGame, shapeSealedRow, fetchSealedPublicBoard, isVerifiedMsrpSource } from "@/lib/sealed/public-board"

// Public sealed board (/sealed, 2026-12-20). OFF unless SEALED_BOARD_PUBLIC is exactly "1"
// (Trevor's call on public TCGplayer prices). A failed read is ok:false; an unknown MSRP or
// spread is null, never 0; a spread is never shown without an MSRP.

describe("isSealedBoardPublic", () => {
  it("only the exact value 1 turns it on", () => {
    expect(isSealedBoardPublic({})).toBe(false)
    expect(isSealedBoardPublic({ SEALED_BOARD_PUBLIC: "true" })).toBe(false)
    expect(isSealedBoardPublic({ SEALED_BOARD_PUBLIC: "0" })).toBe(false)
    expect(isSealedBoardPublic({ SEALED_BOARD_PUBLIC: "1" })).toBe(true)
  })
})

describe("parseSealedGame", () => {
  it("defaults to Pokémon and accepts the six games", () => {
    expect(parseSealedGame(undefined)).toBe("pokemon")
    expect(parseSealedGame("nope")).toBe("pokemon")
    expect(parseSealedGame("one_piece")).toBe("one_piece")
  })
})

describe("shapeSealedRow", () => {
  const base = { product_id: "p", game: "pokemon", group_name: "ME03", name: "Box", product_type: "booster_box", market_usd: "240", priced_on: "2026-12-20" }
  it("drops a row with no market price", () => {
    expect(shapeSealedRow({ ...base, market_usd: null }, new Map())).toBeNull()
    expect(shapeSealedRow({ ...base, market_usd: "0" }, new Map())).toBeNull()
  })
  it("never carries a spread without an MSRP", () => {
    const ok = new Map([["p", { image_url: "img", msrp_verified: true }]])
    const r = shapeSealedRow({ ...base, msrp_usd: null, spread_pct: "12" }, ok)!
    expect(r.msrp_usd).toBeNull()
    expect(r.spread_pct).toBeNull()
    const s = shapeSealedRow({ ...base, msrp_usd: "160", spread_pct: "50.0", change_30d_pct: null }, ok)!
    expect(s).toMatchObject({ msrp_usd: 160, spread_pct: 50, change_30d_pct: null, image_url: "img", market_usd: 240 })
  })
  it("shows an MSRP only when its source is verified — and fails closed when the source is unknown", () => {
    const row = { ...base, msrp_usd: "49.99", spread_pct: "20" }
    expect(shapeSealedRow(row, new Map([["p", { image_url: null, msrp_verified: false }]]))!.msrp_usd).toBeNull()
    expect(shapeSealedRow(row, new Map())!.spread_pct).toBeNull()
    expect(isVerifiedMsrpSource("verified 2026-12-13: acdd.com lists $49.99")).toBe(true)
    expect(isVerifiedMsrpSource("UNVERIFIED 2026-12-13: assumed standard ETB $49.99")).toBe(false)
    expect(isVerifiedMsrpSource("SINGLE SOURCE 2026-12-13: onepiece.gg")).toBe(false)
    expect(isVerifiedMsrpSource(null)).toBe(false)
  })
})

describe("pre-orders and stale prices (audit 2026-12-21)", () => {
  const base = { product_id: "p", game: "one_piece", group_name: "OP19", name: "Box", product_type: "booster_box", market_usd: "218.54", msrp_usd: "119.76", spread_pct: "82.5", priced_on: "2026-12-21" }
  it("a set not yet out keeps its MSRP but gets NO vs-MSRP figure", async () => {
    const pre = shapeSealedRow(base, new Map([["p", { image_url: null, msrp_verified: true, released_on: "2027-03-05" }]]), "2026-12-21")!
    expect(pre).toMatchObject({ preorder: true, released_on: "2027-03-05", msrp_usd: 119.76, spread_pct: null })
    const out = shapeSealedRow(base, new Map([["p", { image_url: null, msrp_verified: true, released_on: "2026-12-21" }]]), "2026-12-21")!
    expect(out).toMatchObject({ preorder: false, spread_pct: 82.5 })
    const unknown = shapeSealedRow(base, new Map([["p", { image_url: null, msrp_verified: true }]]), "2026-12-21")!
    expect(unknown).toMatchObject({ preorder: false, released_on: null })
    const { topAboveMsrp } = await import("@/lib/sealed/public-board-shape")
    expect(topAboveMsrp([{ game: "one_piece", rows: [pre] }])).toEqual([])
  })
  it("drops a price more than 3 days behind the newest, and an undated one", async () => {
    const { dropStalePrices } = await import("@/lib/sealed/public-board-shape")
    const r = (id: string, d: string | null) => ({ ...shapeSealedRow({ ...base, product_id: id }, new Map(), "2026-12-21")!, priced_on: d })
    const out = dropStalePrices([r("a", "2026-12-21"), r("b", "2026-12-18"), r("c", "2026-12-17"), r("d", "2026-12-10"), r("e", null)])
    expect(out.pricedOn).toBe("2026-12-21")
    expect(out.rows.map((x) => x.product_id)).toEqual(["a", "b"])
    expect(dropStalePrices([])).toEqual({ rows: [], pricedOn: null })
  })
})

describe("fetchSealedPublicBoard", () => {
  it("a failed read is ok:false", async () => {
    const db = { rpc: vi.fn(async () => ({ data: null, error: { message: "timeout" } })) }
    expect(await fetchSealedPublicBoard("pokemon", db)).toEqual({ ok: false, game: "pokemon" })
  })
  it("keeps public product types only and survives a failed image read", async () => {
    const db = {
      rpc: vi.fn(async () => ({ data: [
        { product_id: "a", game: "pokemon", group_name: "S", name: "Box", product_type: "booster_box", market_usd: 100, priced_on: "2026-12-20" },
        { product_id: "b", game: "pokemon", group_name: "S", name: "Deck", product_type: "deck", market_usd: 30, priced_on: "2026-12-19" },
      ], error: null })),
      from: () => ({ select: () => ({ in: async () => ({ data: null, error: { message: "x" } }) }) }),
    }
    const r = await fetchSealedPublicBoard("pokemon", db)
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.rows.map((x) => x.name)).toEqual(["Box"])
    expect(r.rows[0].image_url).toBeNull()
    expect(r.pricedOn).toBe("2026-12-20")
  })
})

describe("the launch bar (75% verified MSRP over the catalogue, per game)", () => {
  it("leaves products with NO US launch price out of the denominator, and never counts them as verified", async () => {
    const { sealedLaunchCoverage, hasNoUsMsrp } = await import("@/lib/sealed/public-board-shape")
    const r = (src: string | null, msrp: number | null = null) => ({ game: "pokemon", product_type: "booster_box", msrp_usd: msrp, msrp_source: src })
    const rows = [r("verified 2026-12-20: PHD", 161.64), r("verified 2026-12-20: PHD", 161.64), r("verified 2026-12-20: PHD", 161.64), r(null), r("NO US MSRP 2026-12-21: UK half box"), r("no us msrp: club bundle")]
    expect(sealedLaunchCoverage(rows)).toEqual({ core: 4, verified: 3, share: 0.75, meetsBar: true })
    expect(hasNoUsMsrp("NO US MSRP 2026-12-21: x")).toBe(true)
    expect(hasNoUsMsrp("UNVERIFIED: no US MSRP found")).toBe(false)
    expect(hasNoUsMsrp(null)).toBe(false)
  })

  const row = (game: string, type: string, msrp: number | null, src: string | null) => ({ game, product_type: type, msrp_usd: msrp, msrp_source: src })

  it("counts only core products with a VERIFIED source and a positive MSRP", async () => {
    const { sealedLaunchCoverage, SEALED_LAUNCH_MSRP_SHARE } = await import("@/lib/sealed/public-board-shape")
    expect(SEALED_LAUNCH_MSRP_SHARE).toBe(0.75)
    expect(sealedLaunchCoverage([])).toEqual({ core: 0, verified: 0, share: null, meetsBar: false })
    const c = sealedLaunchCoverage([
      row("pokemon", "booster_box", 161.64, "verified 2026-12-20: PHD"),
      row("pokemon", "etb", 49.99, "verified (derived) 2026-12-20: case / 10"),
      row("pokemon", "booster_bundle", 26.94, "verified 2026-12-20: PHD"),
      row("pokemon", "etb", 59.99, "UNVERIFIED 2026-12-13: assumed"),
      row("pokemon", "tin", 20, "verified"),
    ])
    expect(c).toMatchObject({ core: 4, verified: 3, share: 0.75, meetsBar: true })
    // an UNVERIFIED price and an empty one both count against the bar
    expect(sealedLaunchCoverage([row("x", "etb", 49.99, "SINGLE SOURCE"), row("x", "etb", null, "verified")]).verified).toBe(0)
  })

  it("splits by game; a game with no rows is not ready", async () => {
    const { launchCoverageByGame } = await import("@/lib/sealed/public-board-shape")
    const by = launchCoverageByGame([row("one_piece", "booster_box", 119.76, "verified"), row("pokemon", "etb", null, null)])
    expect(by.one_piece.meetsBar).toBe(true)
    expect(by.pokemon).toMatchObject({ core: 1, verified: 0, meetsBar: false })
    expect(by.magic).toEqual({ core: 0, verified: 0, share: null, meetsBar: false })
  })

  it("fetchSealedLaunchStatus fails CLOSED on an error and on a possibly clamped read", async () => {
    const { fetchSealedLaunchStatus } = await import("@/lib/sealed/public-board")
    const chain = (res: unknown) => ({ from: () => ({ select: () => ({ in: () => ({ gte: () => ({ limit: () => Promise.resolve(res) }) }) }) }) })
    expect(await fetchSealedLaunchStatus(chain({ data: null, error: { message: "boom" } }))).toEqual({ ok: false })
    expect(await fetchSealedLaunchStatus(chain({ data: Array.from({ length: 1000 }, () => row("pokemon", "etb", 49.99, "verified")), error: null }))).toEqual({ ok: false })
    const ok = await fetchSealedLaunchStatus(chain({ data: [row("riftbound", "booster_box", 120, "verified 2026-12-20")], error: null }))
    expect(ok).toMatchObject({ ok: true, launched: ["riftbound"] })
  })
})
