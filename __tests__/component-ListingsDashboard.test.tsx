// @vitest-environment jsdom
import { describe, it, expect, afterEach, beforeEach, vi } from "vitest"
import { render, cleanup, waitFor, fireEvent, screen } from "@testing-library/react"

vi.mock("@/components/analytics/KpiCard", () => ({ default: () => null }))

import ListingsDashboard from "@/components/analytics/ListingsDashboard"

// Drives ListingsDashboard's fetch orchestration (summary + loan-offers) and its
// soft-fail leg. Note the offers endpoint returns {rows:[]} — the component's own
// comment flags that `?? []` only catches null/undefined, so a bare {} would
// throw on .map; the fixture returns the safe shape.
function routeFetch() {
  return vi.fn(async (url: string) => {
    const u = String(url)
    const body = u.includes("/listings/summary")
      ? { collections: {}, rows: [] }
      : { rows: [] } // loan-offers
    return { ok: true, json: async () => body } as any
  })
}

let fetchMock: ReturnType<typeof routeFetch>
beforeEach(() => {
  fetchMock = routeFetch()
  vi.stubGlobal("fetch", fetchMock)
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe("ListingsDashboard", () => {
  it("fires the summary + loan-offers endpoints on mount", async () => {
    render(<ListingsDashboard />)
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2))
    const urls = fetchMock.mock.calls.map((c) => String(c[0]))
    expect(urls.some((u) => u.includes("/listings/summary"))).toBe(true)
    expect(urls.some((u) => u.includes("/listings/loan-offers"))).toBe(true)
  })

  it("renders without crashing on empty responses", async () => {
    expect(() => render(<ListingsDashboard />)).not.toThrow()
    await waitFor(() => expect(fetchMock).toHaveBeenCalled())
  })

  it("soft-fails on a rejected fetch", async () => {
    fetchMock.mockRejectedValue(new Error("network"))
    expect(() => render(<ListingsDashboard />)).not.toThrow()
    await waitFor(() => expect(fetchMock).toHaveBeenCalled())
  })

  it("closes the sort dropdown on Escape (keyboard dismissal)", async () => {
    render(<ListingsDashboard />)
    await waitFor(() => expect(fetchMock).toHaveBeenCalled())
    // "Lowest APR" is a dropdown option only present once the sort menu opens.
    expect(screen.queryByText("Lowest APR")).toBeNull()
    fireEvent.click(screen.getByText("Sort"))
    expect(screen.getByText("Lowest APR")).toBeTruthy()
    fireEvent.keyDown(document, { key: "Escape" })
    expect(screen.queryByText("Lowest APR")).toBeNull()
  })

  it("closes the sort dropdown on an outside click", async () => {
    render(<ListingsDashboard />)
    await waitFor(() => expect(fetchMock).toHaveBeenCalled())
    fireEvent.click(screen.getByText("Sort"))
    expect(screen.getByText("Lowest APR")).toBeTruthy()
    fireEvent.mouseDown(document.body)
    expect(screen.queryByText("Lowest APR")).toBeNull()
  })

  it("renders offer rows, marketplace rows, and the sparse badge on populated data", async () => {
    const populated = vi.fn(async (url: string) => {
      const u = String(url)
      if (u.includes("/listings/summary")) {
        const body = {
          as_of: "2026-08-01T00:00:00Z",
          loan_offers: {
            count: 3,
            total_principal_usd: 900,
            avg_principal_usd: 300,
            avg_apr: 0.12,
            avg_term_days: 30,
          },
          topshot_orderbook: {
            count: 120,
            min_ask_usd: 2,
            median_ask_usd: 5,
            p90_ask_usd: 40,
            max_ask_usd: 500,
            avg_ask_usd: 20,
            total_ask_usd: 2400,
            locked_count: 4,
          },
          marketplace_listings: [
            { collection: "topshot", count: 150, min_ask_usd: 2, max_ask_usd: 500, avg_ask_usd: 20, median_ask_usd: 8 },
            { collection: "ufc", count: 5, min_ask_usd: 1, max_ask_usd: 9, avg_ask_usd: 4, median_ask_usd: 3 },
          ],
          data_caveats: ["Sniper feed is low-price biased."],
        }
        return { ok: true, json: async () => body } as any
      }
      // loan-offers endpoint — three rows exercising the borrower display branches.
      const body = {
        sort: "apr_desc",
        rows: [
          {
            listing_resource_id: "L1",
            collection: "topshot",
            borrower_addr: "0x1234567890abcdef",
            storefront_address: "0x1111111111111111",
            borrower_inferred: false,
            principal_usd: 100,
            principal_currency: "USD",
            interest_rate: 0.1,
            apr_pct: 12,
            term_days: 30,
            expires_at: null,
            listed_at: "2026-07-31T00:00:00Z",
            nft_id: "999",
          },
          {
            listing_resource_id: "L2",
            collection: "allday",
            borrower_addr: "0xabcdef1234567890",
            storefront_address: "0x2222222222222222",
            borrower_inferred: true,
            principal_usd: 200,
            principal_currency: "USD",
            interest_rate: null,
            apr_pct: null,
            term_days: null,
            expires_at: null,
            listed_at: null,
            nft_id: null,
          },
          {
            listing_resource_id: "L3",
            collection: "golazos",
            borrower_addr: null,
            storefront_address: "0x3333333333333333",
            borrower_inferred: false,
            principal_usd: 50,
            principal_currency: "USD",
            interest_rate: 0.2,
            apr_pct: 20,
            term_days: 14,
            expires_at: null,
            listed_at: "2026-07-30T00:00:00Z",
            nft_id: "42",
          },
        ],
      }
      return { ok: true, json: async () => body } as any
    })
    vi.stubGlobal("fetch", populated)
    render(<ListingsDashboard />)
    // A linkable borrower row + the null-borrower "via <storefront>" fallback.
    await waitFor(() => expect(screen.getAllByText(/via 0x/i).length).toBeGreaterThan(0))
    // Marketplace: the ufc row (count 5 < 30) shows the Sparse badge.
    expect(screen.getByText("Sparse")).toBeTruthy()
  })

  it("expands the data-caveats section when toggled", async () => {
    const withCaveats = vi.fn(async (url: string) => {
      const u = String(url)
      const body = u.includes("/listings/summary")
        ? {
            as_of: "2026-08-01T00:00:00Z",
            loan_offers: { count: 0, total_principal_usd: 0, avg_principal_usd: null, avg_apr: null, avg_term_days: null },
            topshot_orderbook: { count: 0, min_ask_usd: null, median_ask_usd: null, p90_ask_usd: null, max_ask_usd: null, avg_ask_usd: null, total_ask_usd: null, locked_count: 0 },
            marketplace_listings: [],
            data_caveats: ["Caveat one line."],
          }
        : { rows: [], sort: "apr_desc" }
      return { ok: true, json: async () => body } as any
    })
    vi.stubGlobal("fetch", withCaveats)
    render(<ListingsDashboard />)
    await waitFor(() => expect(screen.getByText("About this data")).toBeTruthy())
    expect(screen.queryByText("Caveat one line.")).toBeNull()
    fireEvent.click(screen.getByText("About this data"))
    expect(screen.getByText("Caveat one line.")).toBeTruthy()
  })

  it("refetches when a collection chip is toggled and when the sort changes", async () => {
    render(<ListingsDashboard />)
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2))
    fireEvent.click(screen.getByRole("button", { name: "Top Shot" }))
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(4))
    expect(fetchMock.mock.calls.some((c) => String(c[0]).includes("collections=topshot"))).toBe(true)
    // Change the sort via the dropdown → another summary+offers pair.
    fireEvent.click(screen.getByText("Sort"))
    fireEvent.click(screen.getByText("Lowest APR"))
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(6))
    expect(fetchMock.mock.calls.some((c) => String(c[0]).includes("sort=apr_asc"))).toBe(true)
  })
})

