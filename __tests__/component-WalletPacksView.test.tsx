// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { render, cleanup, waitFor, fireEvent, act } from "@testing-library/react"
import WalletPacksView from "@/components/packs/WalletPacksView"
import { QUIET_REFRESH_MS } from "@/lib/hooks/use-quiet-refresh"

// Drives the collection-scoped Packs body: the wallet-resolution gate (no wallet
// → CTA, no fetch), the auth-required 401/403 branch (pack P&L is signed-in), the
// summary hero + history table (status chip, has_buy/sell/rip "—" gating, net P&L
// from the matched collection row), the Unopened/Opened/Sold sub-filter that
// re-fetches with the mapped p_status, and the empty/error states. The pure
// format helpers (fmtPackUsd etc.) are tested separately.

let urlWallet: string | null = null
let ownerKey = ""
vi.mock("next/navigation", () => ({
  // packs_* (2026-11-26) come from the real address bar, as they do through Next's useSearchParams
  useSearchParams: () => ({ get: (k: string) => (k === "wallet" ? urlWallet : k.startsWith("packs_") ? new URLSearchParams(window.location.search).get(k) : null) }),
}))
vi.mock("@/lib/owner-key", () => ({ getOwnerKey: () => ownerKey }))
vi.mock("next/link", () => ({ default: ({ children, ...p }: any) => <a {...p}>{children}</a> }))

let fetchMock: ReturnType<typeof vi.fn>
const res = (status: number, body: unknown) =>
  Promise.resolve({ ok: status >= 200 && status < 300, status, json: () => Promise.resolve(body) } as Response)

// Route the two parallel fetches by URL so summary/history stay independent.
// 2026-11-27: the Sold tab also reads /api/wallet/sold-pack-outcomes (what the buyer pulled). It is routed
// on its own so the history-only counts below keep counting history reads.
function routeFetch(handlers: { summary: () => Promise<Response>; history: (url: string) => Promise<Response>; soldOutcomes?: (url: string) => Promise<Response>; probe?: () => Promise<Response> }) {
  // The quiet refresh's `probe=1` (2026-12-21) is routed apart too, so history counts stay list reads.
  return vi.fn((url: string) =>
    url.includes("probe=1") ? (handlers.probe ?? (() => res(200, { stamp: "1" })))()
      : url.includes("pack-summary") ? handlers.summary()
      : url.includes("sold-pack-outcomes") ? (handlers.soldOutcomes ?? (() => res(200, { packs: [] })))(url)
        : handlers.history(url),
  )
}

const summaryBody = {
  wallet: "0xabc",
  by_collection: [
    {
      collection_id: "cid",
      collection_name: "NBA Top Shot",
      collection_slug: "nba_top_shot", // must match toDbSlug("nba-top-shot")
      spent_usd: 250,
      proceeds_usd: 0,
      ripped_value_usd: 300,
      net_pl_usd: 50,
      activity_total: 5,
      packs_purchased: 5,
      packs_ripped: 3,
      packs_sold: 0,
    },
  ],
  // Fully covered whole-wallet totals: Net P&L publishes (2026-10-18 gate).
  totals: { packs_purchased: 5, packs_ripped: 3, ripped_value_known_count: 3, primary_spend_unknown_count: 0, inferred_primary_count: 0 },
}
const heldRow = {
  pack_nft_id: "999888777",
  dist_id: null,
  pack_name: "Base Pack",
  pack_image: null,
  collection_slug: "nba_top_shot",
  status: "held" as const,
  has_buy: false,
  has_rip: false,
  has_sell: false,
  buy_price: null,
  buy_currency: null,
  sell_price: null,
  pull_value_usd: null,
  realized_pl_usd: null,
  latest_event_at: null,
}

