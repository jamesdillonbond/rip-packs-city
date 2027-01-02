// @vitest-environment jsdom
import { describe, it, expect, afterEach, beforeEach, vi } from "vitest"
import { render, cleanup, screen, fireEvent, waitFor } from "@testing-library/react"

// /insights/trade-in-or-sell (2026-12-20). A username or wallet reads the route; the rows list trade-in wins first.
// Honesty: a failed read says it says nothing about the wallet; Top Shot's own "no such user" names what was typed;
// a never-indexed wallet is QUEUED and never reads as "holds nothing"; a missing figure is "—", never $0; an
// estimate is labelled an estimate and an open auction's value as Top Shot's.

const own: { wallet: string | null; loading: boolean } = { wallet: null, loading: false }
vi.mock("@/lib/hooks/useOwnFlowWallet", () => ({ useOwnFlowWallet: () => own }))

import TradeInOrSellClient from "@/app/insights/trade-in-or-sell/TradeInOrSellClient"
import { scoreAndSort, type TradeInOrSellRow } from "@/lib/insights/trade-in-or-sell"

const W = "0x0123456789abcdef"
const raw = (o: Partial<TradeInOrSellRow> = {}): TradeInOrSellRow => ({
  edition_id: "e1",
  external_id: "233:8332::20",
  player_name: "Donovan Clingan",
  team_name: "Portland Trail Blazers",
  set_name: "Metallic Gold LE",
  tier: "RARE",
  series: 8,
  printing: "Jukebox",
  moments: 1,
  asp: 67.83,
  asp_at: null,
  bid_value: 37,
  bid_at: "2026-12-20T10:57:00Z",
  low_ask: 33,
  ...o,
})

function body(rows: TradeInOrSellRow[], meta: Record<string, unknown> = {}) {
  const scored = scoreAndSort(rows)
  return {
    meta: {
      wallet: W,
      username: null,
      moments: rows.length,
      editions: rows.length,
      editions_compared: rows.length,
      editions_no_ask: 0,
      editions_no_value: 0,
      shown: scored.length,
      trade_in_wins: scored.filter((r) => r.verdict === "trade_in").length,
      seller_fee_pct: 0.05,
      oldest_bid_at: "2026-12-20T07:37:00Z",
      ...meta,
    },
    rows: scored,
  }
}

type Answer = { status: number; body: unknown }
let answers: Record<string, Answer>
let urls: string[]
const API = "/api/public/insights/trade-in-or-sell?wallet="

beforeEach(() => {
  answers = {}
  urls = []
  own.wallet = null
  own.loading = false
  window.history.replaceState(null, "", "/insights/trade-in-or-sell")
  globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input)
    urls.push(url)
    const a = answers[url]
    if (!a) throw new Error(`unexpected fetch ${url}`)
    return { ok: a.status >= 200 && a.status < 300, status: a.status, json: async () => a.body } as Response
  }) as typeof fetch
})
afterEach(cleanup)

function submit(value: string) {
  fireEvent.change(screen.getByLabelText(/Top Shot username or Flow wallet/), { target: { value } })
  fireEvent.click(screen.getByText("Check my Moments"))
}