// ── Top Shot: copies listed (2026-12-18) ─────────────────────────────────────
// This section was a fixed notice saying the Top Shot feed "is retired" and that its last row
// was written 2026-05-15 — untrue since 2026-09-07. It now shows Top Shot's own listed count,
// summed, and ONLY while the counts cover the catalogue. Each test asserts the absence of the
// false claim for its state, not just the presence of the right words.
describe("ListingsDashboard — Top Shot copies listed", () => {
  const CENSUS = {
    editions_known: 15554, editions_read: 15554, editions_listed: 14900, copies_listed: 1050321,
    oldest_seen_at: "2026-12-18T20:00:00Z", newest_seen_at: "2026-12-18T21:59:00Z", age_hours: 1.98,
  }
  const withSummary = (summary: Record<string, unknown> | "fail") =>
    vi.fn(async (url: string) => {
      const u = String(url)
      if (u.includes("/listings/summary")) {
        if (summary === "fail") return { ok: false, status: 500, json: async () => ({ error: "listings_summary_failed" }) } as any
        return { ok: true, status: 200, json: async () => ({ as_of: "2026-12-18T22:00:00Z", marketplace_listings: [], ...summary }) } as any
      }
      return { ok: true, status: 200, json: async () => ({ rows: [] }) } as any
    })
  const section = () => document.querySelector('[data-testid="topshot-listed-census"]')
  const stateOf = () => section()?.querySelector("[data-census-state]")?.getAttribute("data-census-state") ?? null

  it("never says the feed is retired, in any state (the sentence was false for three months)", async () => {
    for (const s of [{ topshot_listed_census: CENSUS }, { topshot_listed_census: null }, {}, "fail"] as const) {
      vi.stubGlobal("fetch", withSummary(s as never))
      render(<ListingsDashboard />)
      await waitFor(() => expect(stateOf()).not.toBeNull())
      expect(document.body.textContent).not.toMatch(/retired/i)
      expect(document.body.textContent).not.toContain("2026-05-15")
      expect(document.body.textContent).not.toContain("2026-05-26")
      cleanup()
    }
  })

  it("WHOLE: shows Top Shot's total, the editions it covers, the window, and whose number it is", async () => {
    vi.stubGlobal("fetch", withSummary({ topshot_listed_census: CENSUS }))
    render(<ListingsDashboard />)
    await waitFor(() => expect(stateOf()).toBe("whole"))
    const text = section()?.textContent ?? ""
    expect(text).toContain("1,050,321")
    expect(text).toContain("copies listed")
    expect(text).toContain("14,900 of 15,554 editions")
    expect(text).toContain("in the last 2 hours")
    expect(text).toContain("Data from NBA Top Shot.")
    // It is a count, and says so: no ask statistics are implied.
    expect(text).toMatch(/not a list of asks/)
  })

  it("PARTIAL: says how far the read has got and shows NO total", async () => {
    vi.stubGlobal("fetch", withSummary({ topshot_listed_census: { ...CENSUS, editions_read: 5108, editions_listed: 4984, copies_listed: 359719, age_hours: 0.68 } }))
    render(<ListingsDashboard />)
    await waitFor(() => expect(stateOf()).toBe("partial"))
    const text = section()?.textContent ?? ""
    expect(text).toContain("5,108 of 15,554 editions so far")
    // The partial sum must not appear anywhere on the page: it reads exactly like a market total.
    expect(document.body.textContent).not.toContain("359,719")
    expect(section()?.querySelector("[data-census-state]")?.textContent).not.toContain("copies listed")
    expect(text).toMatch(/No\s+market total is shown/)
  })

  it("FAILED census read (null): says it could not load, with no number and no zero", async () => {
    vi.stubGlobal("fetch", withSummary({ topshot_listed_census: null }))
    render(<ListingsDashboard />)
    await waitFor(() => expect(stateOf()).toBe("unknown"))
    const text = section()?.textContent ?? ""
    expect(text).toContain("Couldn't load Top Shot's listed count.")
    expect(text).toContain("This says nothing about the market.")
    expect(text).not.toMatch(/\d/)
  })

  it("FAILED summary fetch: the same honest state, not a total and not 'being read'", async () => {
    vi.stubGlobal("fetch", withSummary("fail"))
    render(<ListingsDashboard />)
    await waitFor(() => expect(stateOf()).toBe("unknown"))
    expect(section()?.textContent).not.toMatch(/\d/)
  })

  it("a block of the wrong shape is unknown, never rendered as numbers", async () => {
    vi.stubGlobal("fetch", withSummary({ topshot_listed_census: { copies_listed: "1050321", editions_known: 15554 } }))
    render(<ListingsDashboard />)
    await waitFor(() => expect(stateOf()).toBe("unknown"))
    expect(document.body.textContent).not.toContain("1,050,321")
  })

  it("while loading it shows neither a number nor a failure", async () => {
    let release: (v: unknown) => void = () => {}
    const gate = new Promise((r) => { release = r })
    vi.stubGlobal("fetch", vi.fn(async () => { await gate; return { ok: true, status: 200, json: async () => ({ rows: [] }) } as any }))
    render(<ListingsDashboard />)
    expect(section()).not.toBeNull()
    expect(stateOf()).toBeNull()
    expect(section()?.textContent).not.toContain("Couldn't load")
    release(null)
    await waitFor(() => expect(stateOf()).not.toBeNull())
  })

  it("is hidden when the collection filter excludes Top Shot — absent because not asked for is not 'couldn't load'", async () => {
    const f = withSummary({ topshot_listed_census: CENSUS })
    vi.stubGlobal("fetch", f)
    render(<ListingsDashboard />)
    await waitFor(() => expect(stateOf()).toBe("whole"))
    fireEvent.click(screen.getByRole("button", { name: "NFL All Day" }))
    await waitFor(() => expect(section()).toBeNull())
    expect(document.body.textContent).not.toContain("Couldn't load Top Shot's listed count.")
    // …and comes back when Top Shot is added to the filter.
    fireEvent.click(screen.getByRole("button", { name: "Top Shot" }))
    await waitFor(() => expect(section()).not.toBeNull())
  })
})

