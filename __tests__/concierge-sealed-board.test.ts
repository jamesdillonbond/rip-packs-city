import { describe, it, expect, vi, beforeEach } from "vitest"

const state: {
  public: boolean
  status: unknown
  boards: Record<string, unknown>
  lastOpts?: unknown
} = { public: true, status: null, boards: {} }

vi.mock("@/lib/sealed/public-board", () => ({
  isSealedBoardPublic: () => state.public,
  fetchSealedLaunchStatus: async () => state.status,
  fetchSealedPublicBoard: async (game: string, _db: unknown, opts: unknown) => { state.lastOpts = opts; return state.boards[game] ?? { ok: false, game } },
  PRODUCT_TYPE_LABEL: { booster_box: "Booster box", etb: "Elite Trainer Box" },
}))

import { parseSealedGame, pickSealedRows, readSealedForConcierge } from "@/lib/concierge/sealed-board"

const row = (name: string, market: number, spread: number | null, c30: number | null = null) => ({
  product_id: name, game: "lorcana", set: "Set", name, product_type: "booster_box", image_url: null,
  tcgplayer_url: `https://www.tcgplayer.com/product/${name}`, msrp_usd: spread == null ? null : 100, market_usd: market,
  priced_on: "2026-12-20", spread_pct: spread, change_7d_pct: null, change_30d_pct: c30,
  released_on: "2025-01-01", preorder: false,
})

const LORCANA_ROWS = [row("A", 300, 200, -5), row("B", 90, -10, 12), row("C", 5000, null, 1), row("D", 150, 50, null)]

const cov = (share: number) => ({ core: 10, verified: Math.round(share * 10), share, meetsBar: share >= 0.75 })

beforeEach(() => {
  state.public = true
  state.status = {
    ok: true,
    launched: ["lorcana", "magic"],
    byGame: { pokemon: cov(0.63), pokemon_jp: cov(0), one_piece: cov(0.5), riftbound: cov(0.5), lorcana: cov(0.8), magic: cov(0.84) },
  }
  state.boards = {
    lorcana: { ok: true, game: "lorcana", pricedOn: "2026-12-20", rows: LORCANA_ROWS },
    magic: { ok: true, game: "magic", pricedOn: "2026-12-20", rows: [row("M", 200, 10)] },
  }
})

describe("parseSealedGame", () => {
  it("reads the games people name", () => {
    expect(parseSealedGame("Pokémon")).toBe("pokemon")
    expect(parseSealedGame("japanese pokemon")).toBe("pokemon_jp")
    expect(parseSealedGame("One Piece")).toBe("one_piece")
    expect(parseSealedGame("MTG")).toBe("magic")
    expect(parseSealedGame("lorcana")).toBe("lorcana")
    expect(parseSealedGame("yugioh")).toBeNull()
    expect(parseSealedGame(undefined)).toBeNull()
  })
})

describe("pickSealedRows", () => {
  const rows = LORCANA_ROWS
  it("above_msrp keeps only products above their launch price, furthest first", () => {
    expect(pickSealedRows(rows, "above_msrp").map((r) => r.name)).toEqual(["A", "D"])
  })
  it("below_msrp keeps only products below it, deepest first", () => {
    expect(pickSealedRows(rows, "below_msrp").map((r) => r.name)).toEqual(["B"])
  })
  it("most_valuable includes products with no launch price", () => {
    expect(pickSealedRows(rows, "most_valuable").map((r) => r.name)).toEqual(["C", "A", "D", "B"])
  })
  it("moving ranks by the size of the 30-day move and skips products with no read that far back", () => {
    expect(pickSealedRows(rows, "moving").map((r) => r.name)).toEqual(["B", "A", "C"])
  })
  it("moved_this_week (2026-12-21) keeps 5%+ weekly moves either way, biggest first", () => {
    const w = [{ ...row("P", 50, null), change_7d_pct: 8 }, { ...row("Q", 50, null), change_7d_pct: -20 }, { ...row("R", 50, null), change_7d_pct: 3 }, row("S", 50, null)]
    expect(pickSealedRows(w, "moved_this_week").map((r) => r.name)).toEqual(["Q", "P"])
  })
})

describe("readSealedForConcierge", () => {
  it("refuses while the board is not public", async () => {
    state.public = false
    const out = JSON.parse(await readSealedForConcierge({}, { limit: 10 }))
    expect(out.status).toBe("unavailable")
    expect(out.boards).toBeUndefined()
  })

  it("refuses a game below the launch bar WITH the reason, never an empty list", async () => {
    const out = JSON.parse(await readSealedForConcierge({}, { game: "Pokemon", limit: 10 }))
    expect(out.status).toBe("not_on_board")
    expect(out.message).toMatch(/75%/)
    expect(out.message).toMatch(/63%/)
    expect(out.rows).toBeUndefined()
    expect(out.boards).toBeUndefined()
  })

  it("a failed launch-status read is an error, not an empty board", async () => {
    state.status = { ok: false }
    const out = JSON.parse(await readSealedForConcierge({}, { game: "lorcana", limit: 10 }))
    expect(out.status).toBe("error")
  })

  it("a failed board read is an error, not an empty board", async () => {
    state.boards.lorcana = { ok: false, game: "lorcana" }
    const out = JSON.parse(await readSealedForConcierge({}, { game: "lorcana", limit: 10 }))
    expect(out.status).toBe("error")
  })

  it("a product lookup reaches the board read as a cleaned search, on the matching view", async () => {
    await readSealedForConcierge({}, { game: "Lorcana", list: "most_valuable", limit: 5, query: "  Fabled  booster " })
    expect(state.lastOpts).toMatchObject({ view: "market", query: "Fabled booster" })
  })

  it("returns one game's list with the page link and the reading rules", async () => {
    const out = JSON.parse(await readSealedForConcierge({}, { game: "Lorcana", list: "below_msrp", limit: 10 }))
    expect(out.status).toBe("ok")
    expect(out.boards).toHaveLength(1)
    expect(out.boards[0].page_url).toBe("/sealed?game=lorcana&sort=below")
    expect(out.boards[0].rows.map((r: { product: string }) => r.product)).toEqual(["B"])
    expect(out.how_to_read).toMatch(/TCGplayer market price/)
  })

  it("with no game, reads every game on the board, capped per game", async () => {
    const out = JSON.parse(await readSealedForConcierge({}, { limit: 20 }))
    expect(out.boards.map((b: { game: string }) => b.game)).toEqual(["Lorcana", "Magic"])
    expect(out.games_on_board).toEqual(["Lorcana", "Magic"])
  })

  it("asks which game when the name is not one it knows", async () => {
    const out = JSON.parse(await readSealedForConcierge({}, { game: "yugioh", limit: 10 }))
    expect(out.status).toBe("unknown_game")
  })
})

describe("topAboveMsrp (the /sealed share card)", () => {
  it("takes the products furthest above launch price across games, skipping those at or below it or with none", async () => {
    const { topAboveMsrp } = await import("@/lib/sealed/public-board-shape")
    const top = topAboveMsrp([
      { game: "lorcana", rows: LORCANA_ROWS },
      { game: "magic", rows: [row("M", 200, 300), row("N", 50, 0)] },
    ])
    expect(top.map((t) => `${t.game}:${t.row.name}`)).toEqual(["magic:M", "lorcana:A", "lorcana:D"])
  })
})
