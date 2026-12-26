// @vitest-environment jsdom
import { describe, it, expect, afterEach, beforeEach, vi } from "vitest"
import { render, cleanup, screen, waitFor } from "@testing-library/react"

import CollectionRecentSales from "@/components/collection/CollectionRecentSales"

// CollectionRecentSales owns the recentSales + salesLoading cluster extracted
// from the WalletMomentsBody monolith. Contract under test:
//   - renders nothing until a search has run (searchNonce 0) or when not visible
//   - the visibility gate is the inline original's: visible && (rows>0 || loading)
//   - re-fetches once per searchNonce bump
//   - a stale in-flight response never overwrites a newer one (the guard added
//     when the fetch moved from runSearch into an effect)

afterEach(cleanup)

const SALE = {
  playerName: "Nikola Jokic",
  setName: "Base Set",
  serialNumber: 412,
  price: 55,
  fmv: 50,
  soldAt: new Date(Date.now() - 30 * 60_000).toISOString(),
}

function mockFetchOnce(sales: any[]) {
  const fn = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ sales }) })
  vi.stubGlobal("fetch", fn)
  return fn
}

beforeEach(() => { vi.unstubAllGlobals() })

describe("CollectionRecentSales", () => {
  it("renders nothing and does not fetch before a search has run", () => {
    const f = mockFetchOnce([SALE])
    const { container } = render(<CollectionRecentSales collectionSlug="nba-top-shot" collectionLabel="NBA Top Shot" searchNonce={0} visible={true} />)
    expect(container.innerHTML).toBe("")
    expect(f).not.toHaveBeenCalled()
  })

  it("fetches on the first nonce bump and renders the sale rows", async () => {
    const f = mockFetchOnce([SALE])
    render(<CollectionRecentSales collectionSlug="nba-top-shot" collectionLabel="NBA Top Shot" searchNonce={1} visible={true} />)
    await waitFor(() => expect(screen.getByText("Nikola Jokic")).toBeTruthy())
    expect(f).toHaveBeenCalledWith("/api/recent-sales?limit=15&collectionId=nba-top-shot")
    expect(screen.getByText("1 sales")).toBeTruthy()
    expect(screen.getByText("#412")).toBeTruthy()
    expect(screen.getByText("$55.00")).toBeTruthy()
    // (55 - 50) / 50 = +10%
    expect(screen.getByText("+10%")).toBeTruthy()
    expect(screen.getByText("30m ago")).toBeTruthy()
  })

  it("stays hidden when the parent has not flipped hasSearched, even with rows loaded", async () => {
    mockFetchOnce([SALE])
    const { container } = render(<CollectionRecentSales collectionSlug="nba-top-shot" collectionLabel="NBA Top Shot" searchNonce={1} visible={false} />)
    await waitFor(() => expect((globalThis.fetch as any)).toHaveBeenCalled())
    expect(container.innerHTML).toBe("")
  })

  it("renders the loading state, then replaces it with the table", async () => {
    let resolve: (v: any) => void = () => {}
    vi.stubGlobal("fetch", vi.fn().mockReturnValue(new Promise((r) => { resolve = r })))
    render(<CollectionRecentSales collectionSlug="nba-top-shot" collectionLabel="NBA Top Shot" searchNonce={1} visible={true} />)
    await waitFor(() => expect(screen.getByText("Loading sales history…")).toBeTruthy())
    resolve({ ok: true, json: async () => ({ sales: [SALE] }) })
    await waitFor(() => expect(screen.getByText("Nikola Jokic")).toBeTruthy())
    expect(screen.queryByText("Loading sales history…")).toBeNull()
  })

  it("re-fetches once per searchNonce bump", async () => {
    const f = mockFetchOnce([SALE])
    const { rerender } = render(<CollectionRecentSales collectionSlug="nba-top-shot" collectionLabel="NBA Top Shot" searchNonce={1} visible={true} />)
    await waitFor(() => expect(f).toHaveBeenCalledTimes(1))
    rerender(<CollectionRecentSales collectionSlug="nba-top-shot" collectionLabel="NBA Top Shot" searchNonce={1} visible={true} />)
    expect(f).toHaveBeenCalledTimes(1) // same nonce → no refetch
    rerender(<CollectionRecentSales collectionSlug="nba-top-shot" collectionLabel="NBA Top Shot" searchNonce={2} visible={true} />)
    await waitFor(() => expect(f).toHaveBeenCalledTimes(2))
  })

  it("does not let a slow response from search N overwrite search N+1", async () => {
    const resolvers: Array<(v: any) => void> = []
    vi.stubGlobal("fetch", vi.fn().mockImplementation(
      () => new Promise((r) => { resolvers.push(r) })
    ))
    const { rerender } = render(<CollectionRecentSales collectionSlug="nba-top-shot" collectionLabel="NBA Top Shot" searchNonce={1} visible={true} />)
    await waitFor(() => expect(resolvers.length).toBe(1))
    rerender(<CollectionRecentSales collectionSlug="nba-top-shot" collectionLabel="NBA Top Shot" searchNonce={2} visible={true} />)
    await waitFor(() => expect(resolvers.length).toBe(2))

    // Second (current) search lands first, then the stale first search resolves.
    resolvers[1]({ ok: true, json: async () => ({ sales: [{ ...SALE, playerName: "CURRENT" }] }) })
    await waitFor(() => expect(screen.getByText("CURRENT")).toBeTruthy())
    resolvers[0]({ ok: true, json: async () => ({ sales: [{ ...SALE, playerName: "STALE" }] }) })
    await new Promise((r) => setTimeout(r, 20))

    expect(screen.queryByText("STALE")).toBeNull()
    expect(screen.getByText("CURRENT")).toBeTruthy()
  })

  it("survives a non-ok response and a rejected fetch without rendering a broken table", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: false, json: async () => ({}) }))
    const { container, rerender } = render(<CollectionRecentSales collectionSlug="nba-top-shot" collectionLabel="NBA Top Shot" searchNonce={1} visible={true} />)
    await waitFor(() => expect(container.innerHTML).toBe(""))

    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("network")))
    rerender(<CollectionRecentSales collectionSlug="nba-top-shot" collectionLabel="NBA Top Shot" searchNonce={2} visible={true} />)
    await waitFor(() => expect(container.innerHTML).toBe(""))
  })

  // 2026-12-04: Math.round(-0.4) is −0, and `-0 >= 0` is true — a sale just UNDER the price was
  // painted as a green "+0%". Zero carries no sign and no gain/loss colour, whichever side it rounded from.
  it("a sale that rounds to 0% of FMV shows a plain 0%, not a green +0%, from either side", async () => {
    mockFetchOnce([
      { ...SALE, playerName: "Just Under", price: 49.8, fmv: 50 },
      { ...SALE, playerName: "Just Over", price: 50.2, fmv: 50 },
      { ...SALE, playerName: "Exactly", price: 50, fmv: 50 },
      { ...SALE, playerName: "Real Loss", price: 45, fmv: 50 },
    ])
    render(<CollectionRecentSales collectionSlug="nba-top-shot" collectionLabel="NBA Top Shot" searchNonce={1} visible={true} />)
    await waitFor(() => expect(screen.getByText("Just Under")).toBeTruthy())
    const cellFor = (name: string) => screen.getByText(name).closest("tr")!.querySelectorAll("td")[3].querySelector("span")!
    for (const name of ["Just Under", "Just Over", "Exactly"]) {
      expect(cellFor(name).textContent, name).toBe("0%")
      expect(cellFor(name).className, name).not.toMatch(/emerald|red/)
    }
    expect(cellFor("Real Loss").textContent).toBe("-10%")
    expect(cellFor("Real Loss").className).toMatch(/red/)
  })

  it("formats a missing fmv as an em dash rather than a percentage", async () => {
    mockFetchOnce([{ ...SALE, fmv: null }])
    render(<CollectionRecentSales collectionSlug="nba-top-shot" collectionLabel="NBA Top Shot" searchNonce={1} visible={true} />)
    await waitFor(() => expect(screen.getByText("Nikola Jokic")).toBeTruthy())
    expect(screen.queryByText("+10%")).toBeNull()
  })

  it("⚠ asks for ITS collection's sales and names it — never a bare request that the route answers with Top Shot", async () => {
    // 2026-11-10: the Golazos binder showed Top Shot sales under "Recent Sales".
    const f = mockFetchOnce([SALE])
    render(<CollectionRecentSales collectionSlug="laliga-golazos" collectionLabel="LaLiga Golazos" searchNonce={1} visible={true} />)
    await waitFor(() => expect(screen.getByText("Nikola Jokic")).toBeTruthy())
    const url = String(f.mock.calls[0][0])
    expect(url).toContain("collectionId=laliga-golazos")
    expect(document.body.textContent).toMatch(/Recent LaLiga Golazos sales/)
    expect(document.body.textContent).toMatch(/not this wallet/)
  })

  // 2026-12-26. /api/recent-sales answers `fmvUnavailable: true` when its price read
  // failed; the sales are still there with `fmv: null`. A dash in "vs FMV" is also how a
  // sale of an edition with NO price is drawn, so without a line of its own the failed
  // read read as "none of these has a price".
  describe("when the route says its price read failed", () => {
    function mockAnswer(body: Record<string, unknown>) {
      vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, json: async () => body }))
    }

    it("says so, once, under the table, and still shows the sales", async () => {
      mockAnswer({ sales: [{ ...SALE, fmv: null }, { ...SALE, playerName: "A'ja Wilson", fmv: null }], fmvUnavailable: true })
      render(<CollectionRecentSales collectionSlug="nba-top-shot" collectionLabel="NBA Top Shot" searchNonce={1} visible={true} />)
      await waitFor(() => expect(screen.getByText("Nikola Jokic")).toBeTruthy())
      expect(screen.getByText("A'ja Wilson")).toBeTruthy()
      const notes = screen.getAllByTestId("recent-sales-fmv-unavailable")
      expect(notes).toHaveLength(1)
      expect(notes[0].getAttribute("role")).toBe("status")
      expect(notes[0].textContent).toMatch(/could not be read/)
      // It does not claim the sales failed, and no percentage is invented.
      expect(notes[0].textContent).toMatch(/sales are current/)
      expect(document.body.textContent).not.toMatch(/[+-]?\d+%/)
    })

    it("says nothing of the kind when the price read worked, with or without a price on the row", async () => {
      mockAnswer({ sales: [SALE, { ...SALE, playerName: "A'ja Wilson", fmv: null }] })
      render(<CollectionRecentSales collectionSlug="nba-top-shot" collectionLabel="NBA Top Shot" searchNonce={1} visible={true} />)
      await waitFor(() => expect(screen.getByText("A'ja Wilson")).toBeTruthy())
      expect(screen.queryByTestId("recent-sales-fmv-unavailable")).toBeNull()
      expect(document.body.textContent).not.toMatch(/could not be read/)
    })

    it("takes only `true` for the flag: a truthy string or a missing field is not a failed read", async () => {
      mockAnswer({ sales: [SALE], fmvUnavailable: "false" })
      render(<CollectionRecentSales collectionSlug="nba-top-shot" collectionLabel="NBA Top Shot" searchNonce={1} visible={true} />)
      await waitFor(() => expect(screen.getByText("Nikola Jokic")).toBeTruthy())
      expect(screen.queryByTestId("recent-sales-fmv-unavailable")).toBeNull()
    })

    it("drops the line when the next search's price read works", async () => {
      mockAnswer({ sales: [{ ...SALE, fmv: null }], fmvUnavailable: true })
      const { rerender } = render(<CollectionRecentSales collectionSlug="nba-top-shot" collectionLabel="NBA Top Shot" searchNonce={1} visible={true} />)
      await waitFor(() => expect(screen.getByTestId("recent-sales-fmv-unavailable")).toBeTruthy())
      mockAnswer({ sales: [SALE] })
      rerender(<CollectionRecentSales collectionSlug="nba-top-shot" collectionLabel="NBA Top Shot" searchNonce={2} visible={true} />)
      await waitFor(() => expect(screen.getByText("+10%")).toBeTruthy())
      expect(screen.queryByTestId("recent-sales-fmv-unavailable")).toBeNull()
    })
  })
})
