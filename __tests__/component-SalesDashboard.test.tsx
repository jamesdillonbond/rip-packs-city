// @vitest-environment jsdom
import { describe, it, expect, afterEach, beforeEach, vi } from "vitest"
import { render, cleanup, screen, waitFor, fireEvent } from "@testing-library/react"

// Stub the child components down to markers so the test exercises SalesDashboard's
// OWN code — the 5-endpoint Promise.all fetch orchestration, the loading/soft-fail
// state machine, and the KPI value wiring (each KpiCard's value is computed here
// from the summary via the analytics-sales-compute helpers). KpiCard renders its
// label+value so we can assert the computed values actually reached the cards.
vi.mock("@/components/analytics/KpiCard", () => ({
  default: ({ label, value }: { label: string; value: string }) => (
    <div data-testid="kpi" data-label={label}>{value}</div>
  ),
}))
vi.mock("@/components/analytics/VolumeChart", () => ({ default: () => null }))
vi.mock("@/components/analytics/LeaderboardTable", () => ({ default: () => null }))
vi.mock("@/components/analytics/ExploreSection", () => ({ default: () => null }))
vi.mock("@/components/analytics/MarketplaceMix", () => ({ default: () => null }))
vi.mock("@/components/analytics/BiggestSales", () => ({ default: () => null }))
vi.mock("@/components/analytics/FilterBar", () => ({
  default: ({ onWindowChange, subtitle, collections }: { onWindowChange: (w: string) => void; subtitle?: string; collections?: Array<{ key: string; label: string }> }) => (
    <>
      <button data-testid="win-7" onClick={() => onWindowChange("l7")}>7d</button>
      <button data-testid="win-all" onClick={() => onWindowChange("all")}>all</button>
      <p data-testid="fb-subtitle">{subtitle}</p>
      <ul>{(collections ?? []).map((c) => <li key={c.key} data-testid="fb-chip">{c.label}</li>)}</ul>
    </>
  ),
}))

import SalesDashboard from "@/components/analytics/SalesDashboard"

const SUMMARY = {
  total_volume_usd: 1_500_000,
  total_sales: 1200,
  unique_buyers: 300,
  unique_sellers: 250,
  avg_price_usd: 42,
  median_price_usd: 20,
  p90_price_usd: 100,
  prior_period: {
    total_volume_usd: 1_000_000, total_sales: 1000, unique_buyers: 280,
    unique_sellers: 240, avg_price_usd: 40, median_price_usd: 18,
  },
}

function routeFetch(over: Record<string, any> = {}) {
  return vi.fn(async (url: string) => {
    const u = String(url)
    let body: any = {}
    if (u.includes("/sales/summary")) body = over.summary ?? SUMMARY
    else if (u.includes("/sales/timeseries")) body = over.timeseries ?? { rows: [], bucket: "day" }
    else if (u.includes("/sales/leaderboard")) body = { role: "buyer", rows: [] }
    else if (u.includes("/sales/top-moves")) body = { rows: [] }
    return { ok: true, json: async () => body } as any
  })
}

const kpi = (label: string) =>
  screen.getAllByTestId("kpi").find((el) => el.getAttribute("data-label") === label)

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

