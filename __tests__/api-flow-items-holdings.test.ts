import { describe, it, expect, beforeAll, beforeEach, vi } from "vitest"
import { makeReq } from "./cron-req-helper"

// /api/flow-items/holdings — MFL / BALLERZ wallet read (2026-11-28).
// Pinned: input validation; a failed chain read is an ERROR, never "holds nothing";
// a failed comparable-sales read keeps the holdings and says values are unavailable
// (priced: null), never a $0 total; a priced total counts only priced Players.

const readHoldings = vi.fn()
const readCompLadder = vi.fn()
const readClubLadder = vi.fn()
const readFreshPlayers = vi.fn()
let freshRows: unknown[] = []

vi.mock("@/lib/flow-items/holdings", () => ({ readHoldings: (...a: unknown[]) => readHoldings(...a) }))
vi.mock("@/lib/flow-items/read", async (orig) => {
  const actual = await orig<typeof import("@/lib/flow-items/read")>()
  return {
    ...actual,
    // readPlayerComps is the real wiring under test's control: all-sales rows double as the
    // non-fresh rows unless a test sets freshRows.
    readPlayerComps: async (...a: unknown[]) => {
      const r = await readCompLadder(...a)
      return r?.ok ? { ok: true, value: { all: r.value, fresh: freshRows, nonFresh: r.value } } : r
    },
    readFreshPlayers: (...a: unknown[]) => readFreshPlayers(...a),
    readClubLadder: (...a: unknown[]) => readClubLadder(...a),
  }
})

const url = "https://t/api/flow-items/holdings"
const W = "0x016d63f926372090"
const player = (id: string, overall: number | null, positions: string[] | null, read = true) => ({
  kind: "player", nft_id: id, read, name: "P", image_url: null, overall, positions, division: null,
  pack_template_id: null, template_id: null, set_id: null, traits: {},
})

