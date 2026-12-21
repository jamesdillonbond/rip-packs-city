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

describe("sealedLaunchCoverage (the 75% verified-MSRP launch bar)", () => {
  it("counts core products only and needs a non-empty set to meet the bar", async () => {
    const { sealedLaunchCoverage, SEALED_LAUNCH_MSRP_SHARE } = await import("@/lib/sealed/public-board-shape")
    const r = (type: string, msrp: number | null) => ({ product_id: type + msrp, game: "pokemon", set: "S", name: "n", product_type: type, image_url: null, tcgplayer_url: null, msrp_usd: msrp, market_usd: 10, priced_on: null, spread_pct: null, change_7d_pct: null, change_30d_pct: null })
    expect(SEALED_LAUNCH_MSRP_SHARE).toBe(0.75)
    expect(sealedLaunchCoverage([])).toEqual({ core: 0, verified: 0, share: null, meetsBar: false })
    const c = sealedLaunchCoverage([r("booster_box", 160), r("etb", 50), r("booster_bundle", 27), r("etb", null), r("tin", null)])
    expect(c).toMatchObject({ core: 4, verified: 3, share: 0.75, meetsBar: true })
  })
})
