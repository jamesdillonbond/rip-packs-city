// @vitest-environment jsdom
import { describe, it, expect, afterEach, beforeEach, vi } from "vitest"
import { render, cleanup, screen, fireEvent, waitFor } from "@testing-library/react"

// /insights/trade-in-auctions (2026-12-11). The server rows render first; a player search, the sort tabs and the
// min-bid chips refetch the route; the wallet arm reads a wallet's Moments at their bid value. Honesty: a failed
// refetch clears the board and says so (never "no edition"); a missing ask renders "—" (never $0); an unindexed wallet
// reads as unindexed (never "holds nothing"); a wallet read that fails says so; Moments without a value are counted.

import TradeInAuctionsClient from "@/app/insights/trade-in-auctions/TradeInAuctionsClient"
import type { BidRow } from "@/lib/insights/trade-in-bid-board"

const row = (o: Partial<BidRow> = {}): BidRow => ({
  edition_id: "e1",
  external_id: "281:9321",
  player_name: "Darryn Peterson",
  team_name: "Utah Jazz",
  set_name: "Rookie Debut",
  printing: "Standard",
  tier: "COMMON",
  series: 9,
  circulation_count: 500,
  bid_value: 95,
  bid_sales: 41,
  last_sale_at: "2026-12-11T20:00:00Z",
  bid_at: "2026-12-12T00:40:00Z",
  low_ask: 80,
  bid_to_ask: 1.19,
  bid_minus_ask: 15,
  league: "NBA",
  ...o,
})

type Answer = { status: number; body: unknown }
let answers: Record<string, Answer>
let urls: string[]

beforeEach(() => {
  answers = {}
  urls = []
  window.history.replaceState(null, "", "/insights/trade-in-auctions")
  globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input)
    urls.push(url)
    const a = answers[url]
    if (!a) throw new Error(`unexpected fetch ${url}`)
    return { ok: a.status >= 200 && a.status < 300, status: a.status, json: async () => a.body } as Response
  }) as typeof fetch
})
afterEach(cleanup)

const API = "/api/public/insights/trade-in-auctions"

