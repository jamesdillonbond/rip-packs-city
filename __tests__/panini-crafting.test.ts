import { describe, it, expect, vi, beforeEach } from "vitest"

/**
 * Panini crafting (2026-12-24): the runner's page reading, the payload, the measured points rate, what a burned card is
 * worth, and the public read. Held: the rate is measured, never assumed; no rate or no priced pack = no value; an
 * unpriced card is never called worth burning; a failed read is never "no events".
 */
// Real shapes, read from Panini's page 2026-12-24.
import { craftEventsIn, craftRow, utcIso } from "../scripts/panini-crafting.mjs"
import { burnBeatsSelling, burnValue, measuredPointsPerCard, parseCraftingPayload, toCraftingRead, type PaniniCraftCard } from "@/lib/panini/crafting"
import { normalizePaniniPackDrops } from "@/lib/panini/pack-drops"

const event = { burn_card_config_id: 552, cid: 4752, cname: "2023 Panini NFT NFL Draft Emoji", event_name: "2023 Panini NFT NFL Draft Emoji", craft_type: "craft_block_points", rarity: "Common", end_date: "2027-01-31 19:22:44", remaining_burnable_count: 1681, lifetime_supply: 8789, burn_count: 2708, total_burnable_count: 4389, status: "LIVE" }

describe("reading Panini's crafting page (scripts/panini-crafting.mjs)", () => {
  it("finds events wherever an answered query holds them", () => {
    expect(craftEventsIn({ a: { list: [{ x: 1 }, event] }, b: [event], c: null })).toHaveLength(2)
    expect(craftEventsIn({ packs: { data: [{ cid: 1 }] } })).toEqual([])
  })
  it("keeps Panini's counts, takes the points from the page, and drops a row that does not hold together", () => {
    expect(craftRow(event, { "2023 Panini NFT NFL Draft Emoji": "27050" })).toEqual({ cid: 4752, craft_type: "craft_block_points", name: "2023 Panini NFT NFL Draft Emoji", rarity: "Common", lifetime_supply: 8789, burn_count: 2708, remaining: 1681, burnable_total: 4389, ends_at: "2027-01-31T19:22:44.000Z", points_paid: 27050 })
    expect(craftRow(event)!.points_paid).toBeNull()
    expect(craftRow({ ...event, burn_count: null })).toBeNull()
    expect(craftRow({ ...event, status: "ENDED" })).toBeNull()
    expect(utcIso("soon")).toBeNull()
  })
})

describe("the payload and the measured rate", () => {
  const row = craftRow(event, { "2023 Panini NFT NFL Draft Emoji": "27050" })!
  it("keeps good rows and counts bad ones", () => {
    const { rows, rejected } = parseCraftingPayload({ rows: [row, row, { ...row, cid: 2, ends_at: "x" }, { ...row, cid: 3, remaining: -1 }, { ...row, cid: 4, points_paid: null }] })
    expect(rows.map((r) => [r.cid, r.points_paid])).toEqual([[4752, 27050], [4, null]])
    expect(rejected).toBe(3)
    expect(parseCraftingPayload(null)).toEqual({ rows: [], rejected: 0 })
  })
  it("measures 10 points a card from the four products read twice on 12-24", () => {
    const reads: [number, number, number, number][] = [[151264, 1311910, 151330, 1312570], [161604, 1614660, 161611, 1614730], [247954, 1811890, 248083, 1813180], [46347, 216950, 46361, 217090]]
    for (const [b0, p0, b1, p1] of reads) expect(measuredPointsPerCard({ burn_count: b0, points_paid: p0 }, { burn_count: b1, points_paid: p1 })).toBe(10)
  })
  it("measures nothing from no burn, a missing figure, a counter that fell, or two reads that do not divide", () => {
    const p = { burn_count: 10, points_paid: 100 }
    expect(measuredPointsPerCard(undefined, p)).toBeNull()
    expect(measuredPointsPerCard(p, p)).toBeNull()
    expect(measuredPointsPerCard(p, { burn_count: 12, points_paid: null })).toBeNull()
    expect(measuredPointsPerCard(p, { burn_count: 9, points_paid: 120 })).toBeNull()
    expect(measuredPointsPerCard(p, { burn_count: 13, points_paid: 120 })).toBeNull()
  })
  it("a pack's points price is Panini's blockpoints; 0 means it is not sold for points", () => {
    const pack = (id: number, blockpoints: unknown) => ({ pack_id: id, pack_name: `P${id}`, subpack_price: 0, blockpoints })
    expect(normalizePaniniPackDrops({ store: [pack(755, 100), pack(1060, 0), pack(3, undefined)] }).map((r) => r.price_points)).toEqual([100, null, null])
  })
})

