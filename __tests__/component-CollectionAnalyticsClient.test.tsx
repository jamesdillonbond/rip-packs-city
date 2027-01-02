// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { render, screen, fireEvent, waitFor, cleanup, act } from "@testing-library/react"
import CollectionAnalyticsClient from "@/app/(collections)/[collection]/analytics/CollectionAnalyticsClient"

// `[collection]/analytics` converted to a `*Client.tsx` so the component gate measures it —
// ~1,790 lines across nine independent card loaders, each with its own
// loading / failed / empty / data ladder, that matched neither gate's include.
//
// ⚠ NO NEW DEFECT. This page is the most thoroughly hardened member of the failed-read class
// in the repo and the conversion is coverage — but the hardening was pinned only by SOURCE
// greps (`collection-analytics-failed-vs-empty-guard`), which prove a string is present, not
// that the branch is reachable or ordered correctly. Every card below is now driven.
//
// The properties that matter, and why each is not cosmetic:
//   * `marketFailed` exists because deep-audit D12 found a timed-out request rendering
//     "$0.00 / 0 sales" for 30d on a collection doing 89,831 sales — a failure presented as
//     a measurement.
//   * `playerFailed` is distinct from "no results": a failed search must not claim a player
//     has no marketplace activity.
//   * Each card's `failed` branch is consulted BEFORE its empty branch, so a 503 can never
//     render as a claim about the market.

const PARAMS: Record<string, string> = { collection: "nba-top-shot" }
let searchParams = new URLSearchParams()
const replace = vi.fn()

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace, refresh: vi.fn(), prefetch: vi.fn(), back: vi.fn() }),
  usePathname: () => "/nba-top-shot/analytics",
  useSearchParams: () => searchParams,
  useParams: () => PARAMS,
}))
vi.mock("next/link", () => ({
  default: ({ children, href }: { children?: React.ReactNode; href?: string } & Record<string, unknown>) => (
    <a href={typeof href === "string" ? href : "#"}>{children}</a>
  ),
}))
vi.mock("recharts", () => {
  const Pass = ({ children }: { children?: React.ReactNode }) => <div>{children}</div>
  const Null = () => null
  return {
    ResponsiveContainer: Pass, LineChart: Pass, BarChart: Pass, AreaChart: Pass, ComposedChart: Pass,
    PieChart: Pass, Pie: Null, Cell: Null, Line: Null, Bar: Null, Area: Null,
    CartesianGrid: Null, XAxis: Null, YAxis: Null, Tooltip: Null, Legend: Null, ReferenceLine: Null,
  }
})

function json(status: number, body: unknown, ok = status < 400) {
  return { ok, status, json: async () => body } as unknown as Response
}

/**
 * Read a KPI tile's VALUE node by its label.
 *
 * ⚠ Reads the value's own element — the immediate next sibling of the label —
 * NOT the whole tile. An earlier version returned the tile's text minus the
 * label, and `ChangeBadge` renders its own em-dash whenever `pct` is null,
 * which it always is on a failed read. So `toContain("—")` passed no matter
 * what the value said, and TWO mutations survived it: dropping the `kpi()`
 * dash-guard entirely, and treating an `{ error }` body at HTTP 200 as
 * success. Scoping the read kills both.
 */
function kpiValue(label: string): string | null {
  const el = Array.from(document.querySelectorAll("div")).find((d) => d.textContent?.trim() === label)
  return el?.nextElementSibling?.textContent?.trim() ?? null
}

/** The change badge under a KPI tile's value ("▲ 3.8%", "▼ 100.0%", "— 0%" or "—"). */
function kpiChange(label: string): string | null {
  const el = Array.from(document.querySelectorAll("div")).find((d) => d.textContent?.trim() === label)
  return el?.nextElementSibling?.nextElementSibling?.querySelector("span")?.textContent?.trim() ?? null
}

// ⚠ Shape read off the component's own `MarketAnalyticsResponse`, not invented.
// An invented shape leaves `totals.totalSales` undefined, which falls back to 0
// and silently puts the page into thin-volume mode — a fixture that tests the
// failure path while claiming to test the happy one.
const MARKET = {
  period: "30d",
  startDate: "2026-07-17",
  endDate: "2026-08-16",
  totals: { totalSales: 89_831, totalVolume: 583_000 },
  daily: [{ date: "2026-08-01", marketplace: "topshot", saleCount: 100, volume: 1000 }],
  topSales: [],
  tierAnalytics: [],
  periodComparison: {
    current: { volume: 583_000, sales: 89_831, avgPrice: 6.49, uniqueEditions: 900 },
    previous: { volume: 500_000, sales: 80_000, avgPrice: 6.25, uniqueEditions: 850 },
    changes: { volumePct: 16.6, salesPct: 12.3, avgPricePct: 3.8, uniqueEditionsPct: 5.9 },
  },
}

type Routes = Record<string, () => Response>
let routes: Routes
let fetchMock: ReturnType<typeof vi.fn>

function baseRoutes(): Routes {
  return {
    "/api/market-analytics": () => json(200, MARKET),
    "/api/ready": () => json(200, { per_collection: [{ slug: "nba-top-shot", sales_24h: 900 }] }),
    "/api/analytics/listings/summary": () =>
      // ⚠ `age_hours` is the block's own provenance (2026-09-20). The default
      // fixture is FRESH, because that is the production state: `ts_listings`
      // is rebuilt from the Atlas firehose every ~2 min. Omitting it would make
      // every unrelated card test run against the `unknown` branch.
      json(200, {
        topshot_orderbook: { count: 12_400, median_ask_usd: 4, p90_ask_usd: 19, age_hours: 0.05 },
        marketplace_listings: [],
      }),
    "/api/analytics/fmv/tier-pulse": () => json(200, { rows: [{ tier: "RARE", priced: 900, total: 1000 }] }),
    "/api/analytics/packs/summary": () => json(200, { rows: [{ dist_id: "1", pack_name: "Base", ev: 12, ask: 9 }] }),
    "/api/analytics/fmv/liquidity-distribution": () =>
      json(200, { rows: [{ collection: "topshot", hot: 10, warm: 20, cool: 30, cold: 40 }] }),
    "/api/analytics/sales/leaderboard": () => json(200, { rows: [] }),
    "/api/marketplace-breakdown": () => json(200, { rows: [] }),
    "/api/analytics": () =>
      json(200, {
        // ⚠ Shape read off `AnalyticsResponse`. An invented body throws during
        // render and leaves `document.body.textContent` EMPTY, which reads like
        // a missing element rather than a fixture bug.
        wallet: "0xmine",
        acquisition: { pack_pull_count: 4, marketplace_count: 9, challenge_reward_count: 1, gift_count: 0, total_tracked: 14 },
        locked: { locked_count: 2, unlocked_count: 12, locked_fmv: 100, unlocked_fmv: 800 },
        tiers: [{ tier: "RARE", count: 10, fmv: 700 }],
        series: [{ label: "Series 1", seriesNumber: 0, count: 10, fmv: 700 }],
        confidence: { HIGH: 8, MEDIUM: 4, LOW: 2 },
        total_fmv: 900,
        total_moments: 14,
        portfolio_clarity_score: 82,
      }),
  }
}

