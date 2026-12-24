import { describe, it, expect, vi } from "vitest"
import { renderToStaticMarkup } from "react-dom/server"
import { fetchAuctionResults, nameKey, overAskSummary, parseAuction, type AuctionResult } from "@/lib/insights/trade-in-auction-results"
import AuctionResultsPanel from "@/app/insights/trade-in-auctions/AuctionResultsPanel"

// 2026-12-24: "What winning took" on /insights/trade-in-auctions. The numbers below are the live ones read that morning.

const NOW = Date.parse("2026-12-24T16:00:00Z")
const auction = (over: Record<string, unknown> = {}, lot: Record<string, unknown> = {}) => ({
  auction_id: "luka", title: "Win the Luka Dončić Mythic Motion /25!", state: "settled", currency: "moment_asp", hidden: false,
  current_end_at: "2026-12-23T20:08:00Z", lots: [{ numSpots: "1", clearingPrice: "47722", rewardsPerSpot: "1", ...lot }],
  featured_prize: { editionId: "18468", distributionId: "0" }, ...over,
})

describe("parseAuction", () => {
  it("cents become dollars for a Moment auction; tickets stay a count and are never dollars", () => {
    expect(parseAuction(auction(), NOW)).toMatchObject({ lowest_winning_usd: 477.22, lowest_winning_tickets: null, winners: 1 })
    expect(parseAuction(auction({ currency: "tickets" }, { clearingPrice: "3005" }), NOW)).toMatchObject({ lowest_winning_usd: null, lowest_winning_tickets: 3005 })
  })
  it("leaves out anything that is not a finished, competitive auction with a winner", () => {
    for (const bad of [
      auction({ state: "open" }), auction({ state: "draft" }), auction({ hidden: true }), auction({ currency: "points" }),
      auction({ current_end_at: "2026-12-30T20:00:00Z" }), auction({ current_end_at: null }), auction({ lots: [] }), auction({ lots: null }),
      auction({}, { clearingPrice: undefined }), auction({}, { clearingPrice: "0" }), auction({}, { numSpots: "25000", clearingPrice: "1000" }),
      auction({ lots: [auction().lots[0], auction().lots[0]] }),
    ]) expect(parseAuction(bad, NOW)).toBeNull()
  })
  it("a 30-Moment prize is not priced as one of its Moments", () => {
    expect(parseAuction(auction({}, { rewardsPerSpot: "30" }), NOW)).toMatchObject({ per_winner: 30, atlas_edition_id: null, upgrade_player: null })
  })
})

type Answer = { data: unknown; error: { message: string } | null }
function db(answers: Record<string, Answer>) {
  return {
    from: (table: string) => {
      const q: Record<string, unknown> = { then: (ok: (a: Answer) => unknown) => Promise.resolve(answers[table] ?? { data: [], error: null }).then(ok) }
      for (const m of ["select", "eq", "in", "gt", "order", "limit"]) q[m] = () => q
      return q
    },
  }
}

describe("fetchAuctionResults", () => {
  const list = [auction(), auction({ auction_id: "up", title: "Karim López Origins /99 Upgrade", featured_prize: null }, { numSpots: "10", clearingPrice: "2100" })]
  it("joins the prize from Top Shot's id, and an upgrade auction to the player's Standard Origins (accents aside)", async () => {
    const r = await fetchAuctionResults(db({
      topshot_atlas_auctions: { data: list, error: null },
      topshot_atlas_edition_map: { data: [{ atlas_edition_id: "18468", external_id: "296:9701" }], error: null },
      editions: { data: [{ external_id: "299:1", player_name: "Karim Lopez" }, { external_id: "299:1::19", player_name: "Karim Lopez" }], error: null },
      badge_editions: { data: [{ external_id: "296:9701", low_ask: "350" }, { external_id: "299:1", low_ask: 26 }, { external_id: "299:1", low_ask: 24 }], error: null },
    }), NOW)
    expect(r.map((x) => [x.prize_external_id, x.prize_low_ask])).toEqual([["296:9701", 350], ["299:1", 24]])
    expect(r[0]).not.toHaveProperty("atlas_edition_id")
  })
  it("a failed list read throws (the page says so); a failed ask read leaves the ask unknown, never $0", async () => {
    await expect(fetchAuctionResults(db({ topshot_atlas_auctions: { data: null, error: { message: "timeout" } } }), NOW)).rejects.toThrow("timeout")
    const spy = vi.spyOn(console, "error").mockImplementation(() => {})
    const r = await fetchAuctionResults(db({
      topshot_atlas_auctions: { data: [auction()], error: null },
      topshot_atlas_edition_map: { data: [{ atlas_edition_id: "18468", external_id: "296:9701" }], error: null },
      badge_editions: { data: null, error: { message: "x" } },
    }), NOW)
    expect(r[0].prize_low_ask).toBeNull()
    spy.mockRestore()
  })
  it("two Standard editions for one name is unknown, not a guess", async () => {
    const r = await fetchAuctionResults(db({
      topshot_atlas_auctions: { data: [list[1]], error: null },
      editions: { data: [{ external_id: "299:1", player_name: "Karim López" }, { external_id: "299:2", player_name: "Karim Lopez" }], error: null },
    }), NOW)
    expect(r[0].prize_external_id).toBeNull()
  })
  it("name key", () => expect(nameKey("Ja'Kobi  Gillespie Jr.")).toBe("ja kobi gillespie jr"))
})

describe("AuctionResultsPanel", () => {
  const res = (i: number, over: Partial<AuctionResult> = {}): AuctionResult => ({
    auction_id: `a${i}`, title: `Auction ${i}`, ended_at: "2026-12-23T20:08:00Z", winners: 10, per_winner: 1,
    lowest_winning_usd: 146, lowest_winning_tickets: null, prize_external_id: "299:9563", prize_low_ask: 89.99, ...over,
  })
  it("states the comparison only over auctions that have both numbers", () => {
    const rows = [res(1), res(2, { lowest_winning_usd: 11, prize_low_ask: 12.5 }), res(3, { prize_low_ask: null }), res(4, { lowest_winning_usd: null, lowest_winning_tickets: 1588 })]
    expect(overAskSummary(rows)).toEqual({ over: 1, compared: 2 })
    const html = renderToStaticMarkup(<AuctionResultsPanel results={rows} />)
    expect(html).toContain("In 1 of the last 2 auctions for a single Moment")
    expect(html).toContain("1,588 tickets")
    expect(html).not.toContain("$1,588")
    expect(html).toContain("not cash")
  })
  it("no result renders nothing; no comparison makes no claim; the long tail sits behind a toggle", () => {
    expect(renderToStaticMarkup(<AuctionResultsPanel results={[]} />)).toBe("")
    expect(renderToStaticMarkup(<AuctionResultsPanel results={[res(1, { prize_low_ask: null })]} />)).not.toContain("lowest winning bid was more")
    const html = renderToStaticMarkup(<AuctionResultsPanel results={Array.from({ length: 9 }, (_, i) => res(i))} />)
    expect(html).toContain("Show 3 earlier auctions")
    expect(html.indexOf("Auction 6")).toBeGreaterThan(html.indexOf("<details"))
  })
})