const pack = (id: string, last: number | null, over = {}) => ({ pack_id: id, name: `Pack ${id}`, price_points: 100, remaining: 50, last_sale_usd: last, low_ask_usd: null, ...over })
const card = (fmv: number | null): PaniniCraftCard => ({ external_id: "x", player_name: null, set_name: null, parallel: null, mint_cap: 1, thumbnail_url: null, product_name: null, fmv_usd: fmv, low_ask_usd: 1, room: 9, owned: null })

describe("what a burned card is worth", () => {
  it("is its share of the best points pack still on sale, at that pack's last sale", () => {
    const v = burnValue({ points_per_card: 10, packs: [pack("a", 11), pack("b", 13), pack("c", 40, { remaining: 0 }), pack("d", null)] })!
    expect(v).toMatchObject({ perCard: 1.3, cardsPerPack: 10 })
    expect(v.pack.pack_id).toBe("b")
  })
  it("no measured rate, or no priced pack, is no value and no verdict", () => {
    expect(burnValue({ points_per_card: null, packs: [pack("a", 11)] })).toBeNull()
    expect(burnValue({ points_per_card: 10, packs: [pack("a", null)] })).toBeNull()
    expect(burnBeatsSelling(card(0.5), null)).toBe(false)
  })
  it("compares against FMV; an unpriced card is never called worth burning", () => {
    const v = burnValue({ points_per_card: 10, packs: [pack("b", 13)] })
    expect([card(1), card(1.3), card(2), card(null)].map((c) => burnBeatsSelling(c, v))).toEqual([true, false, false, false])
  })
  it("an answer that is not the read is a failure, never an empty list", () => {
    for (const bad of [null, {}, { events: [] }, { events: [{ cid: 1 }], packs: [] }]) expect(toCraftingRead(bad)).toBeNull()
    expect(toCraftingRead({ read_at: null, events: [], packs: [], mine: null })).toMatchObject({ read_at: null, events: [], mine: null })
  })
})

const db = vi.hoisted(() => ({ rpc: vi.fn() }))
vi.mock("@/lib/supabase", () => ({ supabaseAdmin: db }))
import { GET } from "@/app/api/panini-crafting/route"

describe("GET /api/panini-crafting", () => {
  const get = (qs = "") => GET({ nextUrl: new URL(`https://t/api/panini-crafting${qs}`) } as never)
  beforeEach(() => { db.rpc.mockReset() })
  it("asks for the username and keeps that answer out of the shared cache", async () => {
    db.rpc.mockResolvedValue({ data: { read_at: null, events: [], packs: [], mine: { copies: 0, cards: [] } }, error: null })
    const res = await get("?username=Bob")
    expect(db.rpc).toHaveBeenCalledWith("get_panini_crafting", { p_username: "bob" })
    expect(res.headers.get("cache-control")).toContain("private")
  })
  it("a malformed username is a 400 before any read; a failed read is a 5xx without events", async () => {
    expect((await get("?username=a%20b%3Bdrop")).status).toBe(400)
    expect(db.rpc).not.toHaveBeenCalled()
    db.rpc.mockResolvedValue({ data: null, error: { message: "boom", code: "57014" } })
    const res = await get()
    expect(res.status).toBeGreaterThanOrEqual(500)
    expect(await res.json()).not.toHaveProperty("events")
  })
})