describe("SalesDashboard", () => {
  it("fires all five analytics endpoints on mount", async () => {
    render(<SalesDashboard />)
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(5))
    const urls = fetchMock.mock.calls.map((c) => String(c[0]))
    expect(urls.some((u) => u.includes("/sales/summary"))).toBe(true)
    expect(urls.some((u) => u.includes("/sales/timeseries"))).toBe(true)
    expect(urls.some((u) => u.includes("role=buyer"))).toBe(true)
    expect(urls.some((u) => u.includes("role=seller"))).toBe(true)
    expect(urls.some((u) => u.includes("/sales/top-moves"))).toBe(true)
  })

  // 2026-12-24, read live: the intro named five collections and the chips under
  // it offered six (Candy). The sentence is now built from the chip list.
  it("names every collection it offers a chip for in its intro", async () => {
    render(<SalesDashboard />)
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(5))
    const chips = screen.getAllByTestId("fb-chip").map((el) => el.textContent ?? "")
    expect(chips.length).toBeGreaterThanOrEqual(6)
    expect(chips).toContain("Candy")
    const intro = screen.getByTestId("fb-subtitle").textContent ?? ""
    for (const label of chips) expect(intro, label).toContain(label)
  })

  it("renders '—' KPIs before load, then the computed summary values", async () => {
    render(<SalesDashboard />)
    // KpiCards exist immediately; total volume starts as the em-dash placeholder.
    expect(kpi("Total volume")).toBeTruthy()
    await waitFor(() => expect(kpi("Total volume")?.textContent).not.toBe("—"))
    // Sale count is formatNumber(1200) -> non-empty, not the placeholder.
    expect(kpi("Sale count")?.textContent).not.toBe("—")
    expect(kpi("Unique buyers")?.textContent).not.toBe("—")
  })

  it("soft-fails: a rejected fetch still clears loading and leaves KPIs at '—' (no crash)", async () => {
    fetchMock.mockRejectedValue(new Error("network"))
    render(<SalesDashboard />)
    await waitFor(() => expect(fetchMock).toHaveBeenCalled())
    // Values remain the placeholder; the dashboard does not throw.
    await waitFor(() => expect(kpi("Total volume")?.textContent).toBe("—"))
  })

  it("re-fetches all endpoints when the window changes", async () => {
    render(<SalesDashboard />)
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(5))
    fireEvent.click(screen.getByTestId("win-7"))
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(10))
    expect(fetchMock.mock.calls.slice(5).every((c) => String(c[0]).includes("l7"))).toBe(true)
  })

  // 2026-12-28: the page waited for all five reads, and showed the old window's figures under the new label.
  it("shows the summary as soon as it lands, while a slower board is still loading", async () => {
    const answer = routeFetch()
    vi.stubGlobal("fetch", vi.fn((url: string) => (String(url).includes("/sales/leaderboard") ? new Promise(() => {}) : answer(url))))
    render(<SalesDashboard />)
    await waitFor(() => expect(kpi("Sale count")?.textContent).not.toBe("—"))
  })

  it("never shows the previous window's figures under the new window", async () => {
    render(<SalesDashboard />)
    await waitFor(() => expect(kpi("Sale count")?.textContent).not.toBe("—"))
    vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})))
    fireEvent.click(screen.getByTestId("win-7"))
    await waitFor(() => expect(kpi("Sale count")?.textContent).toBe("—"))
  })

  it("says where All time starts, except for Pinnacle alone, whose sales are read in full", async () => {
    render(<SalesDashboard />)
    expect(screen.queryByTestId("sales-all-time-note")).toBeNull()
    fireEvent.click(screen.getByTestId("win-all"))
    expect(screen.getByTestId("sales-all-time-note").textContent).toContain("since January 1, 2025, and Pinnacle sales since December 2024")
    cleanup()
    render(<SalesDashboard collection="topshot" />)
    fireEvent.click(screen.getByTestId("win-all"))
    expect(screen.getByTestId("sales-all-time-note").textContent).toBe("All time covers sales since January 1, 2025.")
    cleanup()
    render(<SalesDashboard collection="pinnacle" />)
    fireEvent.click(screen.getByTestId("win-all"))
    expect(screen.queryByTestId("sales-all-time-note")).toBeNull()
  })

  it("scopes to a pinned collection (no collection chips, query carries the collection)", async () => {
    render(<SalesDashboard collection="topshot" />)
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(5))
    expect(fetchMock.mock.calls.every((c) => String(c[0]).includes("topshot"))).toBe(true)
  })
})

// 2026-12-25: the summary may be a kept answer (lib/analytics/sales-summary.ts). "Refreshed" is when the
// page asked; the figures' own read time has to be on screen, or a three-hour-old answer looks like now.
describe("SalesDashboard — the summary's own read time", () => {
  afterEach(() => { cleanup(); vi.unstubAllGlobals() })

  it("prints when the figures were read, from the answer, not from the clock", async () => {
    const asOf = new Date(Date.now() - 3 * 60 * 60 * 1000).toISOString()
    vi.stubGlobal("fetch", routeFetch({ summary: { ...SUMMARY, as_of: asOf } }))
    render(<SalesDashboard />)
    const line = await screen.findByTestId("sales-summary-as-of")
    expect(line.textContent).toBe(`Sales figures as of ${new Date(asOf).toLocaleString("en-US")}`)
  })

  it("prints the OLDEST read time when the panels were read at different times", async () => {
    const newer = new Date(Date.now() - 60 * 60 * 1000).toISOString()
    const older = new Date(Date.now() - 30 * 60 * 60 * 1000).toISOString()
    vi.stubGlobal("fetch", routeFetch({ summary: { ...SUMMARY, as_of: newer }, timeseries: { rows: [], bucket: "auto", as_of: older } }))
    render(<SalesDashboard />)
    const line = await screen.findByTestId("sales-summary-as-of")
    expect(line.textContent).toBe(`Sales figures as of ${new Date(older).toLocaleString("en-US")}`)
  })

  it("prints no read time for an answer that carries none", async () => {
    vi.stubGlobal("fetch", routeFetch())
    render(<SalesDashboard />)
    await waitFor(() => expect(kpi("Total Volume") ?? screen.getAllByTestId("kpi")[0]).toBeTruthy())
    await waitFor(() => expect(screen.queryByText(/Refreshed/)).not.toBeNull())
    expect(screen.queryByTestId("sales-summary-as-of")).toBeNull()
  })

  it("prints no read time when the summary failed (there are no figures to date)", async () => {
    const f = routeFetch()
    vi.stubGlobal("fetch", vi.fn(async (url: string) => String(url).includes("/sales/summary")
      ? ({ ok: false, status: 500, json: async () => ({ error: "summary_failed" }) } as any)
      : f(url)))
    render(<SalesDashboard />)
    await waitFor(() => expect(screen.queryByText(/Refreshed/)).not.toBeNull())
    expect(screen.queryByTestId("sales-summary-as-of")).toBeNull()
  })
})
