import { describe, it, expect, vi } from "vitest"
import { isSealedBoardPublic, parseSealedGame, shapeSealedRow, fetchSealedPublicBoard, isVerifiedMsrpSource, PUBLIC_PRODUCT_TYPES } from "@/lib/sealed/public-board"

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

describe("store-standard MSRPs (verified (pattern))", () => {
  it("are shown, and flagged as standard; a plain verified one is not flagged; neither flag without the MSRP", async () => {
    const { isStandardMsrpSource } = await import("@/lib/sealed/public-board-shape")
    expect(isStandardMsrpSource("verified (pattern) 2026-12-21: Pokémon Center standard ETB price $59.99")).toBe(true)
    expect(isStandardMsrpSource("verified 2026-12-21: PHD sheet")).toBe(false)
    expect(isVerifiedMsrpSource("verified (pattern) 2026-12-21: x")).toBe(true)
    const r = { product_id: "p", game: "pokemon", name: "PC ETB", product_type: "etb", market_usd: "300", msrp_usd: "59.99", spread_pct: "400", priced_on: "2026-12-21" }
    expect(shapeSealedRow(r, new Map([["p", { image_url: null, msrp_verified: true, msrp_standard: true }]]), "2026-12-21")).toMatchObject({ msrp_usd: 59.99, msrp_standard: true })
    expect(shapeSealedRow(r, new Map([["p", { image_url: null, msrp_verified: true }]]), "2026-12-21")).toMatchObject({ msrp_standard: false })
    expect(shapeSealedRow({ ...r, msrp_usd: null }, new Map([["p", { image_url: null, msrp_verified: true, msrp_standard: true }]]), "2026-12-21")).toMatchObject({ msrp_standard: false })
  })
})

describe("search terms", () => {
  it("are trimmed, capped and escaped for ILIKE", async () => {
    const { cleanSealedQuery, escapeLike } = await import("@/lib/sealed/public-board-shape")
    expect(cleanSealedQuery("  Prismatic   ETB ")).toBe("Prismatic ETB")
    expect(cleanSealedQuery("   ")).toBeNull()
    expect(cleanSealedQuery(["x"])).toBeNull()
    expect(cleanSealedQuery("x".repeat(80))).toHaveLength(60)
    expect(escapeLike("100%_a\\b")).toBe("100\\%\\_a\\\\b")
  })
  it("reach the function escaped", async () => {
    const calls: { fn: string; args: Record<string, unknown> }[] = []
    const db = { rpc: vi.fn(async (fn: string, args: Record<string, unknown>) => { calls.push({ fn, args }); return { data: [], error: null } }) }
    const r = await fetchSealedPublicBoard("pokemon", db, { query: " 151_ " })
    expect(calls.find((c) => c.fn === "get_sealed_board_view")!.args.p_query).toBe("151\\_")
    expect(r).toMatchObject({ ok: true, query: "151_" })
  })
})

describe("fetchSealedPublicBoard", () => {
  it("a failed read is ok:false", async () => {
    const db = { rpc: vi.fn(async () => ({ data: null, error: { message: "timeout" } })) }
    expect(await fetchSealedPublicBoard("pokemon", db)).toEqual({ ok: false, game: "pokemon" })
  })
  it("reads ONE view: passes view, types and limit to the function, and carries its full count and the type chips", async () => {
    const calls: { fn: string; args: Record<string, unknown> }[] = []
    const db = {
      rpc: vi.fn(async (fn: string, args: Record<string, unknown>) => {
        calls.push({ fn, args })
        if (fn === "get_sealed_board_types") return { data: [{ product_type: "etb", n: 40 }, { product_type: "deck", n: 9 }, { product_type: "booster_box", n: 12 }], error: null }
        return { data: [
          { product_id: "a", game: "pokemon", group_name: "S", name: "ETB", product_type: "etb", market_usd: 100, msrp_usd: 49.99, msrp_source: "verified 2026-12-20: PHD", spread_pct: 100, released_on: "2025-01-17", image_url: "img", priced_on: "2026-12-21", total_count: 412 },
          { product_id: "b", game: "pokemon", group_name: "S", name: "ETB2", product_type: "etb", market_usd: 60, msrp_usd: 49.99, msrp_source: "UNVERIFIED x", spread_pct: 20, released_on: "2025-01-17", image_url: null, priced_on: "2026-12-21", total_count: 412 },
        ], error: null }
      }),
    }
    const r = await fetchSealedPublicBoard("pokemon", db, { view: "change30", type: "etb" })
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(calls.find((c) => c.fn === "get_sealed_board_view")!.args).toEqual({ p_game: "pokemon", p_view: "change30", p_types: ["etb"], p_limit: 200, p_query: null })
    expect(r).toMatchObject({ view: "change30", type: "etb", total: 412, pricedOn: "2026-12-21" })
    expect(r.rows.map((x) => [x.name, x.image_url, x.msrp_usd])).toEqual([["ETB", "img", 49.99], ["ETB2", null, null]])
    // a deck is not a public type, so it gets no chip; chips follow the public type order
    expect(r.types).toEqual([{ type: "booster_box", n: 12 }, { type: "etb", n: 40 }])
  })
  it("an unknown view or type falls back to the default view over every public type; a failed type read drops only the chips", async () => {
    const calls: { fn: string; args: Record<string, unknown> }[] = []
    const db = {
      rpc: vi.fn(async (fn: string, args: Record<string, unknown>) => {
        calls.push({ fn, args })
        if (fn === "get_sealed_board_types") return { data: null, error: { message: "boom" } }
        return { data: [], error: null }
      }),
    }
    const r = await fetchSealedPublicBoard("magic", db, { view: "nope" as never, type: "deck" })
    expect(calls.find((c) => c.fn === "get_sealed_board_view")!.args).toMatchObject({ p_view: "spread", p_types: [...PUBLIC_PRODUCT_TYPES] })
    expect(r).toMatchObject({ ok: true, rows: [], total: 0, type: null })
    if (r.ok) expect(r.types).toBeUndefined()
  })
  it("a set page never asks for the game's type counts", async () => {
    const fns: string[] = []
    const db = { rpc: vi.fn(async (fn: string) => { fns.push(fn); return { data: [], error: null } }) }
    const r = await fetchSealedPublicBoard("pokemon", db, { view: "market", groupId: 123 })
    expect(r.ok).toBe(true)
    expect(fns).toEqual(["get_sealed_board_view"])
  })
  it("a type-count read that never answers costs the counts, not the board", async () => {
    vi.useFakeTimers()
    try {
      const db = { rpc: vi.fn((fn: string) => (fn === "get_sealed_board_types" ? new Promise(() => {}) : Promise.resolve({ data: [], error: null }))) }
      const p = fetchSealedPublicBoard("pokemon", db)
      await vi.advanceTimersByTimeAsync(4_100)
      const r = await p
      expect(r.ok).toBe(true)
      if (r.ok) expect(r.types).toBeUndefined()
    } finally {
      vi.useRealTimers()
    }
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
