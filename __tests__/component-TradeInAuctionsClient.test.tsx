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

  // 2026-12-18: Top Shot's OWN values for the auction open now — on eligible board rows and in the wallet arm.
  it("a board row eligible in an open auction shows Top Shot's value with its cents under RPC's estimate; other rows show none", () => {
    render(
      <TradeInAuctionsClient
        initialRows={[row({ official_value: 952.5, official_auction: "Trade in: Earn a Moment" }), row({ edition_id: "e2", player_name: "Cooper Flagg" }), row({ edition_id: "e3", player_name: "Zero Value", official_value: 0 })]}
        initialFetchedAt="2026-12-12T00:45:00Z"
      />,
    )
    const marks = screen.getAllByTestId("official-value")
    expect(marks).toHaveLength(1)
    expect(marks[0].textContent).toBe("Top Shot: $952.50")
    expect(marks[0].getAttribute("title")).toContain("Trade in: Earn a Moment")
    expect(marks[0].closest("tr")?.textContent).toContain("Darryn Peterson")
    expect(marks[0].closest("td")?.textContent).toContain("$95.00")
  })

  const WALLET = (addr: string) => ({
    wallet: addr, moments: 5, moments_with_value: 3, moments_not_yet_computed: 1, total_bid_value: 120.5, oldest_value_at: "2026-12-12T00:40:00Z",
    by_tier: [{ tier: "COMMON", moments: 5, with_value: 3, total: 120.5 }],
    top: [{ edition_key: "281:9321", player_name: "Darryn Peterson", set_name: "Rookie Debut", tier: "COMMON", series: 9, printing: "Standard", bid_value: 95, moments: 1, total: 95 }],
  })
  const OPEN_AUCTION = (over: Record<string, unknown> = {}) => ({
    auction_id: "a1", title: "Trade in: Earn a Tatum Moment", closes_at: "2026-12-21T20:00:00Z", values_read_at: "2026-12-18T13:00:00Z",
    eligible_moments: 4, eligible_editions: 2, total_official_value: 1934.5,
    top: [
      { edition_key: "90:3169", player_name: "Jayson Tatum", set_name: "Metallic Gold LE", printing: "Standard", tier: "RARE", official_value: 1756, moments: 1, total: 1756 },
      { edition_key: "26:690::3", player_name: "Jayson Tatum", set_name: "Base Set", printing: "Vortex", tier: "COMMON", official_value: 59.5, moments: 3, total: 178.5 },
    ],
    ...over,
  })
  async function valueWallet(addr: string, open: unknown) {
    answers[`${API}?wallet=${addr}`] = { status: 200, body: open === undefined ? { wallet: WALLET(addr) } : { wallet: WALLET(addr), open_auctions: open } }
    fireEvent.change(screen.getByLabelText("Top Shot wallet address"), { target: { value: addr } })
    fireEvent.click(screen.getByText("Value my Moments"))
    await waitFor(() => expect(urls).toContain(`${API}?wallet=${addr}`))
    await waitFor(() => expect(screen.getAllByText("$121").length).toBe(2))
  }

  it("the wallet arm totals the wallet's eligible Moments at Top Shot's values, with the editions collapsed", async () => {
    render(<TradeInAuctionsClient initialRows={[]} initialFetchedAt="2026-12-12T00:45:00Z" />)
    await valueWallet("0xa1", { ok: true, wallet_has_moments: true, auctions: [OPEN_AUCTION()] })
    const block = screen.getByTestId("open-auction-wallet")
    expect(block.textContent).toContain("Trade in: Earn a Tatum Moment")
    expect(block.textContent).toContain("$1,934.50 at Top Shot's own bid values across 4 indexed Moments in 2 eligible editions.")
    // 2026-12-18: the footnote states Top Shot's published rule, and that RPC makes no listing check.
    expect(block.textContent).toContain("Eligibility is by edition. Per Top Shot's auction rules, a locked Moment can be bid if its edition qualifies, and a Moment listed for sale has to be delisted first. RPC does not check listings. Data from NBA Top Shot.")
    expect(block.textContent).toContain("Closes Dec 21, 12:00 PM PT.")
    expect(block.textContent).toContain("Data from NBA Top Shot")
    const details = block.querySelector("details")
    expect(details?.hasAttribute("open")).toBe(false)
    const trs = block.querySelectorAll("tbody tr")
    expect(trs).toHaveLength(2)
    expect(trs[1].textContent).toContain("$59.50")
    expect(trs[1].textContent).toContain("$178.50")
    expect(trs[0].querySelector("a")?.getAttribute("href")).toBe("/nba-top-shot/edition/90%3A3169")
    // the block sits above RPC's estimate, which is still shown
    expect(block.compareDocumentPosition(screen.getAllByText("$121")[0]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(screen.queryByTestId("open-auction-wallet-failed")).toBeNull()
  })

  it("a failed or missing open-auction read says so, claims nothing about the wallet, and leaves the estimate standing", async () => {
    render(<TradeInAuctionsClient initialRows={[]} initialFetchedAt="2026-12-12T00:45:00Z" />)
    for (const [addr, open] of [["0xb1", { ok: false }], ["0xb2", undefined], ["0xb3", { ok: true, auctions: "x" }]] as const) {
      await valueWallet(addr, open)
      expect(screen.getByTestId("open-auction-wallet-failed").textContent).toMatch(/Couldn.t read the auction open on Top Shot for this wallet/)
      expect(screen.queryByTestId("open-auction-wallet")).toBeNull()
      expect(screen.queryByText(/None of the Moments/)).toBeNull()
    }
  })

  it("nothing open renders nothing; values not read yet says that; only an indexed wallet with values read is told none are eligible", async () => {
    render(<TradeInAuctionsClient initialRows={[]} initialFetchedAt="2026-12-12T00:45:00Z" />)
    await valueWallet("0xc1", { ok: true, wallet_has_moments: true, auctions: [] })
    expect(screen.queryByTestId("open-auction-wallet")).toBeNull()
    expect(screen.queryByTestId("open-auction-wallet-failed")).toBeNull()

    const none = { eligible_moments: 0, eligible_editions: 0, total_official_value: 0, top: [] }
    await valueWallet("0xc2", { ok: true, wallet_has_moments: true, auctions: [OPEN_AUCTION({ ...none, values_read_at: null })] })
    expect(screen.getByTestId("open-auction-wallet").textContent).toContain("have not been read yet")
    expect(screen.queryByText(/None of the Moments/)).toBeNull()

    await valueWallet("0xc3", { ok: true, wallet_has_moments: true, auctions: [OPEN_AUCTION(none)] })
    expect(screen.getByText(/None of the Moments RPC has indexed for this wallet are in an edition eligible/)).toBeTruthy()
    expect(screen.getByTestId("open-auction-wallet").textContent).not.toContain("$0")

    await valueWallet("0xc4", { ok: true, wallet_has_moments: false, auctions: [OPEN_AUCTION(none)] })
    expect(screen.queryByText(/None of the Moments/)).toBeNull()
  })

  it("one Moment in one edition reads in the singular; missing names are dashes; a mark without an auction title still explains itself", async () => {
    render(<TradeInAuctionsClient initialRows={[row({ official_value: 12, official_auction: null })]} initialFetchedAt="2026-12-12T00:45:00Z" />)
    expect(screen.getByTestId("official-value").textContent).toBe("Top Shot: $12.00")
    expect(screen.getByTestId("official-value").getAttribute("title")).toBe("Top Shot's own bid value in a trade-in auction")
    await valueWallet("0xd1", {
      ok: true,
      wallet_has_moments: true,
      auctions: [
        OPEN_AUCTION({
          closes_at: null, eligible_moments: 1, eligible_editions: 1, total_official_value: 59.5,
          top: [{ edition_key: "26:690", player_name: null, set_name: null, printing: "Standard", tier: null, official_value: 59.5, moments: 1, total: 59.5 }],
        }),
      ],
    })
    const block = screen.getByTestId("open-auction-wallet")
    expect(block.textContent).toContain("$59.50 at Top Shot's own bid values across 1 indexed Moment in 1 eligible edition.")
    expect(block.textContent).not.toContain("Closes")
    expect(block.textContent).toContain("Show the edition that adds the most")
    expect(block.querySelector("tbody tr")?.textContent).toContain("— · Standard")
  })

  it("a row's Top Shot value is taken down once its auction has closed (the board page is cached); a row with no closing time keeps it", () => {
    render(
      <TradeInAuctionsClient
        initialRows={[
          row({ official_value: 952.5, official_auction: "Closed auction", official_closes_at: "2020-01-01T00:00:00Z" }),
          row({ edition_id: "e2", player_name: "Cooper Flagg", official_value: 12, official_auction: "Open auction", official_closes_at: "2999-01-01T00:00:00Z" }),
          row({ edition_id: "e3", player_name: "No End", official_value: 7, official_auction: "No end listed", official_closes_at: null }),
        ]}
        initialFetchedAt="2026-12-12T00:45:00Z"
      />,
    )
    const marks = screen.getAllByTestId("official-value")
    expect(marks.map((m) => m.textContent)).toEqual(["Top Shot: $12.00", "Top Shot: $7.00"])
    // the row itself, and RPC's estimate on it, stay
    expect(screen.getByText("Darryn Peterson")).toBeTruthy()
  })
})
