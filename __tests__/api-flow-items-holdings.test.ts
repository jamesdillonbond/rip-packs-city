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
const readMflSquadRank = vi.fn()
const readMflWalletPulls = vi.fn()
const readMflWalletListings = vi.fn()
const readBallerzFacets = vi.fn()
const readBallerRarity = vi.fn()
const readStreetballRecord = vi.fn()
let freshRows: unknown[] = []
let freshByAge: unknown[] = []

const readSquadValueDays = vi.fn(async (..._a: unknown[]): Promise<unknown> => ({ ok: true, value: [] }))
vi.mock("@/lib/flow-items/mfl-squad-value", async (orig) => ({ ...(await orig<typeof import("@/lib/flow-items/mfl-squad-value")>()), readSquadValueDays: (...a: unknown[]) => readSquadValueDays(...a) }))
const readMflItemChanges = vi.fn(async (..._a: unknown[]): Promise<unknown> => ({ ok: true, value: { players_changed: 0 } }))
vi.mock("@/lib/flow-items/mfl-changes", () => ({ readMflItemChanges: (...a: unknown[]) => readMflItemChanges(...a) }))
vi.mock("@/lib/flow-items/holdings", () => ({ readHoldings: (...a: unknown[]) => readHoldings(...a) }))
vi.mock("@/lib/flow-items/read", async (orig) => {
  const actual = await orig<typeof import("@/lib/flow-items/read")>()
  return {
    ...actual,
    // readPlayerComps is the real wiring under test's control: all-sales rows double as the
    // non-fresh rows unless a test sets freshRows.
    readPlayerComps: async (...a: unknown[]) => {
      const r = await readCompLadder(...a)
      return r?.ok ? { ok: true, value: { all: r.value, fresh: freshRows, nonFresh: r.value, freshByAge } } : r
    },
    readFreshPlayers: (...a: unknown[]) => readFreshPlayers(...a),
    readClubLadder: (...a: unknown[]) => readClubLadder(...a),
    readMflSquadRank: (...a: unknown[]) => readMflSquadRank(...a),
    readMflWalletPulls: (...a: unknown[]) => readMflWalletPulls(...a),
    readMflWalletListings: (...a: unknown[]) => readMflWalletListings(...a),
    readBallerzFacets: (...a: unknown[]) => readBallerzFacets(...a),
    readBallerRarity: (...a: unknown[]) => readBallerRarity(...a),
  }
})
vi.mock("@/lib/flow-items/streetball", async (orig) => {
  const actual = await orig<typeof import("@/lib/flow-items/streetball")>()
  return { ...actual, readStreetballRecord: (...a: unknown[]) => readStreetballRecord(...a), readStreetballSummary: () => streetballSummary() }
})
const streetballSummary = vi.fn(async (): Promise<unknown> => ({ ok: false, error: "no chain in tests" }))
const readCourtSquad = vi.fn(async (..._a: unknown[]): Promise<unknown> => ({ ok: true, value: null }))
vi.mock("@/lib/flow-items/streetball-sides", async (orig) => ({ ...(await orig<typeof import("@/lib/flow-items/streetball-sides")>()), readCourtSquad: (...a: unknown[]) => readCourtSquad(...a) }))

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
    freshByAge = []
    readMflSquadRank.mockReset()
    readMflSquadRank.mockResolvedValue({ ok: true, value: { rank: null, of: null, countedAt: null } })
    readMflWalletPulls.mockReset()
    readMflWalletPulls.mockResolvedValue({ ok: false, error: "not stubbed" })
    readMflWalletListings.mockReset()
    readMflWalletListings.mockResolvedValue({ ok: false, error: "not stubbed" })
  })

  it("age at mint (12-06): a fresh pull with the trait is priced from its rating × age bucket, and the squad total sums THAT mean; without the trait, rating × position", async () => {
    const young = { ...player("1", 81, ["CB"]), traits: { ageAtMint: "19" } }
    readHoldings.mockResolvedValue({ wallet: W, counts: { player: 2 }, capped: false, unread: 0, items: [young, player("2", 81, ["CB"])] })
    readCompLadder.mockResolvedValue({ ok: true, value: [] })
    freshRows = [{ overall: 81, position_group: "DEF", sales: 5, median_usd: 90, p25_usd: 80, p75_usd: 110, last_sale_at: "x", mean_usd: 95, p10_usd: 60, p90_usd: 150 }]
    freshByAge = [{ overall: 81, age_band: 2, sales: 9, median_usd: 200, p25_usd: 180, p75_usd: 240, last_sale_at: "x", mean_usd: 210, p10_usd: 150, p90_usd: 300 }]
    readFreshPlayers.mockResolvedValue({ ok: true, value: new Set([1, 2]) })
    const body = await (await GET(makeReq({ url: `${url}?collection=mfl&wallet=${W}`, method: "GET" }))).json()
    expect(body.values["1"]).toMatchObject({ basis: "rating_and_age", p25_usd: 180, mean_usd: 210 })
    expect(body.values["2"]).toMatchObject({ basis: "rating_and_position", p25_usd: 80, mean_usd: 95 })
    expect(body.priced).toEqual({ value_usd: 305, priced: 2, players: 2 })
  })

  it("pulls (12-11): the wallet's Pack openings over 90 days; a failed read is null (never 'opened 0'); not read for the summary or BALLERZ", async () => {
    const h = { wallet: W, counts: { player: 1 }, capped: false, unread: 0, items: [player("1", 81, ["CB"])] }
    readCompLadder.mockResolvedValue({ ok: true, value: [] })
    readHoldings.mockResolvedValue(h)
    const get = async (q = "") => (await GET(makeReq({ url: `${url}?collection=mfl&wallet=${W}${q}`, method: "GET" }))).json()
    const value = { days: 90, opened: 3, byPack: [], playersDelivered: 3, rated: 3, best: [] }
    readMflWalletPulls.mockResolvedValue({ ok: true, value })
    expect((await get()).pulls).toEqual(value)
    expect(readMflWalletPulls).toHaveBeenCalledWith(W, 90)
    readMflWalletPulls.mockResolvedValue({ ok: false, error: "timeout" })
    expect((await get()).pulls).toBeNull()
    readMflWalletPulls.mockClear()
    expect((await get("&summary=1")).pulls).toBeUndefined()
    expect(readMflWalletPulls).not.toHaveBeenCalled()
  })

  it("listed (12-11): three states from the listings census — ok with rows, stale (null) and unavailable (failed); never for the summary", async () => {
    const h = { wallet: W, counts: { player: 1 }, capped: false, unread: 0, items: [player("1", 81, ["CB"])] }
    readCompLadder.mockResolvedValue({ ok: true, value: [] })
    readHoldings.mockResolvedValue(h)
    const get = async (q = "") => (await GET(makeReq({ url: `${url}?collection=mfl&wallet=${W}${q}`, method: "GET" }))).json()
    const value = { walkFinishedAt: "2026-12-12T00:40:38Z", listings: [{ listing_id: 1, player_id: 1, name: "A", overall: 81, positions: ["CB"], age: 24, price_usd: 30, listed_at: null }] }
    readMflWalletListings.mockResolvedValue({ ok: true, value })
    expect((await get()).listed).toEqual({ state: "ok", ...value })
    expect(readMflWalletListings).toHaveBeenCalledWith(W)
    readMflWalletListings.mockResolvedValue({ ok: true, value: null })
    expect((await get()).listed).toEqual({ state: "stale" })
    readMflWalletListings.mockResolvedValue({ ok: false, error: "timeout" })
    expect((await get()).listed).toEqual({ state: "unavailable" })
    readMflWalletListings.mockClear()
    expect((await get("&summary=1")).listed).toBeUndefined()
    expect(readMflWalletListings).not.toHaveBeenCalled()
  })

  it("squad rank (12-06): asked with the Player count just read; a failed read, an unranked wallet or no census states NO rank — never #1", async () => {
    const h = { wallet: W, counts: { player: 2 }, capped: false, unread: 0, items: [player("1", 81, ["CB"]), player("2", 81, ["CB"])] }
    readCompLadder.mockResolvedValue({ ok: true, value: [] })
    const get = async (q = "") => (await GET(makeReq({ url: `${url}?collection=mfl&wallet=${W}${q}`, method: "GET" }))).json()
    readHoldings.mockResolvedValue(h)
    readMflSquadRank.mockResolvedValue({ ok: true, value: { rank: 2848, of: 4343, countedAt: "2026-12-06T20:49:10Z" } })
    expect((await get()).squad_rank).toEqual({ rank: 2848, of: 4343, counted_at: "2026-12-06T20:49:10Z" })
    expect(readMflSquadRank).toHaveBeenCalledWith(W, 2)
    readMflSquadRank.mockResolvedValue({ ok: false, error: "timeout" })
    expect((await get()).squad_rank).toBeNull()
    readMflSquadRank.mockResolvedValue({ ok: true, value: { rank: null, of: 4342, countedAt: "2026-12-06T20:49:10Z" } })
    expect((await get()).squad_rank).toBeNull()
    // no Players, or the dashboard summary: not asked at all
    readMflSquadRank.mockClear()
    await get("&summary=1")
    readHoldings.mockResolvedValue({ ...h, counts: { club: 1 }, items: [] })
    expect((await get()).squad_rank).toBeNull()
    expect(readMflSquadRank).not.toHaveBeenCalled()
  })

  it("squad value by day: the recorded days, or null when that read failed, never an empty history", async () => {
    readHoldings.mockResolvedValue({ wallet: W, counts: { player: 1 }, capped: false, unread: 0, items: [player("1", 81, ["CB"])] })
    readCompLadder.mockResolvedValue({ ok: true, value: [] })
    const get = async (q = "") => (await GET(makeReq({ url: `${url}?collection=mfl&wallet=${W}${q}`, method: "GET" }))).json()
    const days = [{ day: "2026-12-24", value_usd: 5, players: 1, priced: 1 }]
    readSquadValueDays.mockResolvedValueOnce({ ok: true, value: days })
    expect((await get()).squad_value).toEqual({ days, since: "2026-12-24" })
    expect(readSquadValueDays).toHaveBeenLastCalledWith(W)
    readSquadValueDays.mockResolvedValueOnce({ ok: false, error: "timeout" })
    expect((await get()).squad_value).toEqual({ days: null, since: "2026-12-24" })
    expect((await get("&summary=1")).squad_value).toBeUndefined()
    // 2026-12-24: changes this week, read for the items just found; a failed read is null, never "nothing changed"
    expect((await get()).changes).toEqual({ players_changed: 0 })
    readMflItemChanges.mockResolvedValue({ ok: false, error: "x" })
    expect((await get()).changes).toBeNull()
    expect((await get("&summary=1")).changes).toBeUndefined()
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
    // 2026-12-24: the tile's week. Null with one recorded day or a failed read; a change once a day a week back exists.
    expect(body.squad_week).toBeNull()
    const day = (ago: number, value_usd: number) => ({ day: new Date(Date.now() - ago * 86_400_000).toISOString().slice(0, 10), value_usd, players: 1, priced: 1 })
    const week = async () => (await (await GET(makeReq({ url: `${url}?collection=mfl&wallet=${W}&summary=1`, method: "GET" }))).json()).squad_week
    readSquadValueDays.mockResolvedValueOnce({ ok: true, value: [day(0, 40), day(7, 30)] })
    expect(await week()).toMatchObject({ change_usd: 10 })
    readSquadValueDays.mockResolvedValueOnce({ ok: false, error: "x" })
    expect(await week()).toBeNull()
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

// 2026-12-11: a BALLERZ binder answer carries rarity by template and the wallet's Streetball record.
describe("GET /api/flow-items/holdings — BALLERZ rarity and Streetball", () => {
  let GET: (req: any) => Promise<Response>
  const baller = (id: string, tpl: number) => ({ kind: "baller", nft_id: id, read: true, name: `Baller ${id}`, image_url: null, overall: null, positions: null, division: null, pack_template_id: null, template_id: tpl, set_id: 2, traits: {} })
  beforeAll(async () => {
    GET = (await import("@/app/api/flow-items/holdings/route")).GET as any
  })
  beforeEach(() => {
    readHoldings.mockReset().mockResolvedValue({ wallet: W, counts: { baller: 2 }, capped: false, unread: 0, items: [baller("384", 1741), baller("385", 1742)] })
    readBallerzFacets.mockReset().mockResolvedValue({ ok: true, value: { total: 9902, teams: [{ team: "Seattle Scream", n: 242 }], bodies: [], roles: [] } })
    readBallerRarity.mockReset().mockResolvedValue({ ok: true, value: new Map([[1741, { rank: 812, score: 412.5 }]]) })
    readStreetballRecord.mockReset()
  })

  it("rarity is keyed by template id; a played record is summed across the wallet and its linked wallet", async () => {
    readStreetballRecord.mockResolvedValue([
      { player: W, pickup: null, horse: null, shootout: null, rumbleTitles: 0 },
      { player: "0x2d03fb6a06690a82", pickup: { wins: 10, losses: 6, pointsFor: 158, pointsAgainst: 141, streak: -1 }, horse: { wins: 5, losses: 2 }, shootout: { racks: 45, points: 628, best: 21 }, rumbleTitles: 1 },
    ])
    const body = await (await GET(makeReq({ url: `${url}?collection=ballerz&wallet=${W}`, method: "GET" }))).json()
    expect(readBallerRarity).toHaveBeenCalledWith([1741, 1742])
    expect(body.rarity).toEqual({ "1741": { rank: 812, score: 412.5 } })
    expect(body.streetball).toMatchObject({ played: true, players: ["0x2d03fb6a06690a82"], record: { pickup: { wins: 10, losses: 6 }, rumbleTitles: 1 } })
  })

  it("a failed chain read or a failed rarity read is null, never a 0-0 record or an empty rarity map", async () => {
    readStreetballRecord.mockRejectedValue(new Error("flow down"))
    readBallerRarity.mockResolvedValue({ ok: false, error: "timeout" })
    const body = await (await GET(makeReq({ url: `${url}?collection=ballerz&wallet=${W}`, method: "GET" }))).json()
    expect(body.streetball).toBeNull()
    expect(body.rarity).toBeNull()
    expect(body.items).toHaveLength(2)
  })

  it("its best squad against the one on the court: none when nobody waits, the read failed, or the wallet's own Ballerz wait", async () => {
    readStreetballRecord.mockResolvedValue([])
    streetballSummary.mockResolvedValue({ ok: true, value: { pickupSalaryCap: 21, pickupWaiting: [] } })
    const skills = { team: "A", role: "Player", shooting: 80, playmaking: 80, defense: 80, dunks: 80 }
    readHoldings.mockResolvedValue({ wallet: W, counts: { baller: 3 }, capped: false, unread: 0, items: [1, 2, 3].map((i) => ({ ...baller(String(i), i), traits: { ...skills, team: `T${i}` } })) })
    const rival = (first: number) => ({ ok: true, value: [first, 91, 92].map((nftId) => ({ nftId, sneaker: null, baller: { ...skills, team: `R${nftId}`, template_id: nftId + 500, baller_number: nftId } })) })
    const court = async () => (await (await GET(makeReq({ url: `${url}?collection=ballerz&wallet=${W}`, method: "GET" }))).json()).court
    readCourtSquad.mockResolvedValue(rival(90))
    expect(await court()).toMatchObject({ tried: 1, chance: expect.closeTo(0.5, 5), rival: [{ name: "Baller #90", templateId: 590 }, {}, {}] })
    readCourtSquad.mockResolvedValue(rival(2))
    expect(await court()).toBeNull()
    for (const r of [{ ok: true, value: null }, { ok: false, error: "x" }]) { readCourtSquad.mockResolvedValue(r); expect(await court()).toBeNull() }
  })

  it("a wallet that never played reads as played:false with no record", async () => {
    readStreetballRecord.mockResolvedValue([{ player: W, pickup: null, horse: null, shootout: null, rumbleTitles: 0 }])
    const body = await (await GET(makeReq({ url: `${url}?collection=ballerz&wallet=${W}`, method: "GET" }))).json()
    expect(body.streetball).toEqual({ played: false, record: null, players: [] })
  })

  it("the summary read (dashboard tiles) asks the chain for no Streetball record", async () => {
    await GET(makeReq({ url: `${url}?collection=ballerz&wallet=${W}&summary=1`, method: "GET" }))
    expect(readStreetballRecord).not.toHaveBeenCalled()
  })
})