describe("TradeInAuctionsClient", () => {
  it("renders the server rows with the bid value, the multiple and the drill-down link; a missing ask is a dash, never $0", () => {
    render(
      <TradeInAuctionsClient
        initialRows={[row(), row({ edition_id: "e2", player_name: "Cooper Flagg", low_ask: null, bid_to_ask: null, bid_minus_ask: null })]}
        initialFetchedAt="2026-12-12T00:45:00Z"
      />,
    )
    expect(screen.getByText("Darryn Peterson")).toBeTruthy()
    expect(screen.getByText("1.19×")).toBeTruthy()
    expect(screen.getAllByText("$95.00").length).toBe(2)
    const link = screen.getByText("Darryn Peterson").closest("a")
    expect(link?.getAttribute("href")).toBe("/nba-top-shot/edition/281%3A9321")
    expect(screen.queryByText("$0.00")).toBeNull()
    expect(screen.getAllByText("—").length).toBeGreaterThanOrEqual(3)
    expect(screen.getByText(/Board read Dec 11/)).toBeTruthy()
  })

  it("a failed server read renders the banner and no data time, never 'no edition'", () => {
    render(<TradeInAuctionsClient initialRows={[]} initialFailed initialFetchedAt={null} />)
    expect(screen.getByText(/Couldn.t load this view just now/)).toBeTruthy()
    expect(screen.queryByText(/No edition with a bid value/)).toBeNull()
    expect(screen.getByText(/the read did not complete/)).toBeTruthy()
  })

  it("search, a sort tab and a min-bid chip refetch the route; a failed refetch clears the board and says so", async () => {
    answers[`${API}?sort=ratio&limit=200&min_bid=1&player=Flagg`] = { status: 200, body: { rows: [row({ player_name: "Cooper Flagg" })], meta: { fetched_at: "2026-12-12T01:00:00Z" } } }
    answers[`${API}?sort=bid&limit=200&min_bid=1&player=Flagg`] = { status: 200, body: { rows: [], meta: {} } }
    answers[`${API}?sort=bid&limit=200&min_bid=10&player=Flagg`] = { status: 503, body: { error: "x" } }
    render(<TradeInAuctionsClient initialRows={[row()]} initialFetchedAt="2026-12-12T00:45:00Z" />)
    fireEvent.change(screen.getByLabelText("Player"), { target: { value: "Flagg" } })
    fireEvent.click(screen.getByText("Find"))
    await waitFor(() => expect(screen.getByText("Cooper Flagg")).toBeTruthy())
    fireEvent.click(screen.getByText("Highest bid value"))
    await waitFor(() => expect(screen.getByText(/No Flagg edition with a bid value/)).toBeTruthy())
    fireEvent.click(screen.getByText("$10"))
    await waitFor(() => expect(screen.getByText(/Couldn.t load this view just now/)).toBeTruthy())
    expect(screen.queryByText("Cooper Flagg")).toBeNull()
  })

  it("the WNBA league chip refetches the WNBA slice and says what it is for; ?league= in the URL pre-selects it", async () => {
    answers[`${API}?sort=ratio&limit=200&min_bid=1&league=wnba`] = { status: 200, body: { rows: [row({ player_name: "Paige Bueckers", league: "WNBA" })], meta: {} } }
    render(<TradeInAuctionsClient initialRows={[row()]} initialFetchedAt="2026-12-12T00:45:00Z" />)
    fireEvent.click(screen.getByText("WNBA"))
    await waitFor(() => expect(screen.getByText("Paige Bueckers")).toBeTruthy())
    expect(screen.getByText(/WNBA Vault Pack trade-in auctions take WNBA Moments/)).toBeTruthy()
    cleanup()
    urls = []
    window.history.replaceState(null, "", "/insights/trade-in-auctions?league=wnba")
    render(<TradeInAuctionsClient initialRows={[row()]} initialFetchedAt="2026-12-12T00:45:00Z" />)
    await waitFor(() => expect(urls).toContain(`${API}?sort=ratio&limit=200&min_bid=1&league=wnba`))
  })

  it("the wallet arm: unindexed reads as unindexed; a failed read says so; a valued wallet shows totals, tiers and top editions", async () => {
    render(<TradeInAuctionsClient initialRows={[]} initialFetchedAt="2026-12-12T00:45:00Z" />)
    const input = screen.getByLabelText("Top Shot wallet address")
    answers[`${API}?wallet=0x1`] = { status: 200, body: { wallet: { wallet: "0x1", moments: 0, moments_with_value: 0, moments_not_yet_computed: 0, total_bid_value: 0, oldest_value_at: null, by_tier: [], top: [] } } }
    fireEvent.change(input, { target: { value: "0x1" } })
    fireEvent.click(screen.getByText("Value my Moments"))
    await waitFor(() => expect(screen.getByText(/hasn.t indexed any Top Shot Moments for 0x1/)).toBeTruthy())

    answers[`${API}?wallet=0x2`] = { status: 503, body: { error: "x" } }
    fireEvent.change(input, { target: { value: "0x2" } })
    fireEvent.click(screen.getByText("Value my Moments"))
    await waitFor(() => expect(screen.getByText(/Couldn.t read that wallet just now/)).toBeTruthy())

    answers[`${API}?wallet=0x3`] = {
      status: 200,
      body: {
        wallet: {
          wallet: "0x3", moments: 5, moments_with_value: 3, moments_not_yet_computed: 1, total_bid_value: 120.5,
          oldest_value_at: "2026-12-12T00:40:00Z",
          by_tier: [{ tier: "COMMON", moments: 5, with_value: 3, total: 120.5 }],
          top: [{ edition_key: "281:9321", player_name: "Darryn Peterson", set_name: "Rookie Debut", tier: "COMMON", series: 9, printing: "Standard", bid_value: 95, moments: 1, total: 95 }],
        },
      },
    }
    fireEvent.change(input, { target: { value: "0x3" } })
    fireEvent.click(screen.getByText("Value my Moments"))
    await waitFor(() => expect(screen.getAllByText("$121").length).toBe(2))
    expect(screen.getByText(/2 have no bid value \(1 not yet computed\)/)).toBeTruthy()
    expect(screen.getByText("common")).toBeTruthy()
    expect(screen.getByText("Darryn Peterson").closest("a")?.getAttribute("href")).toBe("/nba-top-shot/edition/281%3A9321")
  })

  it("?player= in the URL runs the search on mount; ?wallet= runs the wallet arm", async () => {
    window.history.replaceState(null, "", "/insights/trade-in-auctions?player=Peterson&wallet=0x9")
    answers[`${API}?sort=ratio&limit=200&min_bid=1&player=Peterson`] = { status: 200, body: { rows: [row()], meta: {} } }
    answers[`${API}?wallet=0x9`] = { status: 200, body: { wallet: { wallet: "0x9", moments: 0, moments_with_value: 0, moments_not_yet_computed: 0, total_bid_value: 0, oldest_value_at: null, by_tier: [], top: [] } } }
    render(<TradeInAuctionsClient initialRows={[]} initialFetchedAt="2026-12-12T00:45:00Z" />)
    await waitFor(() => expect(urls).toContain(`${API}?sort=ratio&limit=200&min_bid=1&player=Peterson`))
    await waitFor(() => expect(urls).toContain(`${API}?wallet=0x9`))
  })
})