// ── Each section waits only on its own read (2026-12-18) ─────────────────────
// The two reads were awaited together, so the loan-offers table showed "Loading offers…" for as long
// as the SUMMARY took (its RPC has a slow tail: mean 1.26 s, max 30 s). A deferred promise per route
// lets a test hold one read open and assert on the other.
describe("ListingsDashboard — sections load independently", () => {
  function deferred() {
    let resolve: (v: unknown) => void = () => {}
    const promise = new Promise((r) => { resolve = r })
    return { promise, resolve }
  }
  const OFFER = {
    listing_resource_id: 1, collection: "topshot", borrower_addr: null, storefront_address: "0xabc", borrower_inferred: false,
    principal_usd: 225, principal_currency: "DUC", interest_rate: 0.1, apr_pct: 189, term_days: 30, expires_at: null, listed_at: "2026-02-13T00:00:00Z", nft_id: 7620675,
  }
  const SUMMARY = { as_of: "2026-12-18T22:00:00Z", marketplace_listings: [{ collection: "allday", count: 32800, min_ask_usd: 0.09, max_ask_usd: 98000, avg_ask_usd: 5, median_ask_usd: 1 }] }

  it("the offers table renders while the summary is STILL IN FLIGHT", async () => {
    const summary = deferred()
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      if (String(url).includes("/listings/summary")) { await summary.promise; return { ok: true, status: 200, json: async () => SUMMARY } as any }
      return { ok: true, status: 200, json: async () => ({ rows: [OFFER] }) } as any
    }))
    render(<ListingsDashboard />)
    // The offer row is on screen...
    await waitFor(() => expect(document.body.textContent).toContain("7620675"))
    expect(document.body.textContent).not.toContain("Loading offers…")
    // ...while the summary-fed sections are honestly still loading: no number, no failure, no empty claim.
    expect(document.body.textContent).toContain("Loading marketplace data…")
    expect(document.body.textContent).not.toContain("No marketplace data.")
    expect(document.body.textContent).not.toContain("Couldn't load")
    expect(document.querySelector('[data-testid="topshot-listed-census"] [data-census-state]')).toBeNull()
    summary.resolve(null)
    await waitFor(() => expect(document.body.textContent).not.toContain("Loading marketplace data…"))
    expect(document.body.textContent).toContain("32.8k")
  })

  it("the summary sections render while the OFFERS read is still in flight", async () => {
    const offers = deferred()
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      if (String(url).includes("/listings/summary")) return { ok: true, status: 200, json: async () => SUMMARY } as any
      await offers.promise
      return { ok: true, status: 200, json: async () => ({ rows: [OFFER] }) } as any
    }))
    render(<ListingsDashboard />)
    await waitFor(() => expect(document.body.textContent).toContain("32.8k"))
    expect(document.body.textContent).toContain("Loading offers…")
    expect(document.body.textContent).not.toContain("No open offers match the current filters.")
    offers.resolve(null)
    await waitFor(() => expect(document.body.textContent).toContain("7620675"))
  })

  // ⚠ The EMPTY variants are the ones that bite. With a row on screen the "Loading…" cell is not rendered at
  // all, so the three tests around these passed with each section still wired to the OTHER read's flag
  // (three planted defects survived). An empty answer has to choose between "Loading…" and the empty
  // sentence, which is exactly the choice the flag makes.
  it("an EMPTY offers answer says so while the summary is still in flight — not 'Loading offers…'", async () => {
    const summary = deferred()
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      if (String(url).includes("/listings/summary")) { await summary.promise; return { ok: true, status: 200, json: async () => SUMMARY } as any }
      return { ok: true, status: 200, json: async () => ({ rows: [] }) } as any
    }))
    render(<ListingsDashboard />)
    await waitFor(() => expect(document.body.textContent).toContain("No open offers match the current filters."))
    expect(document.body.textContent).not.toContain("Loading offers…")
    expect(document.body.textContent).toContain("Loading marketplace data…")
    summary.resolve(null)
    await waitFor(() => expect(document.body.textContent).toContain("32.8k"))
  })

  it("an EMPTY summary answer says so while the offers read is still in flight — not 'Loading marketplace data…'", async () => {
    const offers = deferred()
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      if (String(url).includes("/listings/summary")) return { ok: true, status: 200, json: async () => ({ as_of: "2026-12-18T22:00:00Z", marketplace_listings: [], topshot_listed_census: null }) } as any
      await offers.promise
      return { ok: true, status: 200, json: async () => ({ rows: [OFFER] }) } as any
    }))
    render(<ListingsDashboard />)
    await waitFor(() => expect(document.body.textContent).toContain("No marketplace data."))
    expect(document.body.textContent).not.toContain("Loading marketplace data…")
    // The listed-count section has left its skeleton too, and says what it knows (the read failed: null).
    expect(document.querySelector('[data-testid="topshot-listed-census"] [data-census-state]')?.getAttribute("data-census-state")).toBe("unknown")
    expect(document.body.textContent).toContain("Loading offers…")
    offers.resolve(null)
    await waitFor(() => expect(document.body.textContent).toContain("7620675"))
  })

  it("a FAILED summary does not turn an empty offers answer into 'couldn't load open offers'", async () => {
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      if (String(url).includes("/listings/summary")) return { ok: false, status: 500, json: async () => ({ error: "listings_summary_failed" }) } as any
      return { ok: true, status: 200, json: async () => ({ rows: [] }) } as any
    }))
    render(<ListingsDashboard />)
    await waitFor(() => expect(document.body.textContent).toContain("Couldn't load marketplace data just now"))
    await waitFor(() => expect(document.body.textContent).toContain("No open offers match the current filters."))
    expect(document.body.textContent).not.toContain("Couldn't load open offers")
  })

  it("a FAILED offers read does not turn an empty summary into 'couldn't load marketplace data'", async () => {
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      if (String(url).includes("/listings/summary")) return { ok: true, status: 200, json: async () => ({ as_of: "2026-12-18T22:00:00Z", marketplace_listings: [] }) } as any
      return { ok: false, status: 503, json: async () => ({ error: "unavailable" }) } as any
    }))
    render(<ListingsDashboard />)
    await waitFor(() => expect(document.body.textContent).toContain("Couldn't load open offers just now"))
    await waitFor(() => expect(document.body.textContent).toContain("No marketplace data."))
    expect(document.body.textContent).not.toContain("Couldn't load marketplace data")
  })

  it("one read failing does not mark the other failed, and does not leave it loading", async () => {
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      if (String(url).includes("/listings/summary")) return { ok: false, status: 500, json: async () => ({ error: "listings_summary_failed" }) } as any
      return { ok: true, status: 200, json: async () => ({ rows: [OFFER] }) } as any
    }))
    render(<ListingsDashboard />)
    await waitFor(() => expect(document.body.textContent).toContain("7620675"))
    await waitFor(() => expect(document.body.textContent).toContain("Couldn't load marketplace data just now"))
    expect(document.body.textContent).not.toContain("Couldn't load open offers")
    expect(document.body.textContent).not.toContain("Loading")
  })
})

