import { describe, it, expect } from "vitest"
import { renderToStaticMarkup } from "react-dom/server"
import { bidWith, fetchUpcomingAuctions, parseUpcoming, UPCOMING_SHOWN, type UpcomingAuction } from "@/lib/insights/trade-in-upcoming-auctions"
import UpcomingAuctionsPanel from "@/app/insights/trade-in-auctions/UpcomingAuctionsPanel"

// 2026-12-24: "Coming up" on /insights/trade-in-auctions. Titles, texts and times are Top Shot's own, read that day.

const NOW = Date.parse("2026-12-24T20:30:00Z")
const CHASE = "The top 100 bidders each win 2 Deck the Hoops Chase Packs: 5 Moments each, with Bernard King's Diamond Edition 1/1 inside. Bid with any NBA Common or Rare Moment. Packs arrive once the Christmas Day Moments are minted."
const row = (over: Record<string, unknown> = {}, lot: Record<string, unknown> = {}) => ({
  auction_id: "chase", title: "Deck the Hoops Chase Pack Auction", state: "draft", currency: "moment_asp", hidden: false,
  opens_at: "2026-12-25T17:00:00+00:00", current_end_at: "2026-12-30T20:00:00+00:00", last_seen_at: "2026-12-24T20:26:00+00:00",
  lots: [{ numSpots: "100", rewardsPerSpot: "2", prizeDescription: CHASE, ...lot }], featured_prize: null, ...over,
})

describe("parseUpcoming", () => {
  it("reads an announced auction", () => {
    expect(parseUpcoming(row(), NOW)).toMatchObject({
      opens_at: "2026-12-25T17:00:00.000Z", closes_at: "2026-12-30T20:00:00.000Z", winners: 100, per_winner: 2, pays_with: "moments", bid_with: "any NBA Common or Rare Moment",
    })
  })
  it("leaves out what Top Shot has not announced, what has opened, and what RPC has stopped seeing", () => {
    for (const bad of [
      { hidden: true }, { state: "open" }, { state: "cancelled" }, { state: "settled" }, { currency: "points" }, { title: "__probe__" }, { title: " " },
      { opens_at: null }, { opens_at: "2026-12-24T20:00:00Z" }, { last_seen_at: null }, { last_seen_at: "2026-12-24T17:00:00Z" },
    ]) expect(parseUpcoming(row(bad), NOW), JSON.stringify(bad)).toBeNull()
  })
  it("a Trade Ticket auction keeps its prize edition and drops the suffix; several lots say nothing about winners", () => {
    const t = parseUpcoming(row({ title: "Mojo /25: Kevin Durant: Trade Ticket Auction", currency: "tickets", featured_prize: { editionId: "18082" } }, { numSpots: "1", rewardsPerSpot: "1", prizeDescription: "Bid your trade tickets." }), NOW)
    expect(t).toMatchObject({ title: "Mojo /25: Kevin Durant", pays_with: "tickets", bid_with: null, atlas_edition_id: "18082" })
    expect(parseUpcoming(row({ lots: [row().lots[0], row().lots[0]] }), NOW)).toMatchObject({ winners: null, per_winner: null, bid_with: null })
  })
  it("the eligible Moments come from Top Shot's sentence, past the period in Jr.", () => {
    expect(bidWith("Win X. Bid with Jaron Pierre Jr.'s Series 2026-27 Rookie Debut Moments, any parallel; the top 10 bids win.")).toBe("Jaron Pierre Jr.'s Series 2026-27 Rookie Debut Moments, any parallel")
    expect(bidWith("Bid with Moments of Jaron Pierre Jr. from any set. The top bid wins.")).toBe("Moments of Jaron Pierre Jr. from any set")
    expect(bidWith("Bid your trade tickets.")).toBeNull()
    expect(bidWith(undefined)).toBeNull()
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

describe("fetchUpcomingAuctions", () => {
  it("throws on a failed read, and joins a single-Moment prize to its ask", async () => {
    await expect(fetchUpcomingAuctions(db({ topshot_atlas_auctions: { data: null, error: { message: "timeout" } } }), NOW)).rejects.toThrow("timeout")
    const r = await fetchUpcomingAuctions(db({
      topshot_atlas_auctions: { data: [row({ title: "Karim López Origins /99 Upgrade" }, { numSpots: "10", rewardsPerSpot: "1" }), row()], error: null },
      editions: { data: [{ external_id: "299:1", player_name: "Karim Lopez" }], error: null },
      badge_editions: { data: [{ external_id: "299:1", low_ask: 24 }], error: null },
    }), NOW)
    expect(r.map((x) => [x.prize_external_id, x.prize_low_ask])).toEqual([["299:1", 24], [null, null]])
    expect(r[0]).not.toHaveProperty("upgrade_player")
  })
})

describe("UpcomingAuctionsPanel", () => {
  const up = (i: number, over: Partial<UpcomingAuction> = {}): UpcomingAuction => ({
    auction_id: `a${i}`, title: `Auction ${i}`, opens_at: `2099-12-2${i % 10}T17:00:00.000Z`, closes_at: "2099-12-30T20:00:00.000Z", winners: 100, per_winner: 2,
    pays_with: "moments", bid_with: "any NBA Common or Rare Moment", prize_external_id: null, prize_low_ask: null, ...over,
  })
  it("states times in PT, what a bid uses and how many win; no ask is no claim", () => {
    const html = renderToStaticMarkup(<UpcomingAuctionsPanel auctions={[up(5), up(6, { pays_with: "tickets", bid_with: null, winners: 1, per_winner: 5 })]} />)
    expect(html).toContain("9:00 AM PT")
    expect(html).toContain("Bid with any NBA Common or Rare Moment · 100 winners, 2 each")
    expect(html).toContain("Bid with Trade Tickets · 1 winner")
    expect(html).not.toContain("$")
    expect(html).not.toContain("<details")
    expect(html).toContain("can change or cancel")
  })
  it("the later ones sit behind the toggle, and an empty list claims nothing", () => {
    const html = renderToStaticMarkup(<UpcomingAuctionsPanel auctions={[0, 1, 2, 3, 4, 5].map((i) => up(i))} />)
    expect(html).toContain(`Show ${6 - UPCOMING_SHOWN} more auctions`)
    expect(renderToStaticMarkup(<UpcomingAuctionsPanel auctions={[]} />)).toBe("")
  })
})