beforeEach(() => {
  urlWallet = null
  ownerKey = ""
  // the view writes its tab + filters to the address bar (2026-11-26); start every test from a clean one
  window.history.replaceState(null, "", "/")
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe("WalletPacksView", () => {
  it("renders the no-wallet CTA and fetches nothing when no wallet resolves", () => {
    fetchMock = vi.fn()
    vi.stubGlobal("fetch", fetchMock)
    const { getByText } = render(<WalletPacksView collection="nba-top-shot" />)
    expect(getByText("Your sealed packs")).toBeTruthy()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it("shows the sign-in branch when pack P&L returns 401 (signed out)", async () => {
    ownerKey = "0xdead"
    fetchMock = routeFetch({ summary: () => res(401, {}), history: () => res(401, {}) })
    vi.stubGlobal("fetch", fetchMock)
    const { getByText } = render(<WalletPacksView collection="nba-top-shot" />)
    await waitFor(() => expect(getByText("Sign in to see pack P&L")).toBeTruthy())
  })

  // 2026-11-07 (Trevor's own binder): a 403 is "signed in, but this wallet is not on
  // your account" — telling a signed-in collector to "Sign in" was false.
  it("a 403 (signed in, not your saved wallet) says so and never says 'Sign in'", async () => {
    ownerKey = "0xdead"
    fetchMock = routeFetch({ summary: () => res(403, {}), history: () => res(403, {}) })
    vi.stubGlobal("fetch", fetchMock)
    const { findByText, container } = render(<WalletPacksView collection="nba-top-shot" />)
    expect(await findByText("Pack P&L is for your own wallet")).toBeTruthy()
    expect(container.textContent).not.toMatch(/Sign in/)
    expect(container.querySelector('a[href="/dashboard"]')).toBeTruthy()
  })

  // 2026-11-07: the binder passes the account's saved wallet; it beats this device's
  // old key (Trevor's laptop held 0x3795…, so the tab asked for the wrong wallet).
  it("the binder's wallet prop beats the device key; pending shows a loading line and fetches nothing", async () => {
    ownerKey = "0xdevicekey"
    fetchMock = routeFetch({ summary: () => res(200, summaryBody), history: () => res(200, { packs: [], total_count: 0 }) })
    vi.stubGlobal("fetch", fetchMock)
    const { rerender, getByRole } = render(<WalletPacksView collection="nba-top-shot" wallet={null} walletPending />)
    expect(getByRole("status").textContent).toMatch(/Loading your wallet/)
    expect(fetchMock).not.toHaveBeenCalled()
    rerender(<WalletPacksView collection="nba-top-shot" wallet="0xSAVED" walletPending={false} />)
    await waitFor(() => expect(fetchMock).toHaveBeenCalled())
    const urls = fetchMock.mock.calls.map((c: unknown[]) => String(c[0]))
    expect(urls.every((u: string) => u.includes("wallet=0xsaved"))).toBe(true)
    expect(urls.some((u: string) => u.includes("0xdevicekey"))).toBe(false)
  })

  // 2026-10-18: this tab published the per-collection Net P&L with no coverage gate,
  // one tab away from the dashboard that withheld the same figure.
  function netPlTile(container: HTMLElement): string | null {
    const label = [...container.querySelectorAll("div")].find((d) => d.textContent?.trim() === "Net P&L")
    return label?.nextElementSibling?.textContent ?? null
  }
  it("⚠ WITHHOLDS Net P&L when the wallet's spend side is thin (most packs have no buy row)", async () => {
    ownerKey = "0xowner"
    const thin = { ...summaryBody, totals: { ...summaryBody.totals, inferred_primary_count: 40 } }
    vi.stubGlobal("fetch", routeFetch({ summary: () => res(200, thin), history: () => res(200, { packs: [heldRow], total_count: 1 }) }))
    const { container, getByText, queryByText } = render(<WalletPacksView collection="nba-top-shot" />)
    await waitFor(() => expect(getByText("Base Pack")).toBeTruthy())
    expect(netPlTile(container)).toBe("\u2014")
    expect(queryByText("$50.00")).toBeNull()
  })
  it("⚠ WITHHOLDS this collection's Net P&L when IT has no costed packs, even though the wallet passes (2026-11-14)", async () => {
    // The live Pinnacle shape: 0 purchased, ripped packs, $0 spent → gross rip value as "profit".
    ownerKey = "0xowner"
    const body = {
      ...summaryBody,
      by_collection: [{ ...summaryBody.by_collection[0], packs_purchased: 0, packs_ripped: 3, spent_usd: 0, net_pl_usd: 300, ripped_value_usd: 300 }],
      totals: { packs_purchased: 50, packs_ripped: 3, ripped_value_known_count: 3, primary_spend_unknown_count: 0, inferred_primary_count: 0 },
    }
    vi.stubGlobal("fetch", routeFetch({ summary: () => res(200, body), history: () => res(200, { packs: [heldRow], total_count: 1 }) }))
    const { container, getByText } = render(<WalletPacksView collection="nba-top-shot" />)
    await waitFor(() => expect(getByText("Base Pack")).toBeTruthy())
    expect(netPlTile(container)).toBe("\u2014")
  })
  it("⚠ a payload with NO totals withholds Net P&L rather than publishing an unchecked figure", async () => {
    ownerKey = "0xowner"
    const { totals: _drop, ...noTotals } = summaryBody
    void _drop
    vi.stubGlobal("fetch", routeFetch({ summary: () => res(200, noTotals), history: () => res(200, { packs: [heldRow], total_count: 1 }) }))
    const { container, getByText, queryByText } = render(<WalletPacksView collection="nba-top-shot" />)
    await waitFor(() => expect(getByText("Base Pack")).toBeTruthy())
    expect(netPlTile(container)).toBe("\u2014")
    expect(queryByText("$50.00")).toBeNull()
  })

  it("renders the hero stats + a history row with has_* gated '—' cells", async () => {
    ownerKey = "0xowner"
    fetchMock = routeFetch({
      summary: () => res(200, summaryBody),
      history: () => res(200, { packs: [heldRow], total_count: 1 }),
    })
    vi.stubGlobal("fetch", fetchMock)
    const { getByText, getAllByText } = render(<WalletPacksView collection="nba-top-shot" />)
    await waitFor(() => expect(getByText("Base Pack")).toBeTruthy())
    // hero: packs purchased 5, total spent $250.00, ripped $300.00, net $50.00
    // (fmtPackUsd renders 2 dp under $1000)
    expect(getByText("5")).toBeTruthy()
    expect(getByText("$250.00")).toBeTruthy()
    expect(getByText("$300.00")).toBeTruthy()
    expect(getByText("$50.00")).toBeTruthy()
    // Re-pinned 2026-11-13 (Trevor: "better metrics and columns, depending on what's relevant,
    // under the unopened, opened, and sold tabs"): one tab is one status, so the status chip
    // column is gone; the Unopened tab's own columns are what this row carries.
    for (const h of ["EV / ask", "Acquired", "Cost", "Value", "Unrealized", "Market"]) expect(getByText(h)).toBeTruthy()
    expect(() => getByText("held")).toThrow()
    // has_buy/has_sell/has_rip all false → three "—" cells + realized P&L "—"
    expect(getAllByText("—").length).toBeGreaterThanOrEqual(3)
  })

  // REGRESSION (2026-08-05): the pack name was only a Link when dist_id was set,
  // and dist_id is NULL for EVERY sealed pack (the Top Shot primary_withdraw
  // event carries no dist id — it resolves on open). The row <tr> has no
  // onClick/role/tabIndex either, so the Unopened tab rendered ZERO click
  // targets. Every row must be reachable.
  it("links a SEALED pack (dist_id null) to the per-pack lifecycle route", async () => {
    ownerKey = "0xowner"
    fetchMock = routeFetch({
      summary: () => res(200, summaryBody),
      history: () => res(200, { packs: [heldRow], total_count: 1 }),
    })
    vi.stubGlobal("fetch", fetchMock)
    const { getByText } = render(<WalletPacksView collection="nba-top-shot" />)
    await waitFor(() => expect(getByText("Base Pack")).toBeTruthy())
    const link = getByText("Base Pack").closest("a")
    expect(link).toBeTruthy()
    expect(link!.getAttribute("href")).toBe("/nba-top-shot/pack/999888777")
  })

  // Re-pinned 2026-11-12 (Trevor): a pack click opens the distribution's DETAIL page; the
  // simulator is reached only from a link on that page.
  it("links an OPENED pack (dist_id set) to its distribution detail page, not the simulator", async () => {
    ownerKey = "0xowner"
    fetchMock = routeFetch({
      summary: () => res(200, summaryBody),
      history: () =>
        res(200, { packs: [{ ...heldRow, dist_id: "42", status: "ripped" as const }], total_count: 1 }),
    })
    vi.stubGlobal("fetch", fetchMock)
    const { getByText } = render(<WalletPacksView collection="nba-top-shot" />)
    await waitFor(() => expect(getByText("Base Pack")).toBeTruthy())
    expect(getByText("Base Pack").closest("a")!.getAttribute("href")).toBe(
      "/nba-top-shot/pack/dist/42"
    )
  })

  it("the Opened sub-filter re-fetches pack-history with status=ripped", async () => {
    ownerKey = "0xowner"
    const historyUrls: string[] = []
    fetchMock = routeFetch({
      summary: () => res(200, summaryBody),
      history: (url) => {
        historyUrls.push(url)
        return res(200, { packs: [heldRow], total_count: 1 })
      },
    })
    vi.stubGlobal("fetch", fetchMock)
    const { getByText } = render(<WalletPacksView collection="nba-top-shot" />)
    await waitFor(() => expect(historyUrls.length).toBe(1))
    expect(historyUrls[0]).toContain("status=held") // default = unopened

    fireEvent.click(getByText("Opened"))
    await waitFor(() => expect(historyUrls.length).toBe(2))
    expect(historyUrls[1]).toContain("status=ripped")
    expect(historyUrls[1]).toContain("collection=nba_top_shot")
  })

  it("ignores a stale pack-history response that resolves after a newer filter switch", async () => {
    ownerKey = "0xowner"
    // Deferred history responses so we can resolve them out of order. Summary
    // resolves immediately; the assertion is about which HISTORY response wins.
    const deferred: Array<{ url: string; resolve: (r: Response) => void }> = []
    fetchMock = routeFetch({
      summary: () => res(200, summaryBody),
      history: (url) =>
        new Promise<Response>((resolve) => {
          deferred.push({ url, resolve })
        }),
    })
    vi.stubGlobal("fetch", fetchMock)
    const { getByText, queryByText } = render(<WalletPacksView collection="nba-top-shot" />)

    // Initial load (held). Resolve it so the board renders and tabs are clickable.
    await waitFor(() => expect(deferred.length).toBe(1))
    deferred[0].resolve({ ok: true, status: 200, json: () => Promise.resolve({ packs: [heldRow], total_count: 1 }) } as Response)
    await waitFor(() => expect(getByText("Base Pack")).toBeTruthy())

    // Rapid filter switch: Opened (fetch #2, ripped) then Sold (fetch #3, sold).
    fireEvent.click(getByText("Opened"))
    await waitFor(() => expect(deferred.length).toBe(2))
    fireEvent.click(getByText("Sold"))
    await waitFor(() => expect(deferred.length).toBe(3))

    const rippedRow = { ...heldRow, pack_nft_id: "111", pack_name: "RIPPED-PACK", status: "ripped" as const }
    const soldRow = { ...heldRow, pack_nft_id: "222", pack_name: "SOLD-PACK", status: "flipped" as const }

    // Resolve the NEWEST (Sold, #3) first, then the STALE (Opened, #2) last.
    deferred[2].resolve({ ok: true, status: 200, json: () => Promise.resolve({ packs: [soldRow], total_count: 1 }) } as Response)
    await waitFor(() => expect(getByText("SOLD-PACK")).toBeTruthy())
    deferred[1].resolve({ ok: true, status: 200, json: () => Promise.resolve({ packs: [rippedRow], total_count: 1 }) } as Response)

    // The stale Opened response must NOT overwrite the current Sold view.
    await waitFor(() => expect(getByText("SOLD-PACK")).toBeTruthy())
    expect(queryByText("RIPPED-PACK")).toBeNull()
  })

  it("Sold tab shows what the buyer pulled, expands to every pull, and says when that read failed", async () => {
    ownerKey = "0xowner"
    const soldRow = { ...heldRow, pack_nft_id: "222", pack_name: "SOLD-PACK", status: "flipped" as const, has_sell: true, sell_price: 215 }
    const outcomeUrls: string[] = []
    let failOutcomes = false
    fetchMock = routeFetch({
      summary: () => res(200, summaryBody),
      history: (url) => res(200, url.includes("status=sold") ? { packs: [soldRow], total_count: 1 } : { packs: [heldRow], total_count: 1 }),
      soldOutcomes: (url) => {
        outcomeUrls.push(url)
        if (failOutcomes) return res(503, { error: "unavailable" })
        return res(200, { packs: [{
          pack_nft_id: "222", sold_at: "2026-07-31T00:05:00Z", sale_price: 215, opened: true, opened_at: "2026-07-31T00:11:01Z",
          opener_is_you: false, opener_username: "ZR_711", moments_pulled: 2, pulls_named: 2, pulls_priced: 2, pull_value_usd: 243.37,
          pulls: [
            { nft_id: "1", edition_id: "e1", player_name: "LeBron James", set_name: "Holo Icon", tier: "LEGENDARY", serial_number: 14, circulation_count: 39, fmv_usd: 241.37 },
            { nft_id: "2", edition_id: "e2", player_name: "Jevon Carter", set_name: "Base Set", tier: "COMMON", serial_number: 99, circulation_count: 99, fmv_usd: 2 },
          ],
        }] })
      },
    })
    vi.stubGlobal("fetch", fetchMock)
    const { getByText, findByText, queryByText, unmount } = render(<WalletPacksView collection="nba-top-shot" />)
    await waitFor(() => expect(getByText("Base Pack")).toBeTruthy())
    expect(outcomeUrls.length).toBe(0) // only the Sold tab asks

    fireEvent.click(getByText("Sold"))
    await findByText("SOLD-PACK")
    await findByText("$243.37")
    expect(outcomeUrls[0]).toContain("ids=222")
    expect(getByText(/Top: LeBron James · Legendary #14\/39/)).toBeTruthy()
    expect(queryByText(/Jevon Carter/)).toBeNull() // collapsed

    fireEvent.click(getByText("$243.37"))
    await findByText(/Jevon Carter · Common #99\/99/)
    expect(getByText(/Opened by @ZR_711/)).toBeTruthy()
    expect(getByText(/\$28\.37 more than you sold it for/)).toBeTruthy()
    unmount()

    // A failed read says so -- it must not read as "Not opened yet".
    failOutcomes = true
    const second = render(<WalletPacksView collection="nba-top-shot" />)
    // the first render wrote packs_view=sold to the address bar, so this one may open on Sold already
    await waitFor(() => expect(second.queryByText("SOLD-PACK") ?? second.queryByText("Base Pack")).toBeTruthy())
    if (second.queryByText("Base Pack")) fireEvent.click(second.getByText("Sold"))
    await second.findByText("SOLD-PACK")
    await second.findByText(/Couldn.t load/)
    expect(second.queryByText("Not opened yet")).toBeNull()
  })

  it("shows the filter-specific empty state", async () => {
    ownerKey = "0xowner"
    fetchMock = routeFetch({
      summary: () => res(200, summaryBody),
      history: () => res(200, { packs: [], total_count: 0 }),
    })
    vi.stubGlobal("fetch", fetchMock)
    const { getByText } = render(<WalletPacksView collection="nba-top-shot" />)
    await waitFor(() => expect(getByText("No sealed packs held in NBA Top Shot.")).toBeTruthy())
  })

  it("surfaces a pack-history error", async () => {
    ownerKey = "0xowner"
    fetchMock = routeFetch({
      summary: () => res(200, summaryBody),
      history: () => res(500, { error: "history exploded" }),
    })
    vi.stubGlobal("fetch", fetchMock)
    const { getByText } = render(<WalletPacksView collection="nba-top-shot" />)
    await waitFor(() => expect(getByText("history exploded")).toBeTruthy())
  })

  // 2026-11-13 (history v27): the Opened tab shows what each pack yielded that the wallet
  // STILL holds, at its wallet FMV, and the tab's metrics over every row (tab_totals).
  it("Opened tab: still-held pulls + their wallet FMV per row, and the tab's metric tiles", async () => {
    ownerKey = "0xowner"
    const openedRow = {
      ...heldRow, pack_nft_id: "555", pack_name: "Rookie Pack", dist_id: "D1", status: "ripped" as const,
      has_rip: true, has_buy: true, buy_usd: 10, buy_price: 10, pull_value_usd: 20, realized_pl_usd: 10,
      moments_pulled: 3, pulls_listed: 3, pulls_held: 2, pulls_held_priced: 2, held_fmv_usd: 12.5,
      ripped_at: "2026-11-01T00:00:00Z",
    }
    fetchMock = routeFetch({
      summary: () => res(200, summaryBody),
      history: (url: string) =>
        url.includes("status=ripped")
          ? res(200, {
              packs: [openedRow], total_count: 1,
              tab_totals: { packs: 1, opened_packs: 1, opened_with_pull_list: 1, pulls_listed: 3, pulls_held: 2, pulls_held_priced: 2,
                            held_fmv_usd: 12.5, pull_value_usd: 20, pull_valued: 1, cost_usd: 10, cost_known: 1,
                            realized_pl_usd: 10, realized_pl_known: 1 },
            })
          : res(200, { packs: [heldRow], total_count: 1 }),
    })
    vi.stubGlobal("fetch", fetchMock)
    const { getByText, getAllByText, findByText, queryByText, getAllByTestId } = render(<WalletPacksView collection="nba-top-shot" />)
    await waitFor(() => expect(getByText("Base Pack")).toBeTruthy())
    fireEvent.click(getByText("Opened"))
    expect(await findByText("Rookie Pack")).toBeTruthy()
    for (const h of ["Still held", "Held FMV", "Pull value"]) expect(getAllByText(h).length).toBeGreaterThan(0)
    expect(getByText("2 of 3")).toBeTruthy()
    // the row's held FMV and the tile's total are the same $12.50 here
    expect(getAllByText("$12.50").length).toBe(2)
    // Re-pinned 2026-11-24 (Trevor: "very simple and digestible, no subtext"): the coverage note
    // is no longer a visible caption under the figure — it is the metric's hover title, kept
    // rather than dropped, so the figure still says what it covers.
    expect(queryByText("2 of 3 pulls still held")).toBeNull()
    const titles = getAllByTestId("pack-tab-metric").map((el) => el.getAttribute("title"))
    expect(titles).toContain("2 of 3 pulls still held")
    // 2026-12-20: an opened pack links to its public rip page (the Pulls feed's share page).
    expect(getAllByTestId("see-the-rip")[0].getAttribute("href")).toBe("/insights/pulls/nba-top-shot/555")
  })

  // 2026-11-25: the Unopened tab's Market cell ran one long "Ask · Rip EV · Last" line off the
  // table's right edge at laptop widths. Each part is its own line now; the text is unchanged.
  it("Unopened tab: the Market cell stacks Ask / Rip EV / Last one per line", async () => {
    ownerKey = "0xowner"
    const withMarket = { ...heldRow, lowest_ask_usd: 16, pack_gross_ev_usd: 5.11, last_sale_usd: 12 }
    vi.stubGlobal("fetch", routeFetch({ summary: () => res(200, summaryBody), history: () => res(200, { packs: [withMarket], total_count: 1 }) }))
    const { getByText, getByTestId } = render(<WalletPacksView collection="nba-top-shot" />)
    await waitFor(() => expect(getByText("Base Pack")).toBeTruthy())
    expect(getByTestId("pack-ev-ask").textContent).toBe("0.31×") // 5.11 / 16, the two figures in the Market cell
    // second column, beside the name: a phone shows two columns before the table scrolls
    expect(getByTestId("pack-ev-ask").previousElementSibling?.textContent).toContain("Base Pack")
    const lines = [...getByTestId("pack-market-cell").querySelectorAll("div")].map((d) => d.textContent)
    expect(lines).toEqual(["Ask $16.00", "Rip EV $5.11", "Last $12.00"])
  })

  it("an older payload with no tab_totals renders no metric tiles (and no $0)", async () => {
    ownerKey = "0xowner"
    fetchMock = routeFetch({ summary: () => res(200, summaryBody), history: () => res(200, { packs: [heldRow], total_count: 1 }) })
    vi.stubGlobal("fetch", fetchMock)
    const { getByText, queryByLabelText } = render(<WalletPacksView collection="nba-top-shot" />)
    await waitFor(() => expect(getByText("Base Pack")).toBeTruthy())
    expect(queryByLabelText("Sealed pack metrics")).toBeNull()
  })

  // 2026-11-13: a summary timeout (seen live, cold read past its 15 s limit) rendered the
  // hero as four bare dashes. It now retries once, then SAYS it failed, with a retry.
  it("a failed summary retries once, then says so with a Retry -- never bare dashes alone", async () => {
    ownerKey = "0xowner"
    let sumCalls = 0
    fetchMock = routeFetch({
      summary: () => { sumCalls++; return res(503, { error: "timeout" }) },
      history: () => res(200, { packs: [heldRow], total_count: 1 }),
    })
    vi.stubGlobal("fetch", fetchMock)
    const { findByRole, getByText } = render(<WalletPacksView collection="nba-top-shot" />)
    const alert = await findByRole("alert")
    expect(alert.textContent).toMatch(/didn.t load/)
    expect(sumCalls).toBe(2)
    expect(getByText("Base Pack")).toBeTruthy() // the tabs are unaffected
    fireEvent.click(getByText("Retry"))
    await waitFor(() => expect(sumCalls).toBe(4))
  })

  it("a summary that fails once and lands on the retry shows its numbers and no alert", async () => {
    ownerKey = "0xowner"
    let sumCalls = 0
    fetchMock = routeFetch({
      summary: () => (++sumCalls === 1 ? res(503, {}) : res(200, summaryBody)),
      history: () => res(200, { packs: [heldRow], total_count: 1 }),
    })
    vi.stubGlobal("fetch", fetchMock)
    const { findByText, queryByRole } = render(<WalletPacksView collection="nba-top-shot" />)
    expect(await findByText("$250.00")).toBeTruthy()
    expect(queryByRole("alert")).toBeNull()
  })

  it("switching tabs re-reads the history, never the slow summary", async () => {
    ownerKey = "0xowner"
    let sumCalls = 0
    fetchMock = routeFetch({
      summary: () => { sumCalls++; return res(200, summaryBody) },
      history: () => res(200, { packs: [heldRow], total_count: 1 }),
    })
    vi.stubGlobal("fetch", fetchMock)
    const { getByText, findByText } = render(<WalletPacksView collection="nba-top-shot" />)
    await findByText("$250.00")
    fireEvent.click(getByText("Opened"))
    fireEvent.click(getByText("Sold"))
    await waitFor(() => expect(fetchMock.mock.calls.filter((c: unknown[]) => String(c[0]).includes("status=sold_any")).length).toBe(1))
    expect(sumCalls).toBe(1)
  })

  // 2026-11-26 (Trevor: "add more filters within the packs section within my binder"): search, sort,
  // tier and winners / losers go to the server with the read; a narrowed empty read says so and clears.
  it("sends sort / winners / tier / search with the read, and a narrowed empty read offers Clear", async () => {
    ownerKey = "0xowner"
    const historyUrls: string[] = []
    fetchMock = routeFetch({
      summary: () => res(200, summaryBody),
      history: (url) => {
        historyUrls.push(url)
        const narrowed = url.includes("q=")
        return res(200, {
          packs: narrowed ? [] : [heldRow],
          total_count: narrowed ? 0 : 1,
          tab_totals: { packs: narrowed ? 0 : 1, tab_packs: 7, tiers: { common: 5, rare: 2 } },
        })
      },
    })
    vi.stubGlobal("fetch", fetchMock)
    const { getByText, getByTestId, getByLabelText, findByText, findByRole } = render(<WalletPacksView collection="nba-top-shot" />)
    await waitFor(() => expect(historyUrls.length).toBe(1))
    expect(historyUrls[0]).not.toMatch(/[?&](q|tier|outcome|sort)=/) // defaults send nothing

    fireEvent.change(getByLabelText("Sort packs"), { target: { value: "value_desc" } })
    await waitFor(() => expect(historyUrls.at(-1)).toContain("sort=value_desc"))

    fireEvent.click(getByText("Winners"))
    await waitFor(() => expect(historyUrls.at(-1)).toContain("outcome=up"))

    fireEvent.click(await findByRole("button", { name: /^Rare/ }))
    await waitFor(() => expect(historyUrls.at(-1)).toContain("tier=rare"))

    fireEvent.change(getByTestId("pack-search"), { target: { value: " Rookie " } })
    await waitFor(() => expect(historyUrls.at(-1)).toContain("q=Rookie"), { timeout: 2000 })
    await findByText("No sealed packs match these filters.")
    expect(getByTestId("pack-filter-count").textContent).toBe("0 of 7 sealed packs")

    fireEvent.click(getByText("Clear filters"))
    await waitFor(() => expect(historyUrls.at(-1)).not.toMatch(/[?&](q|tier|outcome|sort)=/))
    await findByText("Base Pack")
  })

  // 2026-11-26: filters live in the address bar, and Still held is an Opened-tab sort.
  it("starts from the address bar's filters, writes changes back, and offers Still held only on Opened", async () => {
    ownerKey = "0xowner"
    window.history.replaceState(null, "", "/nba-top-shot/collection?section=packs&packs_view=opened&packs_sort=held_desc&packs_result=up")
    const historyUrls: string[] = []
    fetchMock = routeFetch({
      summary: () => res(200, summaryBody),
      history: (url) => { historyUrls.push(url); return res(200, { packs: [heldRow], total_count: 1 }) },
    })
    vi.stubGlobal("fetch", fetchMock)
    const { getByText, getByLabelText } = render(<WalletPacksView collection="nba-top-shot" />)
    await waitFor(() => expect(historyUrls.length).toBeGreaterThan(0))
    expect(historyUrls[0]).toContain("status=ripped")
    expect(historyUrls[0]).toContain("sort=held_desc")
    expect(historyUrls[0]).toContain("outcome=up")
    const sortSelect = getByLabelText("Sort packs") as HTMLSelectElement
    expect(Array.from(sortSelect.options).map((o) => o.value)).toContain("held_desc")

    fireEvent.click(getByText("Losers"))
    await waitFor(() => expect(window.location.search).toContain("packs_result=down"))
    expect(window.location.search).toContain("section=packs") // other params kept

    // Sealed has no Still held: the sort falls back to newest, and the URL follows
    fireEvent.click(getByText("Sealed"))
    await waitFor(() => expect(historyUrls.at(-1)).toContain("status=held"))
    await waitFor(() => expect(historyUrls.at(-1)).not.toContain("sort=held"))
    expect(Array.from((getByLabelText("Sort packs") as HTMLSelectElement).options).map((o) => o.value)).not.toContain("held_desc")
    await waitFor(() => expect(window.location.search).not.toContain("packs_sort"))
    expect(window.location.search).not.toContain("packs_view")
    window.history.replaceState(null, "", "/")
  })

  it("only a sealed row's link carries the 'Sealed pack' note -- not an opened pack with no distribution", async () => {
    ownerKey = "0xowner"
    window.history.replaceState(null, "", "/?packs_view=opened")
    const opened = { ...heldRow, pack_nft_id: "burst-1", pack_name: "NBA Top Shot pack (no pack NFT, reconstructed)", status: "ripped" as const, has_rip: true }
    vi.stubGlobal("fetch", routeFetch({ summary: () => res(200, summaryBody), history: () => res(200, { packs: [opened], total_count: 1 }) }))
    const { findByText } = render(<WalletPacksView collection="nba-top-shot" />)
    const link = await findByText("NBA Top Shot pack (no pack NFT, reconstructed)")
    expect(link.getAttribute("title")).toBeNull()
  })

  // Trevor 2026-12-21: a sold pack only appeared after a reload.
  describe("quiet refresh", () => {
    const visible = (hidden: boolean) => {
      Object.defineProperty(document, "hidden", { configurable: true, get: () => hidden })
      document.dispatchEvent(new Event("visibilitychange"))
    }
    const sold = (id: string, name: string) => ({ ...heldRow, pack_nft_id: id, pack_name: name, status: "sold" as const, has_sell: true, sell_price: 47 })
    afterEach(() => {
      vi.useRealTimers()
      Reflect.deleteProperty(document, "hidden")
    })

    async function mount(second: () => Promise<Response>, stamps: string[] = ["1", "2"]) {
      ownerKey = "0xowner"
      window.history.replaceState(null, "", "/?packs_view=sold")
      vi.useFakeTimers({ shouldAdvanceTime: true, toFake: ["setInterval", "clearInterval", "Date"] })
      let reads = 0
      let probes = 0
      const outcomes: string[] = []
      vi.stubGlobal("fetch", routeFetch({
        summary: () => res(200, summaryBody),
        probe: () => res(200, { stamp: stamps[Math.min(probes++, stamps.length - 1)] }),
        history: () => (++reads === 1 ? res(200, { packs: [sold("1", "Old Sale")], total_count: 1 }) : second()),
        soldOutcomes: (u) => { outcomes.push(u); return res(200, { packs: [] }) },
      }))
      const view = render(<WalletPacksView collection="nba-top-shot" />)
      await view.findByText("Old Sale")
      return { view, reads: () => reads, probes: () => probes, outcomes }
    }

    it("shows a new sale without a reload, and never blanks the list while it reads", async () => {
      let release!: (r: Response) => void
      const { view, reads } = await mount(() => new Promise((r) => { release = r }))
      await act(async () => { vi.advanceTimersByTime(QUIET_REFRESH_MS) })
      await waitFor(() => expect(reads()).toBe(2))
      expect(view.queryByText("Old Sale")).toBeTruthy()
      await act(async () => { release(await res(200, { packs: [sold("2", "New Sale"), sold("1", "Old Sale")], total_count: 2 })) })
      expect(await view.findByText("New Sale")).toBeTruthy()
    })

    it("a failed re-read keeps the rows and shows no error", async () => {
      const { view, reads } = await mount(() => res(503, { error: "read timed out" }))
      await act(async () => { vi.advanceTimersByTime(QUIET_REFRESH_MS) })
      await waitFor(() => expect(reads()).toBe(2))
      expect(view.queryByText("Old Sale")).toBeTruthy()
      expect(view.queryByText("read timed out")).toBeNull()
    })

    it("does not read the list again while the wallet's stamp has not moved", async () => {
      const { reads, probes } = await mount(() => res(500, {}), ["1", "1"])
      await act(async () => { vi.advanceTimersByTime(QUIET_REFRESH_MS) })
      await waitFor(() => expect(probes()).toBe(2))
      expect(reads()).toBe(1)
    })

    it("tries the list again next time when the re-read failed", async () => {
      const { reads } = await mount(() => res(503, {}), ["1", "2", "2"])
      await act(async () => { vi.advanceTimersByTime(QUIET_REFRESH_MS) })
      await waitFor(() => expect(reads()).toBe(2))
      await act(async () => { vi.advanceTimersByTime(QUIET_REFRESH_MS) })
      await waitFor(() => expect(reads()).toBe(3))
    })

    it("reads nothing while the tab is hidden, and re-reads on return", async () => {
      const { reads } = await mount(() => res(200, { packs: [sold("1", "Old Sale")], total_count: 1 }))
      visible(true)
      await act(async () => { vi.advanceTimersByTime(QUIET_REFRESH_MS * 3) })
      expect(reads()).toBe(1)
      await act(async () => { visible(false) })
      await waitFor(() => expect(reads()).toBe(2))
    })

    it("an unchanged list does not re-read what the buyers pulled", async () => {
      const { reads, outcomes } = await mount(() => res(200, { packs: [sold("1", "Old Sale")], total_count: 1 }))
      await waitFor(() => expect(outcomes).toHaveLength(1))
      await act(async () => { vi.advanceTimersByTime(QUIET_REFRESH_MS) })
      await waitFor(() => expect(reads()).toBe(2))
      expect(outcomes).toHaveLength(1)
    })
  })
})
