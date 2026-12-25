import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { liveBidLine, normalizeLiveBids, readLiveBids, type LiveBid } from "@/lib/insights/auction-bids"

const rpc = vi.fn()
vi.mock("@/lib/supabase", () => ({ supabaseAdmin: { rpc: (...a: unknown[]) => rpc(...a) } }))

const AT = "2026-12-25T02:12:00.000Z"
const raw = (over: Record<string, unknown> = {}) => ({ auction_id: "luka", currency: "tickets", spots: 1, spots_filled: 1, bidders: 6, cut_line: 1375, read_at: AT, ...over })
const bid = (over: Partial<LiveBid> = {}): LiveBid => ({ auction_id: "luka", pays_with: "tickets", spots: 1, spots_filled: 1, bidders: 6, lowest_winning: 1375, read_at: AT, ...over })

describe("normalizeLiveBids", () => {
  it("cents become dollars for a Moment bid, tickets stay a count, no bid is null", () => {
    expect(normalizeLiveBids({ pending: 0, bids: [raw(), raw({ auction_id: "chase", currency: "moment_asp", spots: 100, spots_filled: 100, cut_line: 1824 }), raw({ auction_id: "new", spots_filled: 0, bidders: 0, cut_line: null })] })!.bids.map((b) => b.lowest_winning))
      .toEqual([1375, 18.24, null])
  })
  it("another shape is a failed read, and a row missing a number is dropped", () => {
    for (const bad of [null, [], {}, { bids: {} }]) expect(normalizeLiveBids(bad)).toBeNull()
    expect(normalizeLiveBids({ bids: [raw({ bidders: null }), raw({ spots: 0 }), raw({ currency: "points" }), null] })!.bids).toEqual([])
  })
})

describe("liveBidLine", () => {
  it("says the bid to beat only when every spot is taken", () => {
    expect(liveBidLine(bid())).toBe("Bid to beat: 1,375 tickets · 6 bidders · as of 6:12 PM PT")
    expect(liveBidLine(bid({ pays_with: "moments", spots: 100, spots_filled: 100, bidders: 178, lowest_winning: 18.24 }))).toBe("Bid to beat: $18.24 · 178 bidders for 100 spots · as of 6:12 PM PT")
    const part = liveBidLine(bid({ pays_with: "moments", spots: 10, spots_filled: 1, bidders: 1, lowest_winning: 5 }))
    expect(part).toBe("1 of 10 spots taken · 1 bidder · as of 6:12 PM PT")
    expect(part).not.toContain("$")
    expect(liveBidLine(bid({ spots_filled: 0, bidders: 0, lowest_winning: null }))).toBe("No bids yet · as of 6:12 PM PT")
  })
})

describe("readLiveBids", () => {
  const db = (answers: unknown[]) => { const f = vi.fn(async () => answers.shift() as { data: unknown; error: null }); return { rpc: f } }
  const ok = (pending: number, cut: number) => ({ data: { pending, bids: [raw({ cut_line: cut })] }, error: null })
  it("asks once, then reads until nothing is in flight", async () => {
    const d = db([ok(1, 1000), ok(1, 1000), ok(0, 1375)])
    expect((await readLiveBids(d as never)).bids[0].lowest_winning).toBe(1375)
    expect(d.rpc.mock.calls.map((c) => (c as unknown as [string, { p_ask: boolean }])[1].p_ask)).toEqual([true, false, false])
  })
  it("gives up waiting and hands back what is stored; a failed first read throws", async () => {
    expect((await readLiveBids(db([ok(1, 1000), ok(1, 1000)]) as never, 500)).bids[0].lowest_winning).toBe(1000)
    expect((await readLiveBids(db([ok(1, 1000), { data: null, error: { message: "timeout" } }]) as never)).bids[0].lowest_winning).toBe(1000)
    await expect(readLiveBids(db([{ data: null, error: { message: "timeout" } }]) as never)).rejects.toThrow("timeout")
  })
})

describe("GET /api/public/insights/trade-in-auction-bids", () => {
  beforeEach(() => { rpc.mockReset(); vi.spyOn(console, "error").mockImplementation(() => {}) })
  afterEach(() => vi.restoreAllMocks())
  it("answers rows with a short cache, and an error status when the read fails", async () => {
    const { GET } = await import("@/app/api/public/insights/trade-in-auction-bids/route")
    rpc.mockResolvedValueOnce({ data: { pending: 0, bids: [raw()] }, error: null })
    const good = await GET()
    expect(good.headers.get("cache-control")).toContain("s-maxage=30")
    expect((await good.json()).rows).toHaveLength(1)
    rpc.mockResolvedValueOnce({ data: null, error: { message: "canceling statement due to statement timeout" } })
    const bad = await GET()
    expect(bad.status).toBeGreaterThanOrEqual(500)
    expect(await bad.json()).not.toHaveProperty("rows")
  })
})