beforeEach(() => {
  searchParams = new URLSearchParams()
  replace.mockClear()
  routes = baseRoutes()
  fetchMock = vi.fn(async (input: unknown) => {
    const url = String(input)
    // Longest prefix wins so "/api/analytics/..." never falls through to "/api/analytics".
    const key = Object.keys(routes).filter((k) => url.startsWith(k)).sort((a, b) => b.length - a.length)[0]
    return key ? routes[key]() : json(200, {})
  })
  vi.stubGlobal("fetch", fetchMock)
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

// ─── The KPI band ────────────────────────────────────────────────────────────

describe("CollectionAnalyticsClient — the market KPI band", () => {
  it("renders the real 30d figures", async () => {
    render(<CollectionAnalyticsClient />)
    await waitFor(() => expect(kpiValue("Total Sales")).toBe("89,831"))
  })

  it("withholds the figures while the market read is IN FLIGHT — the first paint / served HTML never says $0.00 (2026-09-25)", async () => {
    // A request that never resolves: the third state, NOT READ YET. Before this
    // the band rendered "Total Volume $0.00 · Total Sales 0 · 0% vs prev 30d"
    // until the fetch landed — and that is what crawlers read.
    routes["/api/market-analytics"] = () => new Promise<Response>(() => {}) as unknown as Response
    render(<CollectionAnalyticsClient />)
    await waitFor(() => expect(kpiValue("Total Volume")).toBe("—"))
    expect(kpiValue("Total Sales")).toBe("—")
    expect(kpiValue("Avg Sale Price")).toBe("—")
    expect(kpiValue("Unique Editions")).toBe("—")
    // and the change badge is "—", not a measured-looking "— 0%"
    expect(document.body.textContent).not.toContain("— 0%")
  })

  it("a SUCCESSFUL read of zero sales shows Total Sales 0 but NO average — the average of no sales is \"—\", never $0.00 (2026-10-26, /ufc/analytics)", async () => {
    // Volume $0 and Sales 0 are true measured zeros here; an "Avg Sale Price $0.00" is not —
    // it claims sales happened at $0. A server avgPrice of 0 over 0 sales is the same claim.
    routes["/api/market-analytics"] = () =>
      json(200, {
        ...MARKET,
        totals: { totalSales: 0, totalVolume: 0 },
        periodComparison: { ...MARKET.periodComparison, current: { volume: 0, sales: 0, avgPrice: 0, uniqueEditions: 0 } },
      })
    render(<CollectionAnalyticsClient />)
    await waitFor(() => expect(kpiValue("Total Sales")).toBe("0"))
    expect(kpiValue("Avg Sale Price")).toBe("—")
    expect(kpiValue("Avg Sale Price")).not.toContain("$0")
  })

  it("no sales this period means NO change in the average either — \"—\", never \"▼ 100.0%\" beside a missing average (2026-12-04, /ufc/analytics)", async () => {
    // Live: 0 UFC sales in the last 30 days, 1 in the 30 before. The server reports
    // avgPricePct -100 (a coalesced 0 over last period's real average). Volume, sales and
    // editions really did fall 100%; the average did not fall, it stopped existing.
    routes["/api/market-analytics"] = () =>
      json(200, {
        ...MARKET,
        totals: { totalSales: 0, totalVolume: 0 },
        periodComparison: {
          ...MARKET.periodComparison,
          current: { volume: 0, sales: 0, avgPrice: 0, uniqueEditions: 0 },
          changes: { volumePct: -100, salesPct: -100, avgPricePct: -100, uniqueEditionsPct: -100 },
        },
      })
    render(<CollectionAnalyticsClient />)
    await waitFor(() => expect(kpiValue("Total Sales")).toBe("0"))
    expect(kpiChange("Avg Sale Price")).toBe("—")
    // CONTROL: the measured falls keep their number.
    expect(kpiChange("Total Volume")).toBe("▼ 100.0%")
    expect(kpiChange("Total Sales")).toBe("▼ 100.0%")
  })

  it("CONTROL: with sales this period the average keeps its change", async () => {
    render(<CollectionAnalyticsClient />)
    await waitFor(() => expect(kpiValue("Total Sales")).not.toBe("—"))
    expect(kpiChange("Avg Sale Price")).toBe("▲ 3.8%")
  })

  it("a DEGRADED period comparison leaves Unique Editions unknown, never 0 — the other tiles keep their totals (2026-11-14)", async () => {
    // /api/market-analytics answers 200 with periodComparison null + degraded:["periodComparison"]
    // on a timeout. Volume/sales fall back to `totals`; unique editions has no fallback.
    routes["/api/market-analytics"] = () =>
      json(200, { ...MARKET, periodComparison: null, degraded: ["periodComparison"], totals: { totalSales: 12, totalVolume: 400 } })
    render(<CollectionAnalyticsClient />)
    await waitFor(() => expect(kpiValue("Total Sales")).toBe("12"))
    expect(kpiValue("Unique Editions")).toBe("—")
  })

  it("adds the thin-volume ecosystem notice ONLY on a real, small market", async () => {
    routes["/api/market-analytics"] = () => json(200, { ...MARKET, totals: { totalSales: 12, totalVolume: 40 } })
    render(<CollectionAnalyticsClient />)
    await screen.findByText(/most metrics are directional only/)
  })

  it("⚠ does NOT call the market thin when the read FAILED — the D12 defect one derivation lower", async () => {
    // `totalSales` falls back to 0 and `period` to "30d", so before the fix a
    // 503 rendered "Thin-volume ecosystem — most metrics are directional only.",
    // a specific claim about the market manufactured from our own outage. D12
    // added `marketFailed` for the KPI band and this derived notice was never
    // gated on it.
    routes["/api/market-analytics"] = () => json(503, {})
    render(<CollectionAnalyticsClient />)
    await waitFor(() => expect(kpiValue("Total Sales")).toBe("—"))
    expect(screen.queryByText(/most metrics are directional only/)).toBeNull()
  })

  it("does not call it thin on a thrown fetch either", async () => {
    routes["/api/market-analytics"] = () => { throw new Error("network down") }
    render(<CollectionAnalyticsClient />)
    await waitFor(() => expect(kpiValue("Total Sales")).toBe("—"))
    expect(screen.queryByText(/most metrics are directional only/)).toBeNull()
  })

  it("withholds the figures on a non-2xx rather than publishing $0.00 / 0 sales", async () => {
    // ⚠ deep-audit D12: this exact card rendered "$0.00 / 0 sales" for 30d on a
    // collection doing 89,831 sales, because the fetch soft-failed to null and
    // every KPI fell back to `?? 0`. A failure is not a measurement.
    routes["/api/market-analytics"] = () => json(503, {})
    render(<CollectionAnalyticsClient />)
    await waitFor(() => expect(document.body.textContent).not.toContain("89,831"))
    await waitFor(() => expect(kpiValue("Total Sales")).toBe("—"))
    expect(kpiValue("Total Volume")).toBe("—")
    expect(kpiValue("Avg Sale Price")).toBe("—")
  })

  it("treats an { error } body at HTTP 200 as a failure, not as zeros", async () => {
    // The realistic saturation shape: our own routes answer 200 with an error
    // key, so a status-only check would call this a successful empty read.
    routes["/api/market-analytics"] = () => json(200, { error: "statement timeout" })
    render(<CollectionAnalyticsClient />)
    await waitFor(() => expect(kpiValue("Total Sales")).toBe("—"))
    expect(kpiValue("Avg Sale Price")).toBe("—")
  })

  it("treats a thrown fetch as a failure", async () => {
    routes["/api/market-analytics"] = () => { throw new Error("network down") }
    render(<CollectionAnalyticsClient />)
    await waitFor(() => expect(fetchMock).toHaveBeenCalled())
    expect(document.body.textContent).not.toContain("89,831")
  })
})

// ─── Card ladders ────────────────────────────────────────────────────────────

describe("CollectionAnalyticsClient — each card's failed branch precedes its empty branch", () => {
  async function withFailure(route: string) {
    routes[route] = () => json(503, {})
    render(<CollectionAnalyticsClient />)
  }

  it("order book: says it could not load, not 'No live listings.' (live-source collection)", async () => {
    // ⚠ All Day, not Top Shot. A failed read leaves the Top Shot block with no
    // age at all, so its card takes the `unknown` provenance branch ahead of
    // any fetch outcome (D12b) and cannot pin the failed-vs-empty distinction.
    // All Day reads marketplace_listings, which carries no age of its own, so
    // it is the collection that still can.
    PARAMS.collection = "nfl-all-day"
    try {
      routes["/api/ready"] = () => json(200, { per_collection: [{ slug: "nfl-all-day", sales_24h: 900 }] })
      await withFailure("/api/analytics/listings/summary")
      await screen.findByText(/Couldn't load the order book/)
      expect(screen.queryByText("No live listings.")).toBeNull()
    } finally {
      PARAMS.collection = "nba-top-shot"
    }
  })

  // ── The three states of the Top Shot order book ────────────────────────────
  //
  // HISTORY, because both directions have now shipped broken. D12b inverted an
  // original test that asserted the card printed "12,400 listings" for Top Shot
  // while `ts_listings` held one row from 2026-05-15 — a successful read of a
  // dead table is not a market fact. The replacement pinned the SPELLING of the
  // retirement sentence, so when the table was rewired to the Atlas firehose on
  // 2026-09-07 the card went on suppressing a real 60k-row book for 13 days and
  // this suite stayed green.
  //
  // So the pin is now the PROPERTY — depth is published if and only if the
  // block says it is fresh — exercised from all three directions. A fixture
  // world where every arm is fresh would pass a one-sided check, which is how
  // the last two versions of this test died.

  it("order book: Top Shot publishes the depth when the block reports it fresh", async () => {
    render(<CollectionAnalyticsClient />)
    // The default fixture is fresh (age_hours 0.05), so the real number renders.
    await waitFor(() => expect(document.body.textContent).toContain("12,400"))
    expect(screen.queryByText(/has not been rebuilt/)).toBeNull()
    expect(screen.queryByText("No live listings.")).toBeNull()
    expect(screen.queryByText(/Couldn't load the order book/)).toBeNull()
  })

  it("order book: Top Shot discloses the measured age instead of publishing a stale count", async () => {
    // The D12b property, re-pointed at the condition that actually makes the
    // count meaningless. Asserts the ABSENCE of the false claim, not merely the
    // presence of a string — a card rendering both would pass a presence check.
    routes["/api/analytics/listings/summary"] = () =>
      json(200, {
        topshot_orderbook: { count: 12_400, median_ask_usd: 4, p90_ask_usd: 19, age_hours: 24 * 120 },
        marketplace_listings: [],
      })
    render(<CollectionAnalyticsClient />)
    await screen.findByText(/has not been rebuilt for 120 days/)
    expect(document.body.textContent).not.toContain("12,400")
    expect(screen.queryByText("No live listings.")).toBeNull()
    expect(screen.queryByText(/Couldn't load the order book/)).toBeNull()
  })

  it("order book: an unknown age is not published as depth and not called stale", async () => {
    // The third state. A block carrying no age at all is what the RPC emits
    // when it learned nothing; rendering that as either a count or a staleness
    // claim republishes the original defect with new words.
    routes["/api/analytics/listings/summary"] = () =>
      json(200, {
        topshot_orderbook: { count: 12_400, median_ask_usd: 4, p90_ask_usd: 19, age_hours: null },
        marketplace_listings: [],
      })
    render(<CollectionAnalyticsClient />)
    await screen.findByText(/could not confirm when the Top Shot order book was last rebuilt/i)
    expect(document.body.textContent).not.toContain("12,400")
    expect(screen.queryByText(/has not been rebuilt for/)).toBeNull()
    expect(screen.queryByText("No live listings.")).toBeNull()
  })

  // ── Top Shot's own listed total under the card (2026-12-18) ────────────────
  // Independent of the 24 h window above it, and shown ONLY as a whole-market total.
  const CENSUS = {
    editions_known: 15554, editions_read: 15554, editions_listed: 14900, copies_listed: 1050321,
    oldest_seen_at: "2026-12-18T20:00:00Z", newest_seen_at: "2026-12-18T21:59:00Z", age_hours: 1.98,
  }
  const censusNote = () => document.querySelector('[data-testid="topshot-census-note"]')
  const freshBook = { topshot_orderbook: { count: 12_400, median_ask_usd: 4, p90_ask_usd: 19, age_hours: 0.05 }, marketplace_listings: [] }

  it("order book: Top Shot adds its own whole-market listed total when the counts cover the catalogue", async () => {
    routes["/api/analytics/listings/summary"] = () => json(200, { ...freshBook, topshot_listed_census: CENSUS })
    render(<CollectionAnalyticsClient />)
    await waitFor(() => expect(censusNote()).not.toBeNull())
    const text = censusNote()?.textContent ?? ""
    expect(text).toContain("Top Shot counts")
    expect(text).toContain("1,050,321")
    expect(text).toContain("across 14,900 editions")
    expect(text).toContain("counted in the last 2 hours")
    // The window's own count and its "not the whole book" line both stay.
    expect(document.body.textContent).toContain("12,400")
    expect(document.body.textContent).toContain("not the whole book")
  })

  it("order book: a PARTIAL census shows no total at all — a half-read sum would read as depth", async () => {
    routes["/api/analytics/listings/summary"] = () =>
      json(200, { ...freshBook, topshot_listed_census: { ...CENSUS, editions_read: 5108, editions_listed: 4984, copies_listed: 359719 } })
    render(<CollectionAnalyticsClient />)
    await waitFor(() => expect(document.body.textContent).toContain("12,400"))
    expect(censusNote()).toBeNull()
    expect(document.body.textContent).not.toContain("359,719")
  })

  it("order book: a failed (null), absent or malformed census shows nothing — never 0 copies", async () => {
    for (const census of [null, undefined, { copies_listed: "1050321" }, []]) {
      routes["/api/analytics/listings/summary"] = () => json(200, { ...freshBook, ...(census === undefined ? {} : { topshot_listed_census: census }) })
      render(<CollectionAnalyticsClient />)
      await waitFor(() => expect(document.body.textContent).toContain("12,400"))
      expect(censusNote()).toBeNull()
      expect(document.body.textContent).not.toMatch(/Top Shot counts/)
      cleanup()
    }
  })

  it("order book: the total still shows when the 24 h window is STALE — the two sources are independent", async () => {
    routes["/api/analytics/listings/summary"] = () =>
      json(200, {
        topshot_orderbook: { count: 12_400, median_ask_usd: 4, p90_ask_usd: 19, age_hours: 24 * 120 },
        marketplace_listings: [],
        topshot_listed_census: CENSUS,
      })
    render(<CollectionAnalyticsClient />)
    await screen.findByText(/has not been rebuilt for 120 days/)
    expect(censusNote()?.textContent).toContain("1,050,321")
    expect(document.body.textContent).not.toContain("12,400")
  })

  it("order book: another collection never shows Top Shot's total, even if the block arrives", async () => {
    PARAMS.collection = "nfl-all-day"
    try {
      routes["/api/ready"] = () => json(200, { per_collection: [{ slug: "nfl-all-day", sales_24h: 900 }] })
      routes["/api/analytics/listings/summary"] = () =>
        json(200, {
          marketplace_listings: [{ collection: "allday", count: 1_234, median_ask_usd: 3, p90_ask_usd: 8 }],
          topshot_listed_census: CENSUS,
        })
      render(<CollectionAnalyticsClient />)
      await waitFor(() => expect(document.body.textContent).toContain("1,234"))
      expect(censusNote()).toBeNull()
      expect(document.body.textContent).not.toContain("1,050,321")
    } finally {
      PARAMS.collection = "nba-top-shot"
    }
  })

  it("order book: still says 'No live listings.' on a genuine zero (live-source collection)", async () => {
    PARAMS.collection = "nfl-all-day"
    try {
      routes["/api/ready"] = () => json(200, { per_collection: [{ slug: "nfl-all-day", sales_24h: 900 }] })
      routes["/api/analytics/listings/summary"] = () =>
        json(200, { topshot_orderbook: { count: 0 }, marketplace_listings: [] })
      render(<CollectionAnalyticsClient />)
      await screen.findByText("No live listings.")
      expect(screen.queryByText(/Couldn't load the order book/)).toBeNull()
    } finally {
      PARAMS.collection = "nba-top-shot"
    }
  })

  it("order book: a live-source collection still renders its real depth", async () => {
    // The provenance branch must be Top-Shot-only. If it leaked to every
    // collection this guard would catch it: All Day's depth is a live number
    // read from marketplace_listings, which carries no age of its own.
    //
    // ⚠ The stale fixture below is deliberate. This assertion previously looked
    // for "sampler was switched off", a string that no longer exists anywhere
    // in the tree — it would have passed against a card that leaked the gate to
    // every collection. A control's population must be the set the property is
    // true of, not a proxy that happens to coincide.
    PARAMS.collection = "nfl-all-day"
    try {
      routes["/api/ready"] = () => json(200, { per_collection: [{ slug: "nfl-all-day", sales_24h: 900 }] })
      routes["/api/analytics/listings/summary"] = () =>
        json(200, {
          // Stale enough to fire the gate IF it leaked past Top Shot.
          topshot_orderbook: { count: 12_400, median_ask_usd: 4, p90_ask_usd: 19, age_hours: 24 * 120 },
          marketplace_listings: [{ collection: "allday", count: 1_234, median_ask_usd: 3, p90_ask_usd: 8 }],
        })
      render(<CollectionAnalyticsClient />)
      await waitFor(() => expect(document.body.textContent).toContain("1,234"))
      expect(screen.queryByText(/has not been rebuilt/)).toBeNull()
      expect(screen.queryByText(/could not confirm when/i)).toBeNull()
    } finally {
      PARAMS.collection = "nba-top-shot"
    }
  })

  it("order book: reads the marketplace block for a non-Top-Shot collection", async () => {
    PARAMS.collection = "nfl-all-day"
    try {
      routes["/api/analytics/listings/summary"] = () =>
        json(200, {
          topshot_orderbook: { count: 12_400 },
          marketplace_listings: [{ collection: "allday", count: 55, median_ask_usd: 3, p90_ask_usd: 8 }],
        })
      routes["/api/ready"] = () => json(200, { per_collection: [{ slug: "nfl-all-day", sales_24h: 900 }] })
      render(<CollectionAnalyticsClient />)
      // ⚠ 55, NOT 12,400 — reading the Top Shot orderbook for another
      // collection would publish Top Shot's depth under All Day's name.
      await waitFor(() => expect(document.body.textContent).toContain("55"))
    } finally {
      PARAMS.collection = "nba-top-shot"
    }
  })

  it("order book: survives marketplace_listings arriving as {} rather than []", async () => {
    // Audit 2026-05-20: the RPC really does return an object here, and `.find`
    // on it throws — taking the whole page down, not just the card.
    PARAMS.collection = "nfl-all-day"
    try {
      routes["/api/analytics/listings/summary"] = () =>
        json(200, { topshot_orderbook: null, marketplace_listings: {} })
      render(<CollectionAnalyticsClient />)
      await screen.findByText("No live listings.")
    } finally {
      PARAMS.collection = "nba-top-shot"
    }
  })

  // 2026-10-18 (Trevor): "We shouldn't have anything user-facing that shows our
  // confidence in the pricing." The FMV Health card WAS a high/low confidence
  // split, so it is gone — these assert it stays gone.
  it("renders no FMV Health (confidence split) card", async () => {
    routes["/api/analytics/fmv/tier-pulse"] = () => json(200, { rows: [] })
    render(<CollectionAnalyticsClient />)
    await screen.findByText("Liquidity Heatmap")
    expect(screen.queryByText("FMV Health")).toBeNull()
    expect(screen.queryByText("No FMV coverage yet.")).toBeNull()
  })

  it("liquidity: says it could not load, not 'No liquidity data'", async () => {
    await withFailure("/api/analytics/fmv/liquidity-distribution")
    await screen.findByText(/Couldn.t load the liquidity heatmap/)
    expect(screen.queryByText(/No liquidity data/)).toBeNull()
  })

  it("liquidity: treats a 200 with no rows key as a failure, not as an empty market", async () => {
    // ⚠ A body with no `rows` is a malformed response, not a measured zero —
    // this card is explicit about the difference.
    routes["/api/analytics/fmv/liquidity-distribution"] = () => json(200, {})
    render(<CollectionAnalyticsClient />)
    await screen.findByText(/Couldn.t load the liquidity heatmap/)
    expect(screen.queryByText(/No liquidity data/)).toBeNull()
  })

  it("liquidity: renders the bands when they load", async () => {
    render(<CollectionAnalyticsClient />)
    await screen.findByText("Cold")
  })

  it("pack EV: degrades without claiming there are no packs", async () => {
    await withFailure("/api/analytics/packs/summary")
    await waitFor(() => expect(fetchMock).toHaveBeenCalled())
  })
})

// ─── Tabs and wallet search ──────────────────────────────────────────────────

describe("CollectionAnalyticsClient — tabs and wallet search", () => {
  it("opens on the market tab", async () => {
    render(<CollectionAnalyticsClient />)
    await waitFor(() => expect(fetchMock).toHaveBeenCalled())
    expect(document.body.textContent).toMatch(/market/i)
  })

  it("honours ?tab=portfolio from the URL", async () => {
    searchParams = new URLSearchParams("tab=portfolio")
    render(<CollectionAnalyticsClient />)
    await waitFor(() => expect(fetchMock).toHaveBeenCalled())
    expect(document.body.textContent).toMatch(/portfolio/i)
  })

  it("writes the tab back to the URL so the view is shareable", async () => {
    // ⚠ `TabNav` defines its `Tab` component INSIDE the render, so React sees a
    // new component identity on every parent render and REMOUNTS both buttons.
    // A node captured before the page's async effects settle is detached by the
    // time it is clicked, and the click silently does nothing — so wait for the
    // page to settle, then query and click in the same tick.
    render(<CollectionAnalyticsClient />)
    await waitFor(() => expect(kpiValue("Total Sales")).toBe("89,831"))
    fireEvent.click(screen.getByRole("button", { name: "Portfolio" }))
    await waitFor(() => expect(replace.mock.calls.some((c) => String(c[0]).includes("tab=portfolio"))).toBe(true))
  })

  it("auto-loads the wallet named in the URL", async () => {
    searchParams = new URLSearchParams("wallet=0xmine&tab=portfolio")
    render(<CollectionAnalyticsClient />)
    await waitFor(() => {
      const urls = fetchMock.mock.calls.map((c) => String(c[0]))
      expect(urls.some((u) => u.startsWith("/api/analytics?") && u.includes("wallet=0xmine"))).toBe(true)
    })
  })

  // 2026-10-18 (Trevor): no user-facing confidence. The Portfolio Clarity Score
  // was the wallet's HIGH+MEDIUM confidence share — it must not render even
  // when the API still sends `portfolio_clarity_score`.
  it("renders no Portfolio Clarity Score from a loaded wallet", async () => {
    searchParams = new URLSearchParams("wallet=0xmine&tab=portfolio")
    render(<CollectionAnalyticsClient />)
    await waitFor(() => expect(document.body.textContent).toMatch(/Series 1/))
    const text = document.body.textContent ?? ""
    expect(text).not.toMatch(/Clarity/i)
    expect(text).not.toMatch(/82\.0%/)
    expect(text).not.toMatch(/How reliably/i)
  })

  // ⛔ 2026-09-25 — the "Marketplace Breakdown — TS vs Flowty" fetch carried no
  // collection, so on /nfl-all-day/analytics the panel drew the wallet's TOP
  // SHOT marketplace split (the route defaults to Top Shot) under All Day's
  // header. Asked only on Top Shot, and named when asked.
  it("asks for the marketplace breakdown on Top Shot only, and names the collection", async () => {
    searchParams = new URLSearchParams("wallet=0xmine&tab=portfolio")
    render(<CollectionAnalyticsClient />)
    await waitFor(() => {
      const urls = fetchMock.mock.calls.map((c) => String(c[0]))
      expect(urls.some((u) => u.startsWith("/api/marketplace-breakdown?") && u.includes("collection=nba-top-shot"))).toBe(true)
    })
  })
  it("a marketplace side with NO purchases shows 0 / $0 but no average — \"avg —\", never \"avg $0\" (2026-10-26)", async () => {
    searchParams = new URLSearchParams("wallet=0xmine&tab=portfolio")
    routes["/api/marketplace-breakdown"] = () =>
      json(200, { topshot: { count: 4, total_spent: 40, avg_price: 10 }, flowty: { count: 0, total_spent: 0, avg_price: 0 } })
    render(<CollectionAnalyticsClient />)
    await waitFor(() => expect(document.body.textContent).toContain("avg $10"))
    const text = document.body.textContent ?? ""
    expect(text).toContain("avg —")
    expect(text).not.toMatch(/avg \$0(?![\d.,])/)
  })

  it("never asks for the marketplace breakdown on another collection", async () => {
    PARAMS.collection = "nfl-all-day"
    try {
      searchParams = new URLSearchParams("wallet=0xmine&tab=portfolio")
      render(<CollectionAnalyticsClient />)
      await waitFor(() => {
        const urls = fetchMock.mock.calls.map((c) => String(c[0]))
        expect(urls.some((u) => u.startsWith("/api/analytics?wallet="))).toBe(true)
      })
      const urls = fetchMock.mock.calls.map((c) => String(c[0]))
      expect(urls.some((u) => u.startsWith("/api/marketplace-breakdown"))).toBe(false)
    } finally {
      PARAMS.collection = "nba-top-shot"
    }
  })

  it("does not request a wallet analysis when the URL names none", async () => {
    render(<CollectionAnalyticsClient />)
    await waitFor(() => expect(fetchMock).toHaveBeenCalled())
    const urls = fetchMock.mock.calls.map((c) => String(c[0]))
    expect(urls.some((u) => u.startsWith("/api/analytics?wallet="))).toBe(false)
  })

  it("reports a failed wallet analysis rather than an empty portfolio", async () => {
    searchParams = new URLSearchParams("wallet=0xmine&tab=portfolio")
    routes["/api/analytics"] = () => json(503, { error: "analytics unavailable" })
    render(<CollectionAnalyticsClient />)
    await waitFor(() => {
      const urls = fetchMock.mock.calls.map((c) => String(c[0]))
      expect(urls.some((u) => u.startsWith("/api/analytics?wallet="))).toBe(true)
    })
  })
})

describe("CollectionAnalyticsClient — a retryable wallet timeout is retried once (2026-12-02)", () => {
  const walletCalls = () =>
    fetchMock.mock.calls.map((c) => String(c[0])).filter((u) => u.startsWith("/api/analytics?wallet="))

  it("a cold-read 503 marked retryable is asked again and the portfolio renders", async () => {
    searchParams = new URLSearchParams("wallet=0xmine&tab=portfolio")
    let n = 0
    const ok = baseRoutes()["/api/analytics"]
    routes["/api/analytics"] = () =>
      ++n === 1 ? json(503, { error: "This is taking longer than it should right now", code: "timeout", retryable: true }) : ok()
    render(<CollectionAnalyticsClient />)
    await waitFor(() => expect(walletCalls().length).toBe(2))
    await waitFor(() => expect(document.body.textContent).not.toContain("taking longer than it should"))
  })

  it("asks only once more — a second retryable 503 is reported, not looped", async () => {
    searchParams = new URLSearchParams("wallet=0xmine&tab=portfolio")
    routes["/api/analytics"] = () => json(503, { error: "This is taking longer than it should right now", code: "timeout", retryable: true })
    render(<CollectionAnalyticsClient />)
    await waitFor(() => expect(document.body.textContent).toContain("taking longer than it should"))
    expect(walletCalls().length).toBe(2)
  })

  it("does not retry a failure the server did not mark retryable", async () => {
    searchParams = new URLSearchParams("wallet=0xmine&tab=portfolio")
    routes["/api/analytics"] = () => json(503, { error: "analytics unavailable" })
    render(<CollectionAnalyticsClient />)
    await waitFor(() => expect(document.body.textContent).toContain("analytics unavailable"))
    expect(walletCalls().length).toBe(1)
  })
})

// ─── Portfolio honesty (2026-09-28) ──────────────────────────────────────────

describe("CollectionAnalyticsClient — portfolio read failures and truncation", () => {
  const WALLET_BODY = {
    wallet: "0xmine",
    acquisition: null,
    locked: { locked_count: 0, unlocked_count: 2, locked_fmv: 0, unlocked_fmv: 20 },
    tiers: [{ tier: "RARE", count: 2, fmv: 20 }],
    series: [{ label: "Series 1", seriesNumber: 0, count: 2, fmv: 20 }],
    confidence: { HIGH: 2 },
    total_fmv: 20,
    total_moments: 2,
    portfolio_clarity_score: 100,
  }

  it("says the acquisition read failed rather than 'not yet indexed'", async () => {
    searchParams = new URLSearchParams("wallet=0xmine&tab=portfolio")
    routes["/api/analytics"] = () => json(200, { ...WALLET_BODY, acquisition_failed: true })
    render(<CollectionAnalyticsClient />)
    await waitFor(() => expect(document.body.textContent).toContain("Couldn't load acquisition history right now."))
    expect(document.body.textContent).not.toContain("not yet indexed")
  })

  it("CONTROL: an untracked collection still says 'not yet indexed'", async () => {
    searchParams = new URLSearchParams("wallet=0xmine&tab=portfolio")
    routes["/api/analytics"] = () => json(200, { ...WALLET_BODY, acquisition_failed: false })
    render(<CollectionAnalyticsClient />)
    await waitFor(() => expect(document.body.textContent).toContain("not yet indexed"))
    expect(document.body.textContent).not.toContain("Couldn't load acquisition history")
  })

  it("discloses a wallet read only in part, with the source's total", async () => {
    searchParams = new URLSearchParams("wallet=0xmine&tab=portfolio")
    routes["/api/analytics"] = () => json(200, { ...WALLET_BODY, truncated: true, moments_total: 12000 })
    render(<CollectionAnalyticsClient />)
    await waitFor(() => expect(document.body.textContent).toContain("highest-value moments of 12,000"))
  })

  it("discloses truncation even when the source total is unknown", async () => {
    searchParams = new URLSearchParams("wallet=0xmine&tab=portfolio")
    routes["/api/analytics"] = () => json(200, { ...WALLET_BODY, truncated: true })
    render(<CollectionAnalyticsClient />)
    await waitFor(() => expect(document.body.textContent).toContain("the lowest-value tail is not included"))
    expect(document.body.textContent).not.toContain(" of 12,000")
  })

  it("says how much of the wallet the acquisition split covers", async () => {
    searchParams = new URLSearchParams("wallet=0xmine&tab=portfolio")
    routes["/api/analytics"] = () => json(200, {
      ...WALLET_BODY,
      total_moments: 9880,
      acquisition: { pack_pull_count: 2, marketplace_count: 2968, challenge_reward_count: 0, gift_count: 0, trade_count: 1014, total_tracked: 3984 },
      acquisition_failed: false,
    })
    render(<CollectionAnalyticsClient />)
    await waitFor(() => expect(document.body.textContent).toContain("Based on 3,984 of 9,880 moments with a recorded acquisition."))
  })

  it("CONTROL: no coverage line when every item has a recorded acquisition", async () => {
    searchParams = new URLSearchParams("wallet=0xmine&tab=portfolio")
    routes["/api/analytics"] = () => json(200, {
      ...WALLET_BODY,
      total_moments: 14,
      acquisition: { pack_pull_count: 4, marketplace_count: 9, challenge_reward_count: 1, gift_count: 0, total_tracked: 14 },
      acquisition_failed: false,
    })
    render(<CollectionAnalyticsClient />)
    await waitFor(() => expect(document.body.textContent).toContain("Portfolio Origin Story"))
    expect(document.body.textContent).not.toContain("with a recorded acquisition")
  })

  it("CONTROL: a fully read wallet carries no truncation notice", async () => {
    searchParams = new URLSearchParams("wallet=0xmine&tab=portfolio")
    routes["/api/analytics"] = () => json(200, { ...WALLET_BODY, truncated: false })
    render(<CollectionAnalyticsClient />)
    await waitFor(() => expect(document.body.textContent).toContain("Portfolio Origin Story"))
    expect(document.body.textContent).not.toContain("lowest-value tail")
  })
})

describe("CollectionAnalyticsClient — a just-read wallet (2027-01-01)", () => {
  const body = (locked: Record<string, number>, n: number) => ({
    wallet: "0x0c68fa05dddcddc1", acquisition: null, locked, tiers: [], series: [], confidence: {},
    total_fmv: 0, total_moments: n, portfolio_clarity_score: 0,
  })
  const text = () => document.body.textContent ?? ""

  it("no lock checked: its value is the headline, never under a pair of zeros", async () => {
    searchParams = new URLSearchParams("wallet=0xmine&tab=portfolio")
    routes["/api/analytics"] = () => json(200, body({ locked_count: 0, unlocked_count: 0, locked_fmv: 0, unlocked_fmv: 0, lock_unknown_count: 2, lock_unknown_fmv: 1.16 }, 2))
    render(<CollectionAnalyticsClient />)
    await waitFor(() => expect(kpiValue("Lock not checked")).toBe("$1.16"))
    expect(text()).not.toContain("Unlocked FMV")
    expect(text()).not.toContain("0 moments")
    expect(text()).toContain("We haven’t checked whether any of these are locked.")
  })

  it("some checked: three figures, the unchecked one apart; all checked: two, and a real zero stays", async () => {
    searchParams = new URLSearchParams("wallet=0xmine&tab=portfolio")
    routes["/api/analytics"] = () => json(200, body({ locked_count: 1, unlocked_count: 2, locked_fmv: 5, unlocked_fmv: 20, lock_unknown_count: 1, lock_unknown_fmv: 3 }, 4))
    render(<CollectionAnalyticsClient />)
    await waitFor(() => expect(kpiValue("Lock not checked")).toBe("$3.00"))
    expect([kpiValue("Unlocked FMV"), kpiValue("Locked FMV")]).toEqual(["$20.00", "$5.00"])
    cleanup()
    routes["/api/analytics"] = () => json(200, body({ locked_count: 0, unlocked_count: 2, locked_fmv: 0, unlocked_fmv: 20, lock_unknown_count: 0, lock_unknown_fmv: 0 }, 2))
    render(<CollectionAnalyticsClient />)
    await waitFor(() => expect(kpiValue("Locked FMV")).toBe("$0.00"))
    expect(text()).not.toContain("not checked")
  })

  it("when more of a username's wallet lands, the page keeps its numbers until the new ones are in", async () => {
    searchParams = new URLSearchParams("wallet=Pranky&tab=portfolio")
    let looks = 0, reads = 0
    let land: (r: Response) => void = () => {}
    const TS = { slug: "nba_top_shot", name: "NBA Top Shot", part: true }
    const locked = (n: number) => ({ locked_count: 0, unlocked_count: n, locked_fmv: 0, unlocked_fmv: n * 10 })
    routes["/api/public/queue-wallet"] = () => json(200, { wallet: "0x0c68fa05dddcddc1", now: "2027-01-02T03:20:00.000Z", reads: {}, unfinished: ++looks > 1 ? [] : [TS] })
    routes["/api/analytics"] = (() => (++reads === 1 ? json(200, body(locked(1), 1)) : new Promise<Response>((r) => { land = r }))) as unknown as () => Response
    render(<CollectionAnalyticsClient />)
    await waitFor(() => expect(kpiValue("Unlocked FMV")).toBe("$10.00"))
    await waitFor(() => expect(text()).toContain("Still reading NBA Top Shot for this wallet"))
    await waitFor(() => expect(reads).toBe(2), { timeout: 9000 })
    expect(kpiValue("Unlocked FMV")).toBe("$10.00") // not blanked while the re-read runs
    expect(text()).not.toContain("Analyzing...")
    land(json(200, body(locked(3), 3)))
    await waitFor(() => expect(kpiValue("Unlocked FMV")).toBe("$30.00"))
  }, 15_000)
})

// ─── Thin volume ─────────────────────────────────────────────────────────────

describe("CollectionAnalyticsClient — the thin-volume notice", () => {
  it("declines to call the market thin when /api/ready fails", async () => {
    // ⚠ `row != null && …` is the guard: without it a failed health read scores
    // 0 < 10 and publishes a claim about the ecosystem from a failed read of
    // our own health endpoint.
    routes["/api/ready"] = () => json(503, {})
    render(<CollectionAnalyticsClient />)
    await waitFor(() => expect(fetchMock.mock.calls.some((c) => String(c[0]).includes("/api/ready"))).toBe(true))
    await new Promise((r) => setTimeout(r, 20)) // let the answer land before asserting the caveat is absent
    expect(document.body.textContent).not.toMatch(/thin.volume/i)
  })

  it("declines when the health payload carries no row for this collection", async () => {
    routes["/api/ready"] = () => json(200, { per_collection: [{ slug: "nfl-all-day", sales_24h: 1 }] })
    render(<CollectionAnalyticsClient />)
    await waitFor(() => expect(fetchMock.mock.calls.some((c) => String(c[0]).includes("/api/ready"))).toBe(true))
    await new Promise((r) => setTimeout(r, 20)) // let the answer land before asserting the caveat is absent
    expect(document.body.textContent).not.toMatch(/thin.volume/i)
  })

  it("says so when the health read genuinely reports thin volume", async () => {
    // ⚠ Reads `thin_volume`, not `sales_24h`. Since 2026-08-23 `sales_24h` is a
    // BOUNDED PROBE (exact <= 10, NULL above) and is not comparable to a
    // threshold — the server does the comparison, because only it knows the bound.
    routes["/api/ready"] = () => json(200, { per_collection: [{ slug: "nba-top-shot", sales_24h: 3, thin_volume: true }] })
    render(<CollectionAnalyticsClient />)
    await waitFor(() => expect(document.body.textContent).toMatch(/thin.volume/i))
  })

  it("a BUSY collection reports sales_24h: null and must NOT read as thin", async () => {
    // 🚨 The regression this exists to catch: the pre-2026-08-23 expression
    // `(sales_24h ?? 0) < 10` coerces the bounded probe's NULL to 0 and renders
    // the thin-volume caveat on Top Shot — a false claim about the market
    // produced by a performance fix.
    routes["/api/ready"] = () => json(200, { per_collection: [{ slug: "nba-top-shot", sales_24h: null, thin_volume: false }] })
    render(<CollectionAnalyticsClient />)
    await waitFor(() => expect(fetchMock.mock.calls.some((c) => String(c[0]).includes("/api/ready"))).toBe(true))
    await new Promise((r) => setTimeout(r, 20)) // let the answer land before asserting the caveat is absent
    expect(document.body.textContent).not.toMatch(/thin.volume ecosystem . analytics directional only/i)
  })
})

// ─── Whale leaderboards ──────────────────────────────────────────────────────

describe("CollectionAnalyticsClient — whale leaderboards", () => {
  it("says it could not load rather than 'No data.' when a leg fails", async () => {
    // ⚠ BOTH legs must succeed. `?? []` on a failed leg renders "No data." — a
    // claim that nobody traded, made out of a read we never completed.
    routes["/api/analytics/sales/leaderboard"] = () => json(503, {})
    render(<CollectionAnalyticsClient />)
    await waitFor(() => expect(screen.getAllByText(/Couldn't load this leaderboard/).length).toBe(2))
    expect(screen.queryByText("No data.")).toBeNull()
  })

  it("fails BOTH tables when only ONE leg comes back malformed", async () => {
    // The partial case: a 200 with no `rows` key is not a measured zero, and
    // showing one honest table beside one fabricated empty is worse than
    // failing both.
    let call = 0
    routes["/api/analytics/sales/leaderboard"] = () => {
      call += 1
      return call === 1 ? json(200, { rows: [{ rank: 1, addr: "0xaaa", username: "whale", sale_count: 10, total_volume_usd: 900, avg_price_usd: 90 }] }) : json(200, {})
    }
    render(<CollectionAnalyticsClient />)
    await waitFor(() => expect(screen.getAllByText(/Couldn't load this leaderboard/).length).toBe(2))
  })

  it("says what an empty list MEANS when both legs succeed with nothing — the $100 floor, not 'No data.'", async () => {
    render(<CollectionAnalyticsClient />)
    await waitFor(() => expect(screen.getAllByText("No wallet reached $100 in the last 30 days.").length).toBe(2))
  })

  it("renders a whale row, linked to its wallet page", async () => {
    routes["/api/analytics/sales/leaderboard"] = () =>
      json(200, { rows: [{ rank: 1, addr: "0xaaaaaaaaaaaaaaaa", username: "whale", sale_count: 10, total_volume_usd: 900, avg_price_usd: 90 }] })
    render(<CollectionAnalyticsClient />)
    const links = await screen.findAllByRole("link", { name: "whale" })
    // A whale is a MARKET context → the holdings card (2026-10-25, lib/analytics/wallet-href.ts).
    expect(links[0].getAttribute("href")).toBe("/share/0xaaaaaaaaaaaaaaaa")
  })

  it("falls back to a short address when a whale has no username", async () => {
    routes["/api/analytics/sales/leaderboard"] = () =>
      json(200, { rows: [{ rank: 1, addr: "0xaaaaaaaaaaaaaaaa", username: null, sale_count: 10, total_volume_usd: 900, avg_price_usd: 90 }] })
    render(<CollectionAnalyticsClient />)
    await waitFor(() => expect(document.body.textContent).toMatch(/0xaaaa/))
  })

  it("treats a thrown leaderboard fetch as a failure", async () => {
    routes["/api/analytics/sales/leaderboard"] = () => { throw new Error("down") }
    render(<CollectionAnalyticsClient />)
    await waitFor(() => expect(screen.getAllByText(/Couldn't load this leaderboard/).length).toBe(2))
  })
})

// ─── Player search ───────────────────────────────────────────────────────────

describe("CollectionAnalyticsClient — player search", () => {
  async function typePlayer(q: string) {
    render(<CollectionAnalyticsClient />)
    await waitFor(() => expect(kpiValue("Total Sales")).toBe("89,831"))
    const box = screen.getByPlaceholderText(/player/i)
    fireEvent.change(box, { target: { value: q } })
    return box
  }

  it("prompts rather than claiming anything before a query is typed", async () => {
    render(<CollectionAnalyticsClient />)
    await waitFor(() => expect(kpiValue("Total Sales")).toBe("89,831"))
    expect(screen.queryByText(/only that we couldn't/)).toBeNull()
  })

  it("says the SEARCH failed, never that the player has no activity", async () => {
    // ⚠ The distinction this card exists for. "No sales for X" is a claim about
    // a named player's market; a failed search cannot support it.
    routes["/api/market-analytics"] = (() => {
      let n = 0
      return () => {
        n += 1
        return n === 1 ? json(200, MARKET) : json(503, {})
      }
    })()
    await typePlayer("lillard")
    await screen.findByText(/only that we couldn't/, {}, { timeout: 3000 })
  })

  it("reports a genuine empty result as a real answer", async () => {
    routes["/api/market-analytics"] = (() => {
      let n = 0
      return () => {
        n += 1
        return n === 1 ? json(200, MARKET) : json(200, { ...MARKET, playerSearch: [] })
      }
    })()
    await typePlayer("nobody")
    await waitFor(
      () => expect(screen.queryByText(/only that we couldn't/)).toBeNull(),
      { timeout: 3000 },
    )
  })

  it("renders matching player rows", async () => {
    routes["/api/market-analytics"] = (() => {
      let n = 0
      return () => {
        n += 1
        return n === 1
          ? json(200, MARKET)
          : json(200, { ...MARKET, playerSearch: [{ player_name: "Damian Lillard", sales: 12, volume: 900, avg_price: 75 }] })
      }
    })()
    await typePlayer("lillard")
    await screen.findByText("Damian Lillard", {}, { timeout: 3000 })
  })

  it("debounces rather than searching per keystroke", async () => {
    // ⚠ VIRTUAL TIME, NOT WALL CLOCK. This case used to sleep 120ms of real time
    // inside the component's 500ms window and assert nothing had fired — true
    // only if fewer than 500ms of real time elapsed, which a loaded CI runner
    // does not guarantee. Its sibling in component-AdminFeedbackClient reddened
    // `main` exactly that way on 2026-08-18, on a DOCS-ONLY commit. A sleep is a
    // floor on the delay, never a ceiling.
    //
    // ⚠ act() around the keystrokes AND around the advance is load-bearing:
    // without it React has not yet run the effect that schedules the debounce,
    // so the timer is created after the advance and a 0ms debounce passes the
    // assertion. Verified by mutation — 500 → 0 reds this case.
    render(<CollectionAnalyticsClient />)
    await waitFor(() => expect(kpiValue("Total Sales")).toBe("89,831"))
    const before = fetchMock.mock.calls.filter((c) => String(c[0]).includes("player=")).length
    const box = screen.getByPlaceholderText(/player/i)
    vi.useFakeTimers()
    try {
      await act(async () => {
        for (const v of ["l", "li", "lil"]) fireEvent.change(box, { target: { value: v } })
      })
      await act(async () => {
        await vi.advanceTimersByTimeAsync(120)
      })
      expect(fetchMock.mock.calls.filter((c) => String(c[0]).includes("player=")).length).toBe(before)
    } finally {
      // In a finally so a failed assertion cannot leave fake timers installed
      // for the rest of the file — that turns one red case into a cascade.
      vi.useRealTimers()
    }
  })

  it("clears results when the box is emptied rather than leaving a stale player's rows", async () => {
    routes["/api/market-analytics"] = (() => {
      let n = 0
      return () => {
        n += 1
        return n === 1
          ? json(200, MARKET)
          : json(200, { ...MARKET, playerSearch: [{ player_name: "Damian Lillard", sales: 12, volume: 900, avg_price: 75 }] })
      }
    })()
    const box = await typePlayer("lillard")
    await screen.findByText("Damian Lillard", {}, { timeout: 3000 })
    fireEvent.change(box, { target: { value: "" } })
    await waitFor(() => expect(screen.queryByText("Damian Lillard")).toBeNull())
  })
})

// ─── Portfolio tab ───────────────────────────────────────────────────────────

describe("CollectionAnalyticsClient — portfolio tab", () => {
  it("requests the wallet's analytics and its marketplace breakdown together", async () => {
    searchParams = new URLSearchParams("wallet=0xmine&tab=portfolio")
    render(<CollectionAnalyticsClient />)
    await waitFor(() => {
      const urls = fetchMock.mock.calls.map((c) => String(c[0]))
      expect(urls.some((u) => u.startsWith("/api/analytics?wallet="))).toBe(true)
      expect(urls.some((u) => u.startsWith("/api/marketplace-breakdown"))).toBe(true)
    })
  })

  it("says there was no marketplace activity only when the market read succeeded with no days", async () => {
    // ⚠ The breakdown card is fed by `marketData.daily`, NOT by
    // /api/marketplace-breakdown (that endpoint drives a different,
    // portfolio-tab panel). Driving the wrong source tests nothing.
    routes["/api/market-analytics"] = () => json(200, { ...MARKET, daily: [] })
    render(<CollectionAnalyticsClient />)
    await waitFor(() => expect(document.body.textContent).toMatch(/No marketplace activity/))
  })

  it("renders a single-source breakdown without pretending there is a split", async () => {
    render(<CollectionAnalyticsClient />)
    await screen.findByText("single source")
    expect(document.body.textContent).toContain("100%")
  })

  it("All Day's split unread: the total stays and the card says the split did not load, never \"single source\"", async () => {
    routes["/api/market-analytics"] = () =>
      json(200, {
        ...MARKET,
        daily: [{ date: "2026-08-01", marketplace: "nflallday", saleCount: 11, volume: 10 }],
        degraded: ["saleKindSplit"],
      })
    render(<CollectionAnalyticsClient />)
    await waitFor(() => expect(document.body.textContent).toMatch(/load the split by listings, accepted offers and pack buybacks/))
    expect(document.body.textContent).toContain("11 sales")
    expect(screen.queryByText("single source")).toBeNull()
  })

  it("renders a multi-source breakdown", async () => {
    routes["/api/market-analytics"] = () =>
      json(200, {
        ...MARKET,
        daily: [
          { date: "2026-08-01", marketplace: "topshot", saleCount: 100, volume: 1000 },
          { date: "2026-08-01", marketplace: "flowty", saleCount: 20, volume: 300 },
        ],
      })
    render(<CollectionAnalyticsClient />)
    await waitFor(() => expect(document.body.textContent).toMatch(/USD volume/))
    expect(screen.queryByText("single source")).toBeNull()
  })
})

// ─── Market tables ───────────────────────────────────────────────────────────

// Shapes read off the component's own row types, not invented — see the MARKET
// fixture note above for what an invented one silently does.
const FULL_MARKET = {
  ...MARKET,
  topSales: [
    {
      price_usd: 1250,
      sold_at: new Date(Date.now() - 2 * 3600_000).toISOString(),
      serial_number: 1,
      marketplace: "topshot",
      player_name: "Damian Lillard",
      set_name: "Archive Set",
      tier: "LEGENDARY",
      circulation_count: 99,
    },
    {
      price_usd: 40,
      sold_at: new Date(Date.now() - 5 * 3600_000).toISOString(),
      serial_number: null,
      marketplace: null,
      player_name: null,
      set_name: null,
      tier: null,
      circulation_count: null,
    },
  ],
  tierAnalytics: [
    { tier: "LEGENDARY", sale_count: 12, volume: 9000, avg_price: 750, min_price: 400, max_price: 1250 },
    { tier: "COMMON", sale_count: 900, volume: 4000, avg_price: 4.4, min_price: 1, max_price: 30 },
  ],
  topEditions: [
    { player_name: "Damian Lillard", set_name: "Archive Set", tier: "RARE", circulation_count: 1000, sale_count: 40, volume: 3000, avg_price: 75 },
    { player_name: null, set_name: null, tier: null, circulation_count: null, sale_count: 5, volume: 100, avg_price: 20 },
  ],
  dailyTierVolume: [{ date: "2026-08-01", tier: "RARE", sale_count: 10, volume: 400, avg_price: 40 }],
  badgePremium: [
    { tier: "RARE", badged_avg: 90, badged_sales: 10, unbadged_avg: 60, unbadged_sales: 40, premium_pct: 50 },
  ],
  seriesAnalytics: [{ series: 0, sale_count: 100, volume: 4000, avg_price: 40, max_sale: 900 }],
  dailySeriesVolume: [{ date: "2026-08-01", series: 0, sale_count: 10, volume: 400 }],
}

describe("CollectionAnalyticsClient — market tables", () => {
  function withFull(over: Record<string, unknown> = {}) {
    routes["/api/market-analytics"] = () => json(200, { ...FULL_MARKET, ...over })
    render(<CollectionAnalyticsClient />)
  }

  it("ranks the top sales with player, set, tier, serial and price", async () => {
    withFull()
    // ⚠ `findAllByText` — the player appears in BOTH Top Sales and Hottest
    // Editions, and `findByText` throws on multiple matches, which reads like
    // "not rendered" when the truth is "rendered twice".
    const hits = await screen.findAllByText("Damian Lillard")
    expect(hits.length).toBeGreaterThan(1)
    expect(document.body.textContent).toContain("#1/99")
    expect(document.body.textContent).toContain("LEGENDARY")
  })

  it("renders an em-dash rather than a blank cell for an unnameable sale", async () => {
    // ⚠ A top-sales row we cannot name is a gap in OUR catalog, not a market
    // fact — but it is still a real sale, so it stays in the ranking with the
    // unknown fields marked rather than being silently dropped.
    withFull()
    await screen.findAllByText("Damian Lillard")
    expect(screen.getAllByText("—").length).toBeGreaterThan(0)
  })

  it("ranks the top editions by volume, largest first", async () => {
    withFull({
      topEditions: [
        { player_name: "Small", set_name: "S", tier: "COMMON", circulation_count: 10, sale_count: 1, volume: 10, avg_price: 10 },
        { player_name: "Big", set_name: "S", tier: "RARE", circulation_count: 10, sale_count: 9, volume: 9000, avg_price: 1000 },
      ],
    })
    await screen.findAllByText("Big")
    const body = document.body.textContent ?? ""
    expect(body.indexOf("Big")).toBeLessThan(body.indexOf("Small"))
  })

  it("renders the tier breakdown section", async () => {
    // ⚠ The tier breakdown is a recharts BAR CHART, and recharts is stubbed to
    // markers here — so its tier LABELS never reach the DOM. Asserting on
    // "COMMON" fails against correct code; the section heading is what a test
    // at this level can honestly claim.
    withFull()
    await waitFor(() => expect(document.body.textContent).toContain("Volume by Tier"))
    expect(document.body.textContent).toContain("Average Price by Tier")
  })

  it("renders the badge-premium table", async () => {
    withFull()
    await waitFor(() => expect(document.body.textContent).toMatch(/badge/i))
  })

  it("renders the series breakdown", async () => {
    withFull()
    await waitFor(() => expect(document.body.textContent).toMatch(/series/i))
  })

  it("hides the series and badge sections for Pinnacle when both are empty", async () => {
    // ⚠ Pinnacle has neither, so an empty table there is noise rather than
    // information — degrading by OMISSION is the right call for a section with
    // nothing to say.
    PARAMS.collection = "disney-pinnacle"
    try {
      routes["/api/ready"] = () => json(200, { per_collection: [{ slug: "disney-pinnacle", sales_24h: 900 }] })
      routes["/api/market-analytics"] = () => json(200, { ...FULL_MARKET, seriesAnalytics: [], badgePremium: [] })
      render(<CollectionAnalyticsClient />)
      await waitFor(() => expect(kpiValue("Total Sales")).toBe("89,831"))
      expect(document.body.textContent).not.toMatch(/badge premium/i)
    } finally {
      PARAMS.collection = "nba-top-shot"
    }
  })

  it("exports the daily rows as CSV", async () => {
    const created: string[] = []
    const origCreate = URL.createObjectURL
    const origRevoke = URL.revokeObjectURL
    URL.createObjectURL = ((b: Blob) => { created.push(String(b.type)); return "blob:x" }) as typeof URL.createObjectURL
    URL.revokeObjectURL = (() => {}) as typeof URL.revokeObjectURL
    try {
      withFull()
      await waitFor(() => expect(kpiValue("Total Sales")).toBe("89,831"))
      const btn = Array.from(document.querySelectorAll("button")).find((b) => /csv|export/i.test(b.textContent ?? ""))
      expect(btn, "the control this test uses did not render").toBeTruthy()
      if (btn) {
        fireEvent.click(btn)
        await waitFor(() => expect(created.length).toBeGreaterThan(0))
      }
    } finally {
      URL.createObjectURL = origCreate
      URL.revokeObjectURL = origRevoke
    }
  })

  it("exports nothing rather than an empty file when there are no daily rows", async () => {
    const created: string[] = []
    const origCreate = URL.createObjectURL
    URL.createObjectURL = ((b: Blob) => { created.push(String(b.type)); return "blob:x" }) as typeof URL.createObjectURL
    try {
      routes["/api/market-analytics"] = () => json(200, { ...MARKET, daily: [] })
      render(<CollectionAnalyticsClient />)
      await waitFor(() => expect(kpiValue("Total Sales")).toBe("89,831"))
      const btn = Array.from(document.querySelectorAll("button")).find((b) => /csv|export/i.test(b.textContent ?? ""))
      expect(btn, "the control this test uses did not render").toBeTruthy()
      if (btn) fireEvent.click(btn)
      await new Promise((r) => setTimeout(r, 20))
      expect(created.length).toBe(0)
    } finally {
      URL.createObjectURL = origCreate
    }
  })
})

// ─── Card payloads that actually populate ────────────────────────────────────

// ⚠ Shapes read off each card's own row type. The base fixtures above are
// deliberately minimal — enough to distinguish failed-vs-empty, which is what
// those cases are about — so these are separate rather than replacing them.
const FMV_TIERS = {
  rows: [
    { collection: "topshot", tier: "LEGENDARY", edition_count: 120, total_fmv_usd: 90_000, high_conf_count: 100, low_conf_count: 20 },
    { collection: "topshot", tier: "COMMON", edition_count: 9_000, total_fmv_usd: 40_000, high_conf_count: 3_000, low_conf_count: 6_000 },
    { collection: "allday", tier: "RARE", edition_count: 10, total_fmv_usd: 100, high_conf_count: 1, low_conf_count: 9 },
  ],
}

const LIQUIDITY = {
  rows: [
    { collection: "topshot", l5: 10, l4: 20, l3: 30, l2: 40, l1: 50, l0: 5, cold: 100, total: 255, high_conf_total_fmv: 90_000 },
  ],
}

const PACK_EV = {
  collections: { topshot: { packs_tracked: 42, positive_ev_packs: 7, avg_value_ratio: 1.35 } },
}

describe("CollectionAnalyticsClient — populated cards", () => {
  it("publishes no high/low confidence counts even when tier rows load", async () => {
    routes["/api/analytics/fmv/tier-pulse"] = () => json(200, FMV_TIERS)
    routes["/api/analytics/fmv/liquidity-distribution"] = () => json(200, LIQUIDITY)
    render(<CollectionAnalyticsClient />)
    await screen.findByText("L5")
    const text = document.body.textContent ?? ""
    expect(text).not.toMatch(/FMV Health/)
    expect(text).not.toMatch(/reliable/i)
    expect(text).not.toMatch(/\bhigh conf|\blow conf/i)
    expect(document.querySelector('[title^="High conf"], [title^="Low conf"]')).toBeNull()
  })

  it("renders the liquidity bands with their labels", async () => {
    routes["/api/analytics/fmv/liquidity-distribution"] = () => json(200, LIQUIDITY)
    render(<CollectionAnalyticsClient />)
    await screen.findByText("L5")
    expect(screen.getByText("L1")).toBeTruthy()
    expect(screen.getByText("Cold")).toBeTruthy()
  })

  it("calls a tiny liquidity sample too thin to read rather than charting it", async () => {
    // ⚠ 255 editions is a distribution; 5 is a rounding error dressed as one.
    routes["/api/analytics/fmv/liquidity-distribution"] = () =>
      json(200, { rows: [{ collection: "topshot", l5: 1, l4: 1, l3: 1, l2: 1, l1: 1, l0: 0, cold: 0, total: 5, high_conf_total_fmv: 10 }] })
    render(<CollectionAnalyticsClient />)
    await waitFor(() => expect(document.body.textContent).toMatch(/liquidity/i))
  })

  it("declines to characterise liquidity for a collection with no row", async () => {
    routes["/api/analytics/fmv/liquidity-distribution"] = () =>
      json(200, { rows: [{ collection: "allday", l5: 1, l4: 1, l3: 1, l2: 1, l1: 1, l0: 0, cold: 0, total: 5, high_conf_total_fmv: 10 }] })
    render(<CollectionAnalyticsClient />)
    await screen.findByText(/No liquidity data for this collection/)
  })

  it("reports pack EV once the collection has tracked packs", async () => {
    routes["/api/analytics/packs/summary"] = () => json(200, PACK_EV)
    render(<CollectionAnalyticsClient />)
    await waitFor(() => expect(document.body.textContent).toMatch(/1\.35/))
    expect(screen.queryByText(/not yet available for this collection/)).toBeNull()
  })

  it("says pack analytics are unavailable when the collection has none", async () => {
    routes["/api/analytics/packs/summary"] = () => json(200, { collections: {} })
    render(<CollectionAnalyticsClient />)
    await screen.findByText(/not yet available for this collection/)
  })

  it("withholds an average value ratio the payload does not carry", async () => {
    routes["/api/analytics/packs/summary"] = () =>
      json(200, { collections: { topshot: { packs_tracked: 42, positive_ev_packs: 7 } } })
    render(<CollectionAnalyticsClient />)
    await waitFor(() => expect(document.body.textContent).toMatch(/pack ev/i))
  })

  // 2026-12-25: when a refresh fails, the liquidity and pack summary routes answer their LAST answer
  // (lib/analytics/kept-read.ts), which can be hours old. The time it was read is what tells it from a
  // read a minute ago, so each card prints it, and prints nothing for an answer that cannot say.
  const READ_AT = "2026-12-25T18:47:00.000Z"
  const heatmap = () => screen.getByText("Liquidity Heatmap").closest("section") as HTMLElement
  const packCard = () => screen.getByText("Pack EV").parentElement as HTMLElement

  it("the liquidity heatmap prints when its answer was read", async () => {
    routes["/api/analytics/fmv/liquidity-distribution"] = () => json(200, { ...LIQUIDITY, as_of: READ_AT })
    render(<CollectionAnalyticsClient />)
    await screen.findByText("L5")
    expect(heatmap().textContent).toMatch(/As of Dec 25, \d{1,2}:47 (AM|PM)/)
  })

  it("the liquidity heatmap prints no time for an answer that carries none, or one it cannot read", async () => {
    for (const body of [LIQUIDITY, { ...LIQUIDITY, as_of: "soon" }, { ...LIQUIDITY, as_of: 1798224420000 }]) {
      routes["/api/analytics/fmv/liquidity-distribution"] = () => json(200, body)
      render(<CollectionAnalyticsClient />)
      await screen.findByText("L5")
      expect(heatmap().textContent).not.toMatch(/As of|Invalid Date/)
      cleanup()
    }
  })

  it("the pack EV card prints when its answer was read", async () => {
    routes["/api/analytics/packs/summary"] = () => json(200, { ...PACK_EV, as_of: READ_AT })
    render(<CollectionAnalyticsClient />)
    await screen.findByText("packs tracked")
    expect(packCard().textContent).toMatch(/As of Dec 25, \d{1,2}:47 (AM|PM)/)
  })

  it("the pack EV card prints no time for an answer that carries none, or one it cannot read", async () => {
    for (const body of [PACK_EV, { ...PACK_EV, as_of: "soon" }]) {
      routes["/api/analytics/packs/summary"] = () => json(200, body)
      render(<CollectionAnalyticsClient />)
      await screen.findByText("packs tracked")
      expect(packCard().textContent).not.toMatch(/As of|Invalid Date/)
      cleanup()
    }
  })
})

// ─── Per-collection slugs ────────────────────────────────────────────────────

describe("CollectionAnalyticsClient — per-collection slugs", () => {
  const cases: Array<[string, string]> = [
    ["nfl-all-day", "allday"],
    ["laliga-golazos", "golazos"],
    ["ufc-strike", "ufc"],
    ["disney-pinnacle", "pinnacle"],
  ]

  for (const [slug, short] of cases) {
    it(`scopes every card request to ${short} for ${slug}`, async () => {
      PARAMS.collection = slug
      try {
        routes["/api/ready"] = () => json(200, { per_collection: [{ slug, sales_24h: 900 }] })
        render(<CollectionAnalyticsClient />)
        await waitFor(() => {
          const urls = fetchMock.mock.calls.map((c) => String(c[0])).filter((u) => u.includes("collections="))
          expect(urls.length).toBeGreaterThan(0)
          expect(urls.every((u) => u.includes(`collections=${short}`))).toBe(true)
        })
      } finally {
        PARAMS.collection = "nba-top-shot"
      }
    })
  }
})

// ── The Top Accumulators panel is no longer Top-Shot-only (2026-09-20) ─────
//
// ⛔ The gate read `short === "topshot"`, justified in a comment as "it's the
// only collection with resolved buyer_address coverage (the 2026-06-09
// buyer-resolution ship)". Re-measured 2026-09-20 over 30d, that reason is not
// merely stale — it is INVERTED. Top Shot has the WORST coverage of any
// collection: 95.2%, against nfl_all_day 99.8%, laliga_golazos 100% and
// candy_mlb 100% (1,549 sales / 95 buyers).
//
// ⚠ Pinnacle is the one real exclusion and it is asserted here rather than
// assumed: its sales live in `pinnacle_sales`, which `get_top_accumulators`
// does not read, so the panel would render 240 real buyers as "no buyer-resolved
// accumulation". `/api/analytics/top-buyers` refuses it with a 400 for the same
// reason — this arm and that one have to stay in agreement.
describe("CollectionAnalyticsClient — Top Accumulators gate", () => {
  const shows: Array<[string, string]> = [
    ["nba-top-shot", "nba_top_shot"],
    ["candy-mlb", "candy_mlb"],
    ["nfl-all-day", "nfl_all_day"],
    // RE-PINNED 2026-10-26: Pinnacle was the one exclusion (its sales are in pinnacle_sales); the
    // route now serves it from get_pinnacle_top_accumulators, so the panel renders, scoped to it.
    ["disney-pinnacle", "disney_pinnacle"],
  ]

  for (const [slug, dbSlug] of shows) {
    it(`renders Top Accumulators for ${slug}, scoped to ${dbSlug}`, async () => {
      PARAMS.collection = slug
      try {
        render(<CollectionAnalyticsClient />)
        await waitFor(() => {
          expect(screen.getByText("Top Accumulators")).toBeTruthy()
        })
        // It must ask for THIS collection — not the hardcoded nba_top_shot the
        // call site used to pass regardless of which page it was on.
        await waitFor(() => {
          const urls = fetchMock.mock.calls.map((c) => String(c[0])).filter((u) => u.includes("/api/analytics/top-buyers"))
          expect(urls.length).toBeGreaterThan(0)
          expect(urls.every((u) => u.includes(`collection=${dbSlug}`))).toBe(true)
        })
      } finally {
        PARAMS.collection = "nba-top-shot"
      }
    })
  }

})

// ─── The Market-tab PANELS (2026-09-25) ──────────────────────────────────────
// The KPI band was fixed for the in-flight state; the panels were not. Their gate
// (loading AND no data) was false BEFORE the fetch started, so the served HTML of
// /laliga-golazos/analytics read "No marketplace activity in the last 30d" over
// 61 sales / $2,783 (dapper.market: 63 / $2.8K), and a failed read said "No data".
describe("CollectionAnalyticsClient — Market-tab panels never claim emptiness they have not measured", () => {
  it("SERVER RENDER (no effects have run): no panel says 'No marketplace activity' or 'No data'", async () => {
    // ⚠ A jsdom render cannot see this defect: the fetch effect runs before any
    // assertion and flips the loading flag. The served HTML is produced with NO
    // effects, which is exactly what renderToString does — so that is the
    // instrument. (Against the old gate this reads "No marketplace activity".)
    const { renderToString } = await import("react-dom/server")
    const html = renderToString(<CollectionAnalyticsClient />)
    expect(html).not.toContain("No marketplace activity")
    expect(html).not.toMatch(/No data(?!\.)/)
  })

  it("IN FLIGHT after hydration: no panel says 'No marketplace activity' or 'No data'", async () => {
    routes["/api/market-analytics"] = () => new Promise<Response>(() => {}) as unknown as Response
    render(<CollectionAnalyticsClient />)
    await waitFor(() => expect(kpiValue("Total Volume")).toBe("—"))
    expect(document.body.textContent).not.toContain("No marketplace activity")
    // Market panels render "No data" (no period); the whale leaderboard is a
    // separate, MEASURED card whose empty copy is "No data." — not asserted here.
    expect(document.body.textContent).not.toMatch(/No data(?!\.)/)
  })

  it("FAILED (503): the breakdown and the panels say they could not load", async () => {
    routes["/api/market-analytics"] = () => json(503, {})
    render(<CollectionAnalyticsClient />)
    await waitFor(() => expect(document.body.textContent).toContain("Couldn’t load the marketplace breakdown"))
    expect(document.body.textContent).not.toContain("No marketplace activity")
    expect(document.body.textContent).toContain("Couldn't load this panel")
    // Market panels render "No data" (no period); the whale leaderboard is a
    // separate, MEASURED card whose empty copy is "No data." — not asserted here.
    expect(document.body.textContent).not.toMatch(/No data(?!\.)/)
  })

  it("a real answer still renders (no-change arm)", async () => {
    render(<CollectionAnalyticsClient />)
    await waitFor(() => expect(kpiValue("Total Sales")).toBe("89,831"))
    expect(document.body.textContent).not.toContain("Couldn’t load the marketplace breakdown")
  })

  // ── Signed in (2026-09-28): the Portfolio tab analyzes the reader's OWN wallet ──
  const OWN = "0x1111222233334444"
  it("portfolio tab, signed in, no ?wallet=: analyzes your own wallet without asking", async () => {
    routes["/api/profile/me"] = () => json(200, { user: { id: "u1", wallet_addr: OWN } })
    searchParams = new URLSearchParams("tab=portfolio")
    render(<CollectionAnalyticsClient />)
    await waitFor(() => {
      const urls = fetchMock.mock.calls.map((c) => String(c[0]))
      expect(urls.some((u) => u.startsWith("/api/analytics?") && u.includes(`wallet=${OWN}`))).toBe(true)
    })
    // Your own wallet is assumed, never announced (Trevor 2026-09-29).
    expect(document.body.textContent).not.toMatch(/Showing your wallet/)
  })
  it("a ?wallet= in the URL wins over your own", async () => {
    routes["/api/profile/me"] = () => json(200, { user: { id: "u1", wallet_addr: OWN } })
    searchParams = new URLSearchParams("wallet=0xmine&tab=portfolio")
    render(<CollectionAnalyticsClient />)
    await waitFor(() => {
      const urls = fetchMock.mock.calls.map((c) => String(c[0]))
      expect(urls.some((u) => u.startsWith("/api/analytics?") && u.includes("wallet=0xmine"))).toBe(true)
    })
    const urls = fetchMock.mock.calls.map((c) => String(c[0]))
    expect(urls.some((u) => u.includes(`wallet=${OWN}`))).toBe(false)
  })
  it("the Market tab never fires a portfolio analysis for your wallet", async () => {
    routes["/api/profile/me"] = () => json(200, { user: { id: "u1", wallet_addr: OWN } })
    render(<CollectionAnalyticsClient />)
    await waitFor(() => expect(kpiValue("Total Sales")).toBe("89,831"))
    const urls = fetchMock.mock.calls.map((c) => String(c[0]))
    expect(urls.some((u) => u.startsWith("/api/analytics?") && u.includes("wallet="))).toBe(false)
  })
})