describe("TradeInOrSellClient", () => {
  it("lists trade-in wins first with both programs, the fee-net sale and the edge; an estimate says so", async () => {
    answers[API + "someone"] = {
      status: 200,
      body: body(
        [raw(), raw({ edition_id: "e2", external_id: "1:2", player_name: "Sells Better", asp: 2, bid_value: null, low_ask: 20 })],
        { username: "someone" },
      ),
    }
    render(<TradeInOrSellClient />)
    submit("someone")
    await waitFor(() => expect(screen.getByTestId("tios-result")).toBeTruthy())
    expect(screen.getByTestId("tios-summary").textContent).toMatch(/1 of the 2 editions/)
    expect(screen.getByTestId("tios-summary").textContent).toContain(`someone (${W})`)
    expect(screen.getByText("Donovan Clingan").closest("a")?.getAttribute("href")).toBe("/nba-top-shot/edition/233%3A8332%3A%3A20")
    expect(screen.getByText("$67.83")).toBeTruthy()
    expect(screen.getByText("estimate")).toBeTruthy()
    expect(screen.getByText("$31.35")).toBeTruthy() // 33 − 5%
    expect(screen.getByText("Trade in +$36.48")).toBeTruthy()
    // the sell-side row sits behind its own tab
    expect(screen.queryByText("Sells Better")).toBeNull()
    fireEvent.click(screen.getByText("Worth more sold"))
    expect(screen.getByText("Sells Better")).toBeTruthy()
    expect(screen.getByText("Sell +$17.00")).toBeTruthy()
    expect(screen.getAllByText("—").length).toBeGreaterThanOrEqual(1)
    expect(screen.queryByText("$0.00")).toBeNull()
    fireEvent.click(screen.getByText("All"))
    expect(screen.getAllByTestId("tios-row")).toHaveLength(2)
  })

  it("labels an open auction's value as Top Shot's", async () => {
    answers[API + W] = { status: 200, body: body([raw({ asp: 5, official_value: 52.5, official_auction: "Rookie Debut" })]) }
    render(<TradeInOrSellClient />)
    submit(W)
    await waitFor(() => expect(screen.getByText("Top Shot's, open auction")).toBeTruthy())
    expect(screen.getByText("$52.50")).toBeTruthy()
  })

  it("hides few-cent commons by default and says how many are hidden when nothing else shows", async () => {
    answers[API + W] = { status: 200, body: body([raw({ asp: 0.6, bid_value: 0.4, low_ask: 0.3 })]) }
    render(<TradeInOrSellClient />)
    submit(W)
    await waitFor(() => expect(screen.getByTestId("tios-empty-view")).toBeTruthy())
    expect(screen.getByTestId("tios-empty-view").textContent).toMatch(/1 under \$1 are hidden/)
    fireEvent.click(screen.getByLabelText(/Hide Moments under \$1/))
    expect(screen.getAllByTestId("tios-row")).toHaveLength(1)
  })

  it("Top Shot's own 'no such user' names what was typed; any other failure says nothing about the wallet", async () => {
    answers[API + "nobody"] = { status: 404, body: { code: "username_not_found" } }
    answers[API + "someone"] = { status: 503, body: { code: "upstream_unavailable" } }
    render(<TradeInOrSellClient />)
    submit("nobody")
    await waitFor(() => expect(screen.getByTestId("tios-not-found").textContent).toContain("nobody"))
    submit("someone")
    await waitFor(() => expect(screen.getByTestId("tios-error")).toBeTruthy())
    expect(screen.getByTestId("tios-error").textContent).toMatch(/says nothing about what it holds/)
  })

  it("a 200 whose body is not the route's shape is a failed read, not an empty wallet", async () => {
    answers[API + W] = { status: 200, body: { rows: "nope" } }
    render(<TradeInOrSellClient />)
    submit(W)
    await waitFor(() => expect(screen.getByTestId("tios-error")).toBeTruthy())
  })

  it("a wallet RPC holds nothing for is read there and then, and its Moments come in by themselves", async () => {
    answers[API + W] = { status: 200, body: body([], { moments: 0, editions: 0, index_state: "not_indexed" }) }
    answers["/api/public/queue-wallet"] = { status: 202, body: { queued: true } }
    render(<TradeInOrSellClient />)
    submit(W)
    await waitFor(() => expect(screen.getByTestId("first-wallet-read").textContent).toMatch(/Your Moments appear here by themselves/))
    expect(urls).toContain("/api/public/queue-wallet")
    expect(document.body.textContent).not.toMatch(/found no|holds no|Check again/)
    answers[API + W] = { status: 200, body: body([raw()]) }
    await waitFor(() => expect(screen.getByTestId("tios-result")).toBeTruthy(), { timeout: 9000 }) // no tap
    expect(screen.queryByTestId("first-wallet-read")).toBeNull()
  }, 15_000)

  it("looks again under the username, not the address: the page would forget who it is", async () => {
    answers[API + "someone"] = { status: 200, body: body([], { moments: 0, editions: 0, index_state: "not_indexed", username: "someone" }) }
    answers["/api/public/queue-wallet"] = { status: 202, body: { queued: true } }
    render(<TradeInOrSellClient />)
    submit("someone")
    await waitFor(() => expect(urls.filter((u) => u === API + "someone").length).toBeGreaterThan(1), { timeout: 9000 })
    expect(urls.filter((u) => u.startsWith(API) && u !== API + "someone")).toEqual([])
  }, 15_000)

  it("a wallet read and holding none says so, and starts nothing; one we could not check claims neither", async () => {
    answers[API + W] = { status: 200, body: body([], { moments: 0, editions: 0, index_state: "empty" }) }
    render(<TradeInOrSellClient />)
    submit(W)
    await waitFor(() => expect(screen.getByTestId("tios-none-held").textContent).toMatch(/last read of .* found no Top Shot Moments/))
    expect(screen.queryByTestId("first-wallet-read")).toBeNull()
    answers[API + W] = { status: 200, body: body([], { moments: 0, editions: 0, index_state: "unknown" }) }
    submit(W)
    await waitFor(() => expect(screen.getByTestId("tios-none-held").textContent).toMatch(/couldn't check/))
  })

  it("says the read could not start when the queue refuses", async () => {
    answers[API + W] = { status: 200, body: body([], { moments: 0, editions: 0, index_state: "not_indexed" }) }
    answers["/api/public/queue-wallet"] = { status: 429, body: { queued: false } }
    render(<TradeInOrSellClient />)
    submit(W)
    await waitFor(() => expect(screen.getByTestId("first-wallet-read").textContent).toMatch(/couldn’t start reading it just now/))
  })

  it("?wallet= pre-runs the tool, and a signed-in reader gets a button for their own wallet (nothing runs on its own)", async () => {
    answers[API + W] = { status: 200, body: body([raw()]) }
    window.history.replaceState(null, "", `/insights/trade-in-or-sell?wallet=${W}`)
    const { unmount } = render(<TradeInOrSellClient />)
    await waitFor(() => expect(screen.getByTestId("tios-result")).toBeTruthy())
    unmount()

    window.history.replaceState(null, "", "/insights/trade-in-or-sell")
    own.wallet = W
    urls = []
    render(<TradeInOrSellClient />)
    expect(urls).toHaveLength(0)
    fireEvent.click(screen.getByText("Use my wallet"))
    await waitFor(() => expect(screen.getByTestId("tios-result")).toBeTruthy())
  })

  it("says when it shows only part of a large wallet and counts editions it could not compare", async () => {
    answers[API + W] = { status: 200, body: body([raw()], { editions: 5, editions_compared: 3, editions_no_ask: 1, editions_no_value: 1, shown: 1 }) }
    render(<TradeInOrSellClient />)
    submit(W)
    await waitFor(() => expect(screen.getByTestId("tios-result")).toBeTruthy())
    const text = screen.getByTestId("tios-result").textContent ?? ""
    expect(text).toMatch(/1 have no live listing/)
    expect(text).toMatch(/1 have no trade-in figure yet/)
    expect(text).toMatch(/Showing the 1 with the biggest trade-in edge/)
  })
})