describe("GET /api/flow-items/holdings", () => {
  let GET: (req: any) => Promise<Response>
  beforeAll(async () => {
    GET = (await import("@/app/api/flow-items/holdings/route")).GET as any
  })
  beforeEach(() => {
    readHoldings.mockReset()
    readCompLadder.mockReset()
    readClubLadder.mockReset()
    readFreshPlayers.mockReset()
    readFreshPlayers.mockResolvedValue({ ok: true, value: new Set<number>() })
    freshRows = []
  })

  it("a FRESH pull is priced from fresh-pull comparables (they sell 2–4× other Players, 11-29); a failed freshness read prices nothing, never as an old Player", async () => {
    readHoldings.mockResolvedValue({ wallet: W, counts: { player: 2 }, capped: false, unread: 0, items: [player("1", 81, ["CB"]), player("2", 81, ["CB"])] })
    readCompLadder.mockResolvedValue({ ok: true, value: [{ overall: 81, position_group: "DEF", sales: 4, median_usd: 29, p25_usd: 25, p75_usd: 35, last_sale_at: "2026-11-28", mean_usd: 31, p10_usd: 20, p90_usd: 40 }] })
    freshRows = [{ overall: 81, position_group: "DEF", sales: 5, median_usd: 90, p25_usd: 80, p75_usd: 110, last_sale_at: "2026-11-28", mean_usd: 95, p10_usd: 60, p90_usd: 150 }]
    readFreshPlayers.mockResolvedValue({ ok: true, value: new Set([2]) })
    const body = await (await GET(makeReq({ url: `${url}?collection=mfl&wallet=${W}`, method: "GET" }))).json()
    expect(readFreshPlayers).toHaveBeenCalledWith([1, 2])
    expect(body.values["1"]).toMatchObject({ p25_usd: 25, mean_usd: 31, fresh: false })
    expect(body.values["2"]).toMatchObject({ p25_usd: 80, mean_usd: 95, fresh: true })
    expect(body.priced).toEqual({ value_usd: 126, priced: 2, players: 2 })
    readFreshPlayers.mockResolvedValue({ ok: false, error: "down" })
    const bad = await (await GET(makeReq({ url: `${url}?collection=mfl&wallet=${W}`, method: "GET" }))).json()
    expect(bad.priced).toBeNull()
    expect(bad.ladder_error).toBeTruthy()
    expect(bad.values).toEqual({})
  })

  it.each([
    ["unknown collection", `?collection=topshot&wallet=${W}`],
    ["missing wallet", "?collection=mfl"],
    ["non-Flow wallet", "?collection=mfl&wallet=JkJA4yUBweFQdKAWNDhoFj8zHMZrQ1uZEYfjbkc3p8n"],
  ])("400s on %s before any chain read", async (_n, q) => {
    const res = await GET(makeReq({ url: url + q, method: "GET" }))
    expect(res.status).toBe(400)
    expect(readHoldings).not.toHaveBeenCalled()
  })

  it("a failed chain read is an error response, not an empty wallet", async () => {
    readHoldings.mockRejectedValue(new Error("script: HTTP 503"))
    const res = await GET(makeReq({ url: `${url}?collection=mfl&wallet=${W}`, method: "GET" }))
    expect(res.status).toBeGreaterThanOrEqual(500)
    const body = await res.json()
    expect(body.items).toBeUndefined()
    expect(body.counts).toBeUndefined()
  })

  it("estimates the squad from comparable AVERAGES (backtest: sums of medians understate), only for Players with ≥ 3 comparable sales", async () => {
    readHoldings.mockResolvedValue({ wallet: W, counts: { player: 3 }, capped: false, unread: 1, items: [player("1", 81, ["CB"]), player("2", 99, ["ST"]), player("3", null, null, false)] })
    readCompLadder.mockResolvedValue({ ok: true, value: [{ overall: 81, position_group: "DEF", sales: 4, median_usd: 29, p25_usd: 25, p75_usd: 35, last_sale_at: "2026-11-28", mean_usd: 31, p10_usd: 20, p90_usd: 40 }] })
    const body = await (await GET(makeReq({ url: `${url}?collection=mfl&wallet=${W}`, method: "GET" }))).json()
    expect(body.priced).toEqual({ value_usd: 31, priced: 1, players: 3 })
    expect(body.values["2"]).toBeNull()
    expect(body.values["3"]).toBeNull()
  })

  it("a failed comparable-sales read keeps the holdings and reports values unavailable, never $0", async () => {
    readHoldings.mockResolvedValue({ wallet: W, counts: { player: 1 }, capped: false, unread: 0, items: [player("1", 81, ["CB"])] })
    readCompLadder.mockResolvedValue({ ok: false, error: "timeout" })
    const body = await (await GET(makeReq({ url: `${url}?collection=mfl&wallet=${W}`, method: "GET" }))).json()
    expect(body.items).toHaveLength(1)
    expect(body.priced).toBeNull()
    expect(body.ladder_error).toBeTruthy()
  })

  it("?summary=1 returns counts and the priced total without the item list (dashboard tiles)", async () => {
    readHoldings.mockResolvedValue({ wallet: W, counts: { player: 1, club: 2 }, capped: false, unread: 0, items: [player("1", 81, ["CB"])] })
    readCompLadder.mockResolvedValue({ ok: true, value: [{ overall: 81, position_group: "DEF", sales: 4, median_usd: 29, p25_usd: 25, p75_usd: 35, last_sale_at: "2026-11-28", mean_usd: 31, p10_usd: 20, p90_usd: 40 }] })
    const body = await (await GET(makeReq({ url: `${url}?collection=mfl&wallet=${W}&summary=1`, method: "GET" }))).json()
    expect(body.items).toBeUndefined()
    expect(body.values).toBeUndefined()
    expect(body.counts).toEqual({ player: 1, club: 2 })
    expect(body.priced).toEqual({ value_usd: 31, priced: 1, players: 1 })
  })

  it("prices Clubs by division (typical at ≥ 20 sales), reads the club ladder only when a Club is held, and a failed read prices none", async () => {
    const club = (id: string, division: number | null) => ({ ...player(id, null, null), kind: "club", division })
    readCompLadder.mockResolvedValue({ ok: true, value: [] })
    readHoldings.mockResolvedValue({ wallet: W, counts: { club: 2 }, capped: false, unread: 0, items: [club("7", 9), club("8", 3)] })
    readClubLadder.mockResolvedValue({ ok: true, value: [{ division: 9, sales: 56, median_usd: 35, p25_usd: 35, p75_usd: 37, mean_usd: 37.2, last_sale_at: "x" }] })
    const body = await (await GET(makeReq({ url: `${url}?collection=mfl&wallet=${W}`, method: "GET" }))).json()
    expect(body.club_values["7"]).toMatchObject({ kind: "typical", median_usd: 35 })
    expect(body.club_values["8"]).toBeNull()
    // The Club figure is not folded into the Players' squad estimate.
    expect(body.priced).toEqual({ value_usd: 0, priced: 0, players: 0 })
    readClubLadder.mockResolvedValue({ ok: false, error: "down" })
    const bad = await (await GET(makeReq({ url: `${url}?collection=mfl&wallet=${W}`, method: "GET" }))).json()
    expect(bad.club_ladder_error).toBeTruthy()
    expect(bad.club_values).toEqual({})
    readClubLadder.mockClear()
    readHoldings.mockResolvedValue({ wallet: W, counts: { player: 1 }, capped: false, unread: 0, items: [player("1", 81, ["CB"])] })
    await GET(makeReq({ url: `${url}?collection=mfl&wallet=${W}`, method: "GET" }))
    expect(readClubLadder).not.toHaveBeenCalled()
  })
})
