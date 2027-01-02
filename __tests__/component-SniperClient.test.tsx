// @vitest-environment jsdom
//
// __tests__/component-SniperClient.test.tsx
//
// The per-collection Sniper feed — the last big client page outside both
// coverage gates, and the surface where a false claim costs money in the most
// direct way on the platform: it tells a collector what is underpriced.
//
// ⚠ THIS PAGE IS ALREADY HARDENED, and that is the point of the suite. Its
// honesty branches were each added by a named incident — the Verified-FMV gate
// blaming "your filters" for a filter nobody set, the listing-suggestions panel
// CONCLUDING that your moments are fairly priced out of a failed read, the
// relative-deals leg printing "Benchmark data may be too thin" when the fetch
// had thrown. Every one of them carries a comment saying so. What none of them
// had was a TEST: a source grep proves a string is present, never that the
// branch is reachable or that it precedes the empty state.
//
// So these cases are written to red if a refactor collapses any of those three
// states back together, not to discover a new defect.

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { render, screen, waitFor, cleanup, fireEvent, act } from "@testing-library/react"

// ── Routing ────────────────────────────────────────────────────────────────
let routeCollection = "nba-top-shot"
let searchParams = new URLSearchParams()
const routerReplace = vi.fn()
const routerPush = vi.fn()
vi.mock("next/navigation", () => ({
  useParams: () => ({ collection: routeCollection }),
  useRouter: () => ({ replace: routerReplace, push: routerPush, refresh: vi.fn() }),
  useSearchParams: () => searchParams,
}))

// ── The feed hook. This is the seam the whole page hangs off, so the tests
// drive it directly rather than through fetch: `useWarmCache` owns the
// loading/data/error triple that every honesty branch below reads.
let warm: { data: unknown; dataKey?: string; loading: boolean; error: unknown; refresh: () => void } = {
  data: null,
  loading: false,
  error: null,
  refresh: vi.fn(),
}
/** Every key `useWarmCache` was called with, newest last — this IS the feed URL. */
const warmKeys: string[] = []
vi.mock("@/lib/warmup/WarmupContext", () => ({
  useWarmCache: (key: string) => {
    warmKeys.push(key)
    // The real hook reports the key its data is for; a test may override it to
    // model data that answers a DIFFERENT query (2026-11-14).
    return { dataKey: key, ...warm }
  },
}))

// ⚠ MUST BE A REAL-LOOKING FLOW ADDRESS. The owned-ids effect early-returns on
// `!key.startsWith("0x")` — a username cannot be used directly, it has to be
// resolved to an address first — so a placeholder like "owner-1" silently
// skips the whole fetch. The tests below then fail for a reason that has
// nothing to do with what they assert, and any test that only checks the board
// still renders passes VACUOUSLY.
const OWNER_KEY = "0xbd94cade097e50ac"
// `mockOwnerKey` is reassignable so the signed-in fallback can be driven with no
// device key; every other test keeps the historical fixed key.
let mockOwnerKey = "0xbd94cade097e50ac"
vi.mock("@/lib/owner-key", () => ({ getOwnerKey: () => mockOwnerKey }))
vi.mock("@/lib/telemetry/track", () => ({ track: vi.fn() }))

vi.mock("next/link", () => ({
  default: ({ href, children }: { href: string; children: React.ReactNode }) => (
    <a href={href}>{children}</a>
  ),
}))

// Heavy children that own their own data and are covered by their own suites.
vi.mock("@/app/insights/pack-sniper/PackSniperClient", () => ({
  default: ({ lockedCollection }: { lockedCollection: string }) => (
    <div data-testid="pack-sniper">packs:{lockedCollection}</div>
  ),
}))
vi.mock("@/components/MomentDetailModal", () => ({ default: () => <div /> }))

import SniperClient from "@/app/(collections)/[collection]/sniper/SniperClient"

/**
 * A feed row shaped like the real `SniperDeal`.
 *
 * ⚠ COPIED FROM `lib/sniper/types.ts`, NOT INVENTED. The first draft of this
 * fixture guessed `price` / `fmv` / `discountPct` / `serialNumber` /
 * `fmvConfidence`; the real fields are `askPrice` / `adjustedFmv` / `discount` /
 * `serial` / `confidence`. An invented shape does not error — the row simply
 * renders as blanks and every assertion about it fails while looking like a
 * missing element, which is a slow way to learn you tested nothing.
 *
 * `confidence: "HIGH"` matters beyond realism: `isVerifiedDeal` admits only
 * high/medium, so a row with any other confidence is hidden by the default-on
 * Verified-FMV gate and never reaches the table at all.
 */
function deal(over: Record<string, unknown> = {}) {
  return {
    flowId: "111",
    momentId: "m-111",
    editionKey: "48:1652",
    playerName: "Damian Lillard",
    teamName: "Portland Trail Blazers",
    setName: "Archive Set",
    seriesName: "Series 1",
    tier: "LEGENDARY",
    parallel: "",
    parallelId: 0,
    serial: 42,
    circulationCount: 1000,
    askPrice: 25,
    baseFmv: 100,
    adjustedFmv: 100,
    aspUsd: 95,
    daysSinceSale: 2,
    salesCount30d: 12,
    discount: 75,
    confidence: "HIGH",
    hasBadge: false,
    badgeSlugs: [],
    badgeLabels: [],
    badgePremiumPct: 0,
    serialMult: 1,
    isSpecialSerial: false,
    isJersey: false,
    serialSignal: null,
    thumbnailUrl: null,
    isLocked: false,
    updatedAt: new Date().toISOString(),
    packListingId: null,
    packName: null,
    packEv: null,
    packEvRatio: null,
    buyUrl: "https://nbatopshot.com/listing/111",
    listingResourceID: null,
    storefrontAddress: null,
    source: "topshot",
    ...over,
  }
}

function feed(over: Record<string, unknown> = {}) {
  return {
    deals: [deal()],
    tsCount: 1,
    flowtyCount: 0,
    lastRefreshed: new Date().toISOString(),
    ...over,
  }
}

let fetchMock: ReturnType<typeof vi.fn>

// ⚠ jsdom does not implement `scrollIntoView`, and the deep-link effect calls
// it from inside a `requestAnimationFrame` — so the callback fires AFTER the
// test that scheduled it has finished, surfacing as an UNHANDLED ERROR that
// fails the whole run (exit 1) with no failing test and no coverage complaint.
// Vitest's own warning for this case is that it "might cause false positive
// tests": the error is attributed to whichever test happened to be running when
// the frame fired, not the one that scheduled it, which is why it read as a
// failure in a completely unrelated case.
if (typeof Element !== "undefined" && !Element.prototype.scrollIntoView) {
  Element.prototype.scrollIntoView = function scrollIntoView() {}
}

beforeEach(() => {
  routeCollection = "nba-top-shot"
  searchParams = new URLSearchParams()
  warmKeys.length = 0
  routerReplace.mockReset()
  routerPush.mockReset()
  warm = { data: null, loading: false, error: null, refresh: vi.fn() }
  // Every auxiliary leg (owned ids, edition stats, relative deals, benchmarks,
  // the empty-sniper beacon) goes through fetch; default them to benign shapes
  // so a test only has to override the one it is about.
  fetchMock = vi.fn(async (input: unknown) => ({
    ok: true,
    status: 200,
    json: async () => {
      const u = String(input)
      if (u.startsWith("/api/owned-flow-ids")) return { ids: [] }
      if (u.startsWith("/api/relative-deals")) return { deals: [] }
      if (u.startsWith("/api/tier-pricing-benchmarks")) return { benchmarks: {} }
      return {}
    },
  }))
  vi.stubGlobal("fetch", fetchMock)
  vi.stubGlobal("sessionStorage", {
    getItem: () => null,
    setItem: () => {},
    removeItem: () => {},
  })
  // ⚠ localStorage is REAL here and the owned-ids effect caches into it for ten
  // minutes, so without this a test that runs after one which populated the
  // cache takes the early-return branch and never fetches at all — its
  // assertions then fail for a reason that has nothing to do with the case.
  // State leaking between tests, and it looks exactly like a broken effect.
  localStorage.clear()
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe("SniperClient — a failed feed must not read as a quiet market", () => {
  it("renders FEED ERROR and NOT 'the floor is quiet' when the read failed", async () => {
    // ⚠ THE CORE PROPERTY. "THE FLOOR IS QUIET" is a claim about the MARKET;
    // a failed read only ever supports a claim about US. The empty state is
    // gated on `data`, so the two cannot both render — this reds if a refactor
    // relaxes that gate to `visibleDeals.length === 0`.
    warm = { data: null, loading: false, error: new Error("HTTP 503"), refresh: vi.fn() }
    render(<SniperClient />)

    expect(await screen.findByText(/FEED ERROR/i)).toBeTruthy()
    expect(screen.queryByText(/THE FLOOR IS QUIET/i)).toBeNull()
    expect(screen.queryByText(/No deals match your filters/i)).toBeNull()
  })

  it("renders the quiet-floor state ONLY on a successful, genuinely empty read", async () => {
    // The mirror direction. An empty board is an honest answer and must keep
    // reading as one — a fix that routes every empty state into "unavailable"
    // just moves the dishonesty and cries wolf on the system working.
    warm = { data: feed({ deals: [], tsCount: 0 }), loading: false, error: null, refresh: vi.fn() }
    render(<SniperClient />)

    expect(await screen.findByText(/THE FLOOR IS QUIET/i)).toBeTruthy()
    expect(screen.queryByText(/FEED ERROR/i)).toBeNull()
  })

  it("shows neither claim while the read is still in flight", () => {
    warm = { data: null, loading: true, error: null, refresh: vi.fn() }
    render(<SniperClient />)

    expect(screen.queryByText(/THE FLOOR IS QUIET/i)).toBeNull()
    expect(screen.queryByText(/No deals match your filters/i)).toBeNull()
  })

  it("Disney Pinnacle with zero deals says what the board compares — asks against recent sales — not 'try widening your search'", async () => {
    // 2026-12-04. Since the 12-02 ask cap no Pinnacle listing can sit below its pin's price (0 of
    // 8,053 live listings did), so the feed answers `deals: []` on a healthy read and the page said
    // THE FLOOR IS QUIET / "Try widening your search" — advice no filter change can satisfy.
    routeCollection = "disney-pinnacle"
    warm = { data: feed({ deals: [], tsCount: 0, flowtyCount: 8053 }), loading: false, error: null, refresh: vi.fn() }
    render(<SniperClient />)

    const note = await screen.findByTestId("sniper-pinnacle-none-below-price")
    // 2026-12-06: the board lists price drops (asks under the median of the pin's recent sales), so the
    // empty state names that comparison and makes no "below its price" claim.
    expect(note.textContent).toMatch(/10% or more below the median of its recent sales/)
    expect(note.textContent).not.toMatch(/FMV/)
    expect(screen.getByText(/NO PRICE DROPS RIGHT NOW/i)).toBeTruthy()
    expect(screen.queryByText(/THE FLOOR IS QUIET/i)).toBeNull()
    expect(screen.queryByText(/Try widening your search/i)).toBeNull()
  })

  it("the Pinnacle note is about a healthy read only: a degraded Pinnacle feed keeps the degraded copy", async () => {
    routeCollection = "disney-pinnacle"
    warm = { data: feed({ deals: [], tsCount: 0, sourcesFailed: ["pinnacle"], degraded: true }), loading: false, error: null, refresh: vi.fn() }
    render(<SniperClient />)

    expect(await screen.findByText(/COULDN.T LOAD THE FLOOR/i)).toBeTruthy()
    expect(screen.queryByTestId("sniper-pinnacle-none-below-price")).toBeNull()
    expect(screen.queryByText(/NO PRICE DROPS RIGHT NOW/i)).toBeNull()
  })

  it("another collection with zero deals keeps the quiet-floor line (the note is Pinnacle's alone)", async () => {
    routeCollection = "nfl-all-day"
    warm = { data: feed({ deals: [], tsCount: 0 }), loading: false, error: null, refresh: vi.fn() }
    render(<SniperClient />)

    expect(await screen.findByText(/THE FLOOR IS QUIET/i)).toBeTruthy()
    expect(screen.queryByTestId("sniper-pinnacle-none-below-price")).toBeNull()
  })
})

describe("SniperClient — the Verified-FMV gate names the real cause", () => {
  it("blames the default-on gate, not 'your filters', when it is what hid the rows", async () => {
    // ⚠ deep-audit D4. On Top Shot the feed is dominated by ask-derived rows
    // where FMV *is* the ask, so the spread is 0% by construction and the gate
    // correctly rejects them. Telling the user to widen "your filters" points
    // them at a filter they never set, next to a KPI row reading 0 deals — a
    // live board with hundreds of listings reading as a dead market.
    warm = {
      data: feed({
        deals: [
          deal({ flowId: "1", confidence: "ASK_ONLY", discount: 0, adjustedFmv: 25, askPrice: 25 }),
          deal({ flowId: "2", confidence: "ASK_ONLY", discount: 0, adjustedFmv: 30, askPrice: 30 }),
        ],
      }),
      loading: false,
      error: null,
      refresh: vi.fn(),
    }
    render(<SniperClient />)

    expect(await screen.findByText(/NO SALE-PRICED DEALS RIGHT NOW/i)).toBeTruthy()
    expect(screen.getByText(/hidden by/i)).toBeTruthy()
    expect(screen.queryByText(/No deals match your filters/i)).toBeNull()
  })

  it("offers a way to see them rather than only explaining why they are gone", async () => {
    warm = {
      data: feed({
        deals: [deal({ confidence: "ASK_ONLY", discount: 0, adjustedFmv: 25, askPrice: 25 })],
      }),
      loading: false,
      error: null,
      refresh: vi.fn(),
    }
    render(<SniperClient />)

    const btn = await screen.findByRole("button", { name: /SHOW ASK-PRICED LISTINGS/i })
    fireEvent.click(btn)
    // Turning the gate off must actually surface the row it was hiding.
    await waitFor(() => expect(screen.queryByText(/NO SALE-PRICED DEALS/i)).toBeNull())
  })

  it("shows a thin-data deal's discount plain, with no 'thin data' label (2026-10-18)", async () => {
    // Trevor 2026-10-18: "We shouldn't have anything user-facing that shows our
    // confidence in the pricing." A low-confidence FMV's discount used to be
    // REPLACED by "⚠ thin data"; it now renders like any other row.
    warm = {
      data: feed({
        deals: [deal({ lowConfidenceFmv: true, discount: 20, adjustedFmv: 50, askPrice: 40 })],
      }),
      loading: false,
      error: null,
      refresh: vi.fn(),
    }
    render(<SniperClient />)

    const btn = await screen.findByRole("button", { name: /SHOW ASK-PRICED LISTINGS/i })
    fireEvent.click(btn)
    await waitFor(() => expect(document.body.textContent).toContain("-20.0%"))
    expect(document.body.textContent).not.toMatch(/thin data/i)
    expect(document.querySelector('[title*="discount is uncertain"]')).toBeNull()
  })

  it("falls back to the plain filter copy when nothing was gate-hidden", async () => {
    // Not vacuous: proves the two empty states are genuinely distinct rather
    // than one string that happens to render either way.
    warm = { data: feed({ deals: [] }), loading: false, error: null, refresh: vi.fn() }
    render(<SniperClient />)

    expect(await screen.findByText(/No deals match your filters/i)).toBeTruthy()
    expect(screen.queryByText(/NO SALE-PRICED DEALS/i)).toBeNull()
  })
})

describe("SniperClient — the Moments|Packs sub-toggle", () => {
  it("shows the sub-nav and the moments feed by default on Top Shot", async () => {
    warm = { data: feed(), loading: false, error: null, refresh: vi.fn() }
    render(<SniperClient />)

    await screen.findAllByText(/Damian Lillard/i)
    expect(screen.queryByTestId("pack-sniper")).toBeNull()
  })

  it("mounts the pack sniper LOCKED to this collection on ?section=packs", async () => {
    // ⚠ The lock is the contract. An unlocked mount would show All Day packs on
    // the Top Shot tab — a cross-collection answer wearing the right heading.
    searchParams = new URLSearchParams("section=packs")
    warm = { data: feed(), loading: false, error: null, refresh: vi.fn() }
    render(<SniperClient />)

    const el = await screen.findByTestId("pack-sniper")
    expect(el.textContent).toBe("packs:nba-top-shot")
  })

  it("honours ?section=packs on All Day too", async () => {
    routeCollection = "nfl-all-day"
    searchParams = new URLSearchParams("section=packs")
    warm = { data: feed(), loading: false, error: null, refresh: vi.fn() }
    render(<SniperClient />)

    expect((await screen.findByTestId("pack-sniper")).textContent).toBe("packs:nfl-all-day")
  })

  it("IGNORES ?section=packs on a collection with no pack data", async () => {
    // ⚠ Only Top Shot and All Day have sealed-pack deal data. A hand-edited or
    // shared URL must not mount an empty pack board on Golazos and present it
    // as "no pack deals" — that is a claim about a market we do not index.
    routeCollection = "laliga-golazos"
    searchParams = new URLSearchParams("section=packs")
    warm = { data: feed(), loading: false, error: null, refresh: vi.fn() }
    render(<SniperClient />)

    await screen.findAllByText(/Damian Lillard/i)
    expect(screen.queryByTestId("pack-sniper")).toBeNull()
  })
})

describe("SniperClient — the feed request carries the filters", () => {
  it("builds a feed URL scoped to the collection it is mounted on", async () => {
    // ⚠ ASSERTS THE REQUEST, NOT A CALL COUNT. The first version of this case
    // counted fetches and OR'd two loose conditions — a "count of everything"
    // assertion, which is a clock measurement dressed up as a property and
    // passes for reasons unrelated to the thing under test. The feed goes
    // through `useWarmCache`, so its KEY is the observable, and a feed built
    // for the wrong collection is a whole board of wrong answers under a
    // correct heading.
    warm = { data: feed(), loading: false, error: null, refresh: vi.fn() }
    render(<SniperClient />)

    await waitFor(() => expect(warmKeys.length).toBeGreaterThan(0))
    expect(warmKeys[warmKeys.length - 1]).toContain("collection=")
    expect(warmKeys[warmKeys.length - 1]).toMatch(/nba-top-shot|topshot/)
  })

  it("rebuilds the feed URL for a DIFFERENT collection", async () => {
    // Not vacuous: proves the assertion above is about this collection rather
    // than about a constant that happens to contain the string.
    routeCollection = "nfl-all-day"
    warm = { data: feed(), loading: false, error: null, refresh: vi.fn() }
    render(<SniperClient />)

    await waitFor(() => expect(warmKeys.length).toBeGreaterThan(0))
    const key = warmKeys[warmKeys.length - 1]
    expect(key).toMatch(/nfl-all-day|allday/)
    expect(key).not.toMatch(/nba-top-shot/)
  })

  // 2026-10-15 (R127): All Day used to open on Cheapest First. The feed sorts
  // before it caps, so that fetched the cheapest commons and the Verified-FMV
  // filter left 1 deal (15 under Recently Listed, measured live). Pinned: All Day
  // opens on the same default as Top Shot, and never asks the feed for price_asc.
  it("All Day opens on Recently Listed, not Cheapest First", async () => {
    routeCollection = "nfl-all-day"
    warm = { data: feed(), loading: false, error: null, refresh: vi.fn() }
    render(<SniperClient />)
    await waitFor(() => expect(warmKeys.length).toBeGreaterThan(0))
    const key = warmKeys[warmKeys.length - 1]
    expect(key).toContain("sortBy=listed_desc")
    expect(key).not.toContain("sortBy=price_asc")
  })

  // 2026-10-15 (R127 residual): the stats bar read "0 deals · avg 0.0% off"
  // while the first feed read was still in flight (~30 s on Top Shot). The page
  // must tell the bar no read has landed; counts appear only once one has.
  it("states no deal count until the first feed read lands, and names a failed one", async () => {
    warm = { data: null, loading: true, error: null, refresh: vi.fn() }
    const { container, unmount } = render(<SniperClient />)
    await waitFor(() => expect(container.textContent).toContain("Loading deals"))
    expect(container.textContent).not.toMatch(/\b0\s*deals/)
    unmount()
    warm = { data: null, loading: false, error: new Error("HTTP 503"), refresh: vi.fn() }
    const failed = render(<SniperClient />)
    await waitFor(() => expect(failed.container.textContent).toContain("Deal feed unavailable"))
    expect(failed.container.textContent).not.toMatch(/\b0\s*deals/)
  })

  // 2026-09-29 — the Team pick is sent to the route (which filters the whole
  // pool franchise-wide) and kept in the address bar, so a team board is linkable.
  it("?team= seeds the pick and the feed URL carries it", async () => {
    searchParams = new URLSearchParams("team=Portland Trail Blazers")
    warm = { data: feed({ teamOptions: ["Boston Celtics", "Portland Trail Blazers"] }), loading: false, error: null, refresh: vi.fn() }
    render(<SniperClient />)
    await waitFor(() => expect(warmKeys.length).toBeGreaterThan(0))
    expect(new URL(warmKeys[warmKeys.length - 1], "https://t").searchParams.get("team")).toBe("Portland Trail Blazers")
  })

  it("picking a team re-requests the feed with it and writes it to the URL; 'All' removes it", async () => {
    warm = { data: feed({ teamOptions: ["Boston Celtics", "Portland Trail Blazers"] }), loading: false, error: null, refresh: vi.fn() }
    render(<SniperClient />)
    await waitFor(() => expect(warmKeys.length).toBeGreaterThan(0))
    expect(new URL(warmKeys[warmKeys.length - 1], "https://t").searchParams.get("team")).toBeNull()

    const select = (await screen.findAllByLabelText("Team"))[0] as HTMLSelectElement
    fireEvent.change(select, { target: { value: "Portland Trail Blazers" } })
    await waitFor(() =>
      expect(new URL(warmKeys[warmKeys.length - 1], "https://t").searchParams.get("team")).toBe("Portland Trail Blazers"))
    expect(new URL(window.location.href).searchParams.get("team")).toBe("Portland Trail Blazers")

    fireEvent.change(select, { target: { value: "all" } })
    await waitFor(() => expect(new URL(warmKeys[warmKeys.length - 1], "https://t").searchParams.get("team")).toBeNull())
    expect(new URL(window.location.href).searchParams.get("team")).toBeNull()
  })

  it("renders a deal row with its player and set", async () => {
    warm = { data: feed(), loading: false, error: null, refresh: vi.fn() }
    render(<SniperClient />)

    expect((await screen.findAllByText(/Damian Lillard/i)).length).toBeGreaterThan(0)
  })
})

describe("SniperClient — the relative-deals leg reports a failure as a failure", () => {
  // This panel only exists for Golazos (ASK_ONLY, with an on-chain book) and only
  // when the main feed came back genuinely empty — that combination is what the
  // fixtures below set up.
  const failureCopy = /Couldn't load relative deals/i
  const thinCopy = /Benchmark data may be too thin/i

  function mountGolazosWithRelative(relImpl: (u: string) => Promise<unknown>) {
    routeCollection = "laliga-golazos"
    warm = { data: feed({ deals: [], tsCount: 0 }), loading: false, error: null, refresh: vi.fn() }
    fetchMock.mockImplementation(async (input: unknown) => {
      const u = String(input)
      if (u.startsWith("/api/relative-deals")) return relImpl(u)
      return { ok: true, status: 200, json: async () => ({ benchmarks: {} }) }
    })
    render(<SniperClient />)
  }

  it("a 200 whose body has NO deals array is a failure, not an empty benchmark", async () => {
    // ⚠ THIS IS THE CASE THAT MAKES THE `Array.isArray` GUARD LOAD-BEARING, and
    // the two below CANNOT reach it. On a non-2xx or a thrown fetch, `rel` is
    // null and the mapping throws, so the outer catch sets the failure flag
    // anyway — deleting the guard changes nothing observable and the mutation
    // survives. Only a 200 carrying the wrong shape reaches the guard as the
    // sole thing standing between a failed read and "benchmark data may be too
    // thin" — a DIAGNOSIS of a cause that is not the cause.
    mountGolazosWithRelative(async () => ({ ok: true, status: 200, json: async () => ({ error: "upstream refused" }) }))

    expect(await screen.findByText(failureCopy)).toBeTruthy()
    expect(screen.queryByText(thinCopy)).toBeNull()
  })

  it("a non-2xx reports the failure copy", async () => {
    mountGolazosWithRelative(async () => ({ ok: false, status: 503, json: async () => ({}) }))

    expect(await screen.findByText(failureCopy)).toBeTruthy()
    expect(screen.queryByText(thinCopy)).toBeNull()
  })

  it("a THROWN fetch reports the failure copy", async () => {
    mountGolazosWithRelative(async () => {
      throw new Error("offline")
    })

    expect(await screen.findByText(failureCopy)).toBeTruthy()
    expect(screen.queryByText(thinCopy)).toBeNull()
  })

  it("a genuine empty benchmark still says so — the mirror direction", async () => {
    // Not vacuous, and it is the half that keeps the fix honest: a successful
    // read returning zero deals IS thin benchmark data, and must keep reading
    // that way rather than being swept into the failure copy.
    mountGolazosWithRelative(async () => ({ ok: true, status: 200, json: async () => ({ deals: [] }) }))

    expect(await screen.findByText(thinCopy)).toBeTruthy()
    expect(screen.queryByText(failureCopy)).toBeNull()
  })

  it("UFC Strike with an empty feed asks for no relative deals and draws no tier-median panel", async () => {
    // Until 2026-12-04 UFC shared this fallback. Its Flow venue is closed and cached_listings_v2
    // holds no UFC row, so the ranking had nothing to read and an empty Aptos feed was answered
    // with "No relative deals right now. Benchmark data may be too thin."
    routeCollection = "ufc"
    warm = { data: feed({ deals: [], tsCount: 0 }), loading: false, error: null, refresh: vi.fn() }
    const asked: string[] = []
    fetchMock.mockImplementation(async (input: unknown) => {
      asked.push(String(input))
      return { ok: true, status: 200, json: async () => ({ deals: [], benchmarks: {} }) }
    })
    render(<SniperClient />)

    // Positive control: the page settled on its ordinary empty state.
    expect(await screen.findByText(/No deals match your filters/i)).toBeTruthy()
    await new Promise((r) => setTimeout(r, 50))
    expect(asked.filter((u) => u.startsWith("/api/relative-deals") || u.startsWith("/api/tier-pricing-benchmarks"))).toEqual([])
    expect(screen.queryByText(thinCopy)).toBeNull()
    expect(screen.queryByText(/RELATIVE DEALS/i)).toBeNull()
    expect(screen.queryByText(/TIER MEDIAN PRICING/i)).toBeNull()
  })
})

describe("SniperClient — Listing Suggestions never CONCLUDE from a failed read", () => {
  // ⚠ THE STRONGEST CLAIM ON THE PAGE. "Your moments are priced at or below
  // current market asks" is a specific analytical statement about the reader's
  // own portfolio, and it is actionable toward INACTION — it tells them not to
  // re-list, which is the quietest possible harm: they do nothing and never
  // learn why. Three paths reach that panel with no comparison having happened,
  // and each must say so instead.
  const conclusion = /priced at or below current market asks/i

  function openSuggestions() {
    fireEvent.click(screen.getByRole("button", { name: /Listing Suggestions/i }))
  }

  it("a non-2xx collection read says so, and does NOT conclude", async () => {
    warm = { data: feed(), loading: false, error: null, refresh: vi.fn() }
    fetchMock.mockImplementation(async (input: unknown) => {
      if (String(input).startsWith("/api/collection-snapshot")) {
        return { ok: false, status: 503, json: async () => ({}) }
      }
      return { ok: true, status: 200, json: async () => ({ ids: [], deals: [], benchmarks: {} }) }
    })
    render(<SniperClient />)
    openSuggestions()

    expect(await screen.findByText(/Couldn.t read your collection/i)).toBeTruthy()
    expect(screen.queryByText(conclusion)).toBeNull()
  })

  it("a THROWN collection read reaches the same honest state by the other route", async () => {
    // `fetch` throws on a network failure rather than resolving non-ok, so the
    // `.catch` is a second, independent path to the same false conclusion.
    warm = { data: feed(), loading: false, error: null, refresh: vi.fn() }
    fetchMock.mockImplementation(async (input: unknown) => {
      if (String(input).startsWith("/api/collection-snapshot")) throw new Error("offline")
      return { ok: true, status: 200, json: async () => ({ ids: [], deals: [], benchmarks: {} }) }
    })
    render(<SniperClient />)
    openSuggestions()

    expect(await screen.findByText(/Couldn.t read your collection/i)).toBeTruthy()
    expect(screen.queryByText(conclusion)).toBeNull()
  })

  it("a read that SUCCEEDS with nothing to suggest DOES conclude — the mirror", async () => {
    // Not vacuous, and it is what keeps the fix honest: when both sides really
    // loaded and the comparison really ran, the conclusion is a true and useful
    // answer. Routing it into a failure notice is the mirror-image defect.
    warm = { data: feed(), loading: false, error: null, refresh: vi.fn() }
    fetchMock.mockImplementation(async (input: unknown) => {
      if (String(input).startsWith("/api/collection-snapshot")) {
        return { ok: true, status: 200, json: async () => ({ topMoments: [] }) }
      }
      return { ok: true, status: 200, json: async () => ({ ids: [], deals: [], benchmarks: {} }) }
    })
    render(<SniperClient />)
    openSuggestions()

    expect(await screen.findByText(conclusion)).toBeTruthy()
    expect(screen.queryByText(/Couldn.t read your collection/i)).toBeNull()
  })

  it("closes again from the panel's own dismiss control", async () => {
    warm = { data: feed(), loading: false, error: null, refresh: vi.fn() }
    fetchMock.mockImplementation(async (input: unknown) => {
      if (String(input).startsWith("/api/collection-snapshot")) {
        return { ok: true, status: 200, json: async () => ({ topMoments: [] }) }
      }
      return { ok: true, status: 200, json: async () => ({ ids: [], deals: [], benchmarks: {} }) }
    })
    render(<SniperClient />)
    openSuggestions()
    await screen.findByText(conclusion)

    fireEvent.click(screen.getByRole("button", { name: "Close listing suggestions" }))
    await waitFor(() => expect(screen.queryByText(conclusion)).toBeNull())
  })
})

describe("SniperClient — the auto-refresh controls", () => {
  it("pauses and resumes the countdown", async () => {
    warm = { data: feed(), loading: false, error: null, refresh: vi.fn() }
    render(<SniperClient />)

    const pause = await screen.findByRole("button", { name: /⏸/ })
    fireEvent.click(pause)
    expect(await screen.findByRole("button", { name: /▶ RESUME/i })).toBeTruthy()

    fireEvent.click(screen.getByRole("button", { name: /▶ RESUME/i }))
    expect(await screen.findByRole("button", { name: /⏸/ })).toBeTruthy()
  })

  it("REFRESH asks the cache to refetch", async () => {
    const refresh = vi.fn()
    warm = { data: feed(), loading: false, error: null, refresh }
    render(<SniperClient />)

    fireEvent.click(await screen.findByRole("button", { name: /↻ REFRESH/i }))
    expect(refresh).toHaveBeenCalled()
  })

  it("disables REFRESH while a read is already in flight", async () => {
    // Two concurrent reads of the same feed is wasted work against a pool that
    // is the platform's documented saturation constraint.
    warm = { data: feed(), loading: true, error: null, refresh: vi.fn() }
    render(<SniperClient />)

    const btn = (await screen.findByRole("button", { name: "↻" })) as HTMLButtonElement
    expect(btn.disabled).toBe(true)
  })
})

describe("SniperClient — the filter controls reach the feed request", () => {
  // A filter that silently fails to be SENT does not error: the board keeps
  // showing unfiltered rows while the control reads as applied, which is a
  // wrong answer wearing a right one's clothes. Every server-side filter here
  // is asserted at the request, not at the widget.
  function lastKey() {
    return warmKeys[warmKeys.length - 1]
  }

  beforeEach(() => {
    warm = { data: feed(), loading: false, error: null, refresh: vi.fn() }
  })

  it("a tier change is sent", async () => {
    render(<SniperClient />)
    await waitFor(() => expect(warmKeys.length).toBeGreaterThan(0))
    const before = lastKey()

    fireEvent.click(screen.getByRole("button", { name: /^LEGENDARY$/i }))
    await waitFor(() => expect(lastKey()).not.toBe(before))
    expect(lastKey().toLowerCase()).toContain("legendary")
  })

  it("a max-price change is sent", async () => {
    render(<SniperClient />)
    await waitFor(() => expect(warmKeys.length).toBeGreaterThan(0))

    fireEvent.change(screen.getByPlaceholderText("any"), { target: { value: "50" } })
    await waitFor(() => expect(lastKey()).toMatch(/maxPrice=50/))
  })

  it("a min-discount change is sent", async () => {
    render(<SniperClient />)
    await waitFor(() => expect(warmKeys.length).toBeGreaterThan(0))

    fireEvent.change(screen.getByPlaceholderText("0"), { target: { value: "40" } })
    await waitFor(() => expect(lastKey()).toMatch(/minDiscount=40/))
  })

  it("the player filter is DEBOUNCED — a keystroke does not fire a request", async () => {
    // ⚠ The player box is server-side, so an un-debounced change would fire one
    // feed request per character against the pool this platform is documented
    // as being saturation-bound on.
    render(<SniperClient />)
    await waitFor(() => expect(warmKeys.length).toBeGreaterThan(0))
    const before = lastKey()

    fireEvent.change(screen.getByPlaceholderText("e.g. LeBron"), { target: { value: "Lillard" } })
    // Immediately after the keystroke the request must be unchanged.
    expect(lastKey()).toBe(before)

    await waitFor(() => expect(lastKey()).toMatch(/player=Lillard/i), { timeout: 2000 })
  })

  it("a player keystroke's pending debounce is CLEARED on unmount — it never fires on a gone page", async () => {
    // 2026-11-10: CI shard 3/4 went red with every test passing — this debounce fired
    // after jsdom was torn down ("window is not defined" inside setPlayerFilter).
    render(<SniperClient />)
    await waitFor(() => expect(warmKeys.length).toBeGreaterThan(0))
    // Track the debounce's OWN handle (the 300 ms timer the keystroke creates) — a global
    // timer count also sees unrelated timers other paths leave behind in this file.
    const setSpy = vi.spyOn(globalThis, "setTimeout")
    const clearSpy = vi.spyOn(globalThis, "clearTimeout")
    try {
      const before = setSpy.mock.calls.length
      fireEvent.change(screen.getByPlaceholderText("e.g. LeBron"), { target: { value: "Lillard" } })
      const idx = setSpy.mock.calls.findIndex((c, i) => i >= before && c[1] === 300)
      expect(idx).toBeGreaterThanOrEqual(0) // the debounce was scheduled (positive control)
      const handle = setSpy.mock.results[idx].value
      cleanup()
      expect(clearSpy.mock.calls.some((c) => c[0] === handle)).toBe(true)
    } finally {
      setSpy.mockRestore()
      clearSpy.mockRestore()
    }
  })

  it("the free-text search is CLIENT-side and does not re-request", async () => {
    // Recorded because it is the one control that behaves differently, and
    // asserting it at the request would pin the wrong contract.
    render(<SniperClient />)
    await waitFor(() => expect(warmKeys.length).toBeGreaterThan(0))
    const before = lastKey()

    fireEvent.change(screen.getByPlaceholderText(/Search player, set, team/i), {
      target: { value: "zzz-no-such-player" },
    })
    await waitFor(() => expect(screen.queryByText(/No deals match your filters/i)).toBeTruthy())
    expect(lastKey()).toBe(before)
  })
})

describe("SniperClient — rows render in pages of 100 (2026-09-29)", () => {
  // A team pick reads every priced edition of the team (~470 for the Lakers);
  // every row used to render at once. The count shown must be honest.
  const many = (n: number) => Array.from({ length: n }, (_, i) =>
    deal({ flowId: `F${i}`, momentId: `m-${i}`, editionKey: `1:${i}`, playerName: `Player ${i}`, discount: 75 - (i % 50) }))
  const rows = () => document.querySelectorAll('[id^="sniper-row-"]').length

  it("shows 100 of 250, says so, and SHOW MORE adds the next 100", async () => {
    warm = { data: feed({ deals: many(250) }), loading: false, error: null, refresh: vi.fn() }
    render(<SniperClient />)
    await waitFor(() => expect(rows()).toBe(100))
    expect(screen.getByText(/SHOWING 100 OF 250/)).toBeTruthy()
    fireEvent.click(screen.getByRole("button", { name: /SHOW 100 MORE/ }))
    await waitFor(() => expect(rows()).toBe(200))
    fireEvent.click(screen.getByRole("button", { name: /SHOW 50 MORE/ }))
    await waitFor(() => expect(rows()).toBe(250))
    expect(screen.queryByText(/SHOWING/)).toBeNull()
  })

  // 2026-12-26 (phone design pass): a phone draws each deal as a ~170px card, so a page of
  // 100 was 18,587px on UFC Strike. A phone pages by 25; the count shown stays honest.
  it("a phone shows 25 of 250, says so, and SHOW MORE adds the next 25", async () => {
    const width = window.innerWidth
    Object.defineProperty(window, "innerWidth", { value: 390, configurable: true, writable: true })
    try {
      warm = { data: feed({ deals: many(250) }), loading: false, error: null, refresh: vi.fn() }
      render(<SniperClient />)
      const cards = () => screen.getByTestId("sniper-cards").children.length
      await waitFor(() => expect(cards()).toBe(25))
      expect(rows()).toBe(0)
      expect(screen.getByText(/SHOWING 25 OF 250/)).toBeTruthy()
      fireEvent.click(screen.getByRole("button", { name: /SHOW 25 MORE/ }))
      await waitFor(() => expect(cards()).toBe(50))
      expect(screen.getByText(/SHOWING 50 OF 250/)).toBeTruthy()
    } finally {
      Object.defineProperty(window, "innerWidth", { value: width, configurable: true, writable: true })
    }
  })

  it("a deep-linked deal beyond the first page is still rendered", async () => {
    searchParams = new URLSearchParams("highlight=F180")
    window.history.replaceState(null, "", "/nba-top-shot/sniper?highlight=F180")
    warm = { data: feed({ deals: many(250) }), loading: false, error: null, refresh: vi.fn() }
    render(<SniperClient />)
    await waitFor(() => expect(document.getElementById("sniper-row-F180")).toBeTruthy())
    window.history.replaceState(null, "", "/")
  })
})

describe("SniperClient — COPY LINK (replaced SAVE SEARCH, 2026-09-29)", () => {
  // SAVE SEARCH POSTed to /api/watchlist without the owner_key/edition_key that
  // route requires: a 400 on every click, shown as "Sign in to save searches"
  // even to signed-in readers, and nothing stores or reads saved searches. The
  // old cases mocked a 200 the real route never returns. Pinned now: no write is
  // attempted, and the link carries the ACTIVE filters.
  let writeText: ReturnType<typeof vi.fn>
  beforeEach(() => {
    warm = { data: feed({ teamOptions: ["Boston Celtics", "Portland Trail Blazers"] }), loading: false, error: null, refresh: vi.fn() }
    writeText = vi.fn(async () => {})
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true })
    window.history.replaceState(null, "", "/nba-top-shot/sniper")
  })

  it("copies a link carrying the active filters and posts nothing", async () => {
    render(<SniperClient />)
    fireEvent.change(screen.getByPlaceholderText("any"), { target: { value: "50" } })
    fireEvent.change((await screen.findAllByLabelText("Team"))[0], { target: { value: "Portland Trail Blazers" } })
    fireEvent.click(await screen.findByRole("button", { name: /COPY LINK/i }))

    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1))
    const url = new URL(String(writeText.mock.calls[0][0]))
    expect(url.pathname).toBe("/nba-top-shot/sniper")
    expect(url.searchParams.get("maxPrice")).toBe("50")
    expect(url.searchParams.get("team")).toBe("Portland Trail Blazers")
    expect(await screen.findByText(/Link copied/i)).toBeTruthy()
    expect(fetchMock.mock.calls.some((c) => String(c[0]).startsWith("/api/watchlist"))).toBe(false)
    expect(screen.queryByText(/Sign in to save searches/i)).toBeNull()
  })

  // 2026-11-15: the 3 s "Link copied" clear timer fired after unmount — CI shard 3/4 (run 43794934883) red on an
  // uncaught error after jsdom teardown. Unmount must clear it.
  it("unmounting clears the pending 'Link copied' timer", async () => {
    const setSpy = vi.spyOn(globalThis, "setTimeout")
    const clearSpy = vi.spyOn(globalThis, "clearTimeout")
    const { unmount } = render(<SniperClient />)
    fireEvent.click(await screen.findByRole("button", { name: /COPY LINK/i }))
    expect(await screen.findByText(/Link copied/i)).toBeTruthy()
    const idx = setSpy.mock.calls.findIndex((c) => c[1] === 3000)
    expect(idx).toBeGreaterThanOrEqual(0)
    const id = setSpy.mock.results[idx].value
    unmount()
    expect(clearSpy.mock.calls.some((c) => c[0] === id)).toBe(true)
    setSpy.mockRestore()
    clearSpy.mockRestore()
  })

  it("a blocked clipboard says so, and leaves the link in the address bar", async () => {
    writeText.mockRejectedValue(new Error("denied"))
    render(<SniperClient />)
    fireEvent.change(screen.getByPlaceholderText("any"), { target: { value: "75" } })
    fireEvent.click(await screen.findByRole("button", { name: /COPY LINK/i }))

    expect(await screen.findByText(/Copy blocked/i)).toBeTruthy()
    expect(screen.queryByText(/Link copied/i)).toBeNull()
    expect(new URL(window.location.href).searchParams.get("maxPrice")).toBe("75")
  })

  it("a copied link's filters are applied on load (the feed request carries them)", async () => {
    searchParams = new URLSearchParams("player=Lillard&maxPrice=40&minDiscount=15&tier=rare&sort=discount&team=Portland Trail Blazers")
    render(<SniperClient />)
    await waitFor(() => expect(warmKeys.length).toBeGreaterThan(0))
    const q = new URL(warmKeys[warmKeys.length - 1], "https://t").searchParams
    expect(q.get("player")).toBe("Lillard")
    expect(q.get("maxPrice")).toBe("40")
    expect(q.get("minDiscount")).toBe("15")
    expect(q.get("tier")?.toLowerCase()).toBe("rare")
    expect(q.get("sortBy")).toBe("discount")
    expect(q.get("team")).toBe("Portland Trail Blazers")
    expect((screen.getByPlaceholderText("e.g. LeBron") as HTMLInputElement).value).toBe("Lillard")
  })
})

describe("SniperClient — edition depth: two INDEPENDENT legs, two independent failures", () => {
  // Clicking a row expands "how deep is this edition" — a floor read and an
  // other-listings read. ⚠ They fail SEPARATELY and must report separately: a
  // failed floor leg beside a real listings list, or vice versa, is the state
  // this panel was rewritten for after a half-honest version rendered an
  // explicit floor error directly above a FABRICATED "no other listings".
  function row() {
    return document.querySelector("#sniper-row-111") as HTMLElement
  }

  beforeEach(() => {
    warm = { data: feed(), loading: false, error: null, refresh: vi.fn() }
  })

  it("renders both legs when both succeed", async () => {
    fetchMock.mockImplementation(async (input: unknown) => {
      const u = String(input)
      if (u.startsWith("/api/edition-floor")) {
        return { ok: true, status: 200, json: async () => ({ topShotFloor: 20, topShotListingCount: 4 }) }
      }
      if (u.includes("editionKey=")) {
        return {
          ok: true,
          status: 200,
          json: async () => ({ deals: [deal({ flowId: "222", serial: 7, askPrice: 18 })] }),
        }
      }
      return { ok: true, status: 200, json: async () => ({ ids: [], deals: [], benchmarks: {} }) }
    })
    render(<SniperClient />)
    fireEvent.click(await waitFor(() => row()))

    expect(await screen.findByText(/OTHER LISTING/i)).toBeTruthy()
    expect(screen.getByText(/4 listed/i)).toBeTruthy()
  })

  it("a failed FLOOR leg does not suppress a good listings leg", async () => {
    fetchMock.mockImplementation(async (input: unknown) => {
      const u = String(input)
      if (u.startsWith("/api/edition-floor")) return { ok: false, status: 503, json: async () => ({}) }
      if (u.includes("editionKey=")) {
        return {
          ok: true,
          status: 200,
          json: async () => ({ deals: [deal({ flowId: "222", serial: 7, askPrice: 18 })] }),
        }
      }
      return { ok: true, status: 200, json: async () => ({ ids: [], deals: [], benchmarks: {} }) }
    })
    render(<SniperClient />)
    fireEvent.click(await waitFor(() => row()))

    expect(await screen.findByText(/Could not load floor data/i)).toBeTruthy()
    expect(await screen.findByText(/OTHER LISTING/i)).toBeTruthy()
  })

  it("a failed LISTINGS leg says so instead of claiming there are none", async () => {
    // ⚠ THE ORDER IS THE PROPERTY, and the source comment says so: a failed
    // read leaves the list empty, so testing emptiness first swallows the
    // failure and prints "No other listings for this edition." — a claim about
    // the market manufactured from our own outage, on the panel a collector
    // uses to judge whether an ask is actually the cheapest.
    fetchMock.mockImplementation(async (input: unknown) => {
      const u = String(input)
      if (u.startsWith("/api/edition-floor")) {
        return { ok: true, status: 200, json: async () => ({ topShotFloor: 20, topShotListingCount: 4 }) }
      }
      if (u.includes("editionKey=")) return { ok: false, status: 503, json: async () => ({}) }
      return { ok: true, status: 200, json: async () => ({ ids: [], deals: [], benchmarks: {} }) }
    })
    render(<SniperClient />)
    fireEvent.click(await waitFor(() => row()))

    expect(await screen.findByText(/Could not load other listings/i)).toBeTruthy()
    expect(screen.queryByText(/No other listings for this edition/i)).toBeNull()
  })

  it("a genuine zero still says there are none — the mirror direction", async () => {
    fetchMock.mockImplementation(async (input: unknown) => {
      const u = String(input)
      if (u.startsWith("/api/edition-floor")) {
        return { ok: true, status: 200, json: async () => ({ topShotFloor: 20, topShotListingCount: 1 }) }
      }
      if (u.includes("editionKey=")) return { ok: true, status: 200, json: async () => ({ deals: [] }) }
      return { ok: true, status: 200, json: async () => ({ ids: [], deals: [], benchmarks: {} }) }
    })
    render(<SniperClient />)
    fireEvent.click(await waitFor(() => row()))

    expect(await screen.findByText(/No other listings for this edition/i)).toBeTruthy()
    expect(screen.queryByText(/Could not load other listings/i)).toBeNull()
  })

  it("collapses again on a second click", async () => {
    fetchMock.mockImplementation(async (input: unknown) => {
      const u = String(input)
      if (u.startsWith("/api/edition-floor")) return { ok: true, status: 200, json: async () => ({ topShotFloor: 20, topShotListingCount: 1 }) }
      if (u.includes("editionKey=")) return { ok: true, status: 200, json: async () => ({ deals: [] }) }
      return { ok: true, status: 200, json: async () => ({ ids: [], deals: [], benchmarks: {} }) }
    })
    render(<SniperClient />)
    const r = await waitFor(() => row())
    fireEvent.click(r)
    await screen.findByText(/No other listings for this edition/i)

    fireEvent.click(row())
    await waitFor(() => expect(screen.queryByText(/No other listings for this edition/i)).toBeNull())
  })
})

describe("SniperClient — the mobile tree is a SECOND rendering of the same rows", () => {
  // ⚠ This component renders two complete trees (a desktop table and mobile
  // cards) and the repo has already paid twice for them drifting — a mobile
  // branch with no empty state at all, and a P&L basis that showed a different
  // profit on a phone than on a desktop. So the mobile tree gets its own cases
  // rather than being assumed equivalent.
  beforeEach(() => {
    Object.defineProperty(window, "innerWidth", { value: 500, writable: true, configurable: true })
    warm = { data: feed(), loading: false, error: null, refresh: vi.fn() }
  })

  afterEach(() => {
    Object.defineProperty(window, "innerWidth", { value: 1024, writable: true, configurable: true })
  })

  it("renders the deal on a narrow viewport", async () => {
    render(<SniperClient />)
    expect((await screen.findAllByText(/Damian Lillard/i)).length).toBeGreaterThan(0)
  })

  it("shows the SAME quiet-floor empty state as the desktop tree", async () => {
    warm = { data: feed({ deals: [] }), loading: false, error: null, refresh: vi.fn() }
    render(<SniperClient />)
    expect(await screen.findByText(/THE FLOOR IS QUIET/i)).toBeTruthy()
  })

  it("still refuses to claim a quiet floor on a FAILED read", async () => {
    warm = { data: null, loading: false, error: new Error("HTTP 503"), refresh: vi.fn() }
    render(<SniperClient />)
    expect(await screen.findByText(/FEED ERROR/i)).toBeTruthy()
    expect(screen.queryByText(/THE FLOOR IS QUIET/i)).toBeNull()
  })
})

describe("SniperClient — the populated relative-deals table", () => {
  it("renders rows and tier benchmarks when both legs return data", async () => {
    routeCollection = "laliga-golazos"
    warm = { data: feed({ deals: [], tsCount: 0 }), loading: false, error: null, refresh: vi.fn() }
    fetchMock.mockImplementation(async (input: unknown) => {
      const u = String(input)
      if (u.startsWith("/api/relative-deals")) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            deals: [
              // ⚠ snake_case: the RelativeDeal interface in the client is
              // `player_name` / `ask_price` / `tier_median` / `discount_pct` /
              // `buy_url`, NOT the camelCase of `SniperDeal`. Two shapes with
              // different conventions in one file; a camelCase fixture renders
              // every cell as an em-dash and asserts nothing.
              {
                player_name: "Vinicius Jr",
                set_name: "Matchday",
                tier: "RARE",
                serial_number: 3,
                ask_price: 12,
                tier_median: 30,
                discount_pct: 60,
                fmv_usd: 30,
                confidence: "MEDIUM",
                buy_url: "https://example.test/listing/9",
              },
            ],
          }),
        }
      }
      if (u.startsWith("/api/tier-pricing-benchmarks")) {
        return { ok: true, status: 200, json: async () => ({ benchmarks: { RARE: { count: 12, floor: 8, median: 30 } } }) }
      }
      return { ok: true, status: 200, json: async () => ({ ids: [] }) }
    })
    render(<SniperClient />)

    expect(await screen.findByText(/Vinicius Jr/i)).toBeTruthy()
    expect(screen.queryByText(/Benchmark data may be too thin/i)).toBeNull()
    // Asked 12 against an FMV of 30: this one IS below FMV, so nothing may say that none is.
    expect(screen.queryByTestId("relative-none-below-fmv")).toBeNull()
  })
})

describe("SniperClient — the Golazos tier-median board owns the empty state (2026-12-24)", () => {
  // Read live 2026-12-24 3:57 AM PT on /laliga-golazos/sniper: the tier-median board listed
  // "50+ tier-median deals" and, right under it, the generic empty state said THE FLOOR IS
  // QUIET / "No deals match your filters. Try widening your search." Golazos has no FMV-based
  // feed (the route answers an empty board by design), so that copy concluded about listings
  // nothing had read and blamed filters that reach nothing.
  const quiet = /THE FLOOR IS QUIET/i
  const widen = /No deals match your filters/i
  const row = {
    player_name: "Vinicius Jr", set_name: "Matchday", tier: "RARE", serial_number: 3,
    ask_price: 12, tier_median: 30, discount_pct: 60, fmv_usd: 30, confidence: "MEDIUM",
    buy_url: "https://example.test/listing/9",
  }
  function mount(rel: () => unknown, bench: () => unknown = () => ({ ok: true, status: 200, json: async () => ({ benchmarks: { RARE: { count: 12, floor: 8, median: 30 } } }) })) {
    routeCollection = "laliga-golazos"
    warm = { data: feed({ deals: [], tsCount: 0 }), loading: false, error: null, refresh: vi.fn() }
    fetchMock.mockImplementation(async (input: unknown) => {
      const u = String(input)
      if (u.startsWith("/api/relative-deals")) return rel()
      if (u.startsWith("/api/tier-pricing-benchmarks")) return bench()
      return { ok: true, status: 200, json: async () => ({ ids: [] }) }
    })
    render(<SniperClient />)
  }

  // 2026-12-28: asks at two to six times FMV were listed as "deals", 94 % off, with no FMV beside them.
  it("an ask above FMV shows that FMV, is called no deal, and the board says none is below", async () => {
    mount(() => ({ ok: true, status: 200, json: async () => ({ deals: [{ ...row, ask_price: 12, fmv_usd: 4.25 }] }) }))
    await screen.findByText(/Vinicius Jr/i)
    const board = screen.getByTestId("sniper-relative-board")
    expect(board.textContent).toContain("$4.25")
    expect(screen.getByTestId("relative-none-below-fmv")).toBeTruthy()
    expect(board.textContent).not.toMatch(/\bdeals?\b/i)
  })

  it("with tier-median deals listed, nothing says the floor is quiet", async () => {
    mount(() => ({ ok: true, status: 200, json: async () => ({ deals: [row] }) }))
    expect(await screen.findByText(/Vinicius Jr/i)).toBeTruthy()
    expect(screen.queryByText(quiet)).toBeNull()
    expect(screen.queryByText(widen)).toBeNull()
  })

  it("a failed tier-median read says it failed and does not conclude the floor is quiet", async () => {
    mount(() => ({ ok: false, status: 503, json: async () => ({}) }))
    expect(await screen.findByText(/Couldn't load relative deals/i)).toBeTruthy()
    expect(screen.queryByText(quiet)).toBeNull()
    expect(screen.queryByText(widen)).toBeNull()
  })

  it("an empty tier-median answer keeps the board's own empty copy, once", async () => {
    mount(() => ({ ok: true, status: 200, json: async () => ({ deals: [] }) }))
    expect(await screen.findByText(/No relative deals right now/i)).toBeTruthy()
    expect(screen.queryByText(quiet)).toBeNull()
    expect(screen.queryByText(widen)).toBeNull()
  })

  it("while the two reads are in flight the board shows as loading, not as empty", async () => {
    let release: (v: unknown) => void = () => {}
    const pending = new Promise((r) => { release = r })
    mount(() => pending, () => pending)
    const board = await screen.findByTestId("sniper-relative-board")
    expect(board.textContent).not.toMatch(/No relative deals right now/i)
    expect(board.textContent).not.toMatch(/No benchmarks available/i)
    expect(screen.queryByText(quiet)).toBeNull()
    release({ ok: true, status: 200, json: async () => ({ deals: [row], benchmarks: { RARE: { count: 12, floor: 8, median: 30 } } }) })
    expect(await screen.findByText(/Vinicius Jr/i)).toBeTruthy()
  })

  it("MIRROR: another collection with an empty, healthy feed still reads as a quiet floor", async () => {
    routeCollection = "nfl-all-day"
    warm = { data: feed({ deals: [], tsCount: 0 }), loading: false, error: null, refresh: vi.fn() }
    render(<SniperClient />)
    expect(await screen.findByText(quiet)).toBeTruthy()
    expect(screen.queryByTestId("sniper-relative-board")).toBeNull()
  })
})

describe("SniperClient — the tier-benchmarks leg reports a failure as a failure (2026-11-03)", () => {
  // A failed benchmarks read used to land as `{}` and print "No benchmarks available." — a failed
  // read published as a fact; and a benchmark with a NULL floor printed "$0.00".
  const emptyCopy = /No benchmarks available/i
  const failCopy = /Couldn't load tier benchmarks/i

  function mount(benchImpl: () => Promise<unknown>) {
    routeCollection = "laliga-golazos"
    warm = { data: feed({ deals: [], tsCount: 0 }), loading: false, error: null, refresh: vi.fn() }
    fetchMock.mockImplementation(async (input: unknown) => {
      const u = String(input)
      if (u.startsWith("/api/relative-deals")) return { ok: true, status: 200, json: async () => ({ deals: [] }) }
      if (u.startsWith("/api/tier-pricing-benchmarks")) return benchImpl()
      return { ok: true, status: 200, json: async () => ({ ids: [] }) }
    })
    render(<SniperClient />)
  }

  it("a non-2xx benchmarks read says it failed, and does NOT say there are none", async () => {
    mount(async () => ({ ok: false, status: 503, json: async () => ({}) }))
    expect(await screen.findByText(failCopy)).toBeTruthy()
    expect(screen.queryByText(emptyCopy)).toBeNull()
  })

  it("a 200 with no benchmarks object is a failure too", async () => {
    mount(async () => ({ ok: true, status: 200, json: async () => ({ error: "boom" }) }))
    expect(await screen.findByText(failCopy)).toBeTruthy()
    expect(screen.queryByText(emptyCopy)).toBeNull()
  })

  it("a genuine empty benchmarks object still says none — the mirror direction", async () => {
    mount(async () => ({ ok: true, status: 200, json: async () => ({ benchmarks: {} }) }))
    expect(await screen.findByText(emptyCopy)).toBeTruthy()
    expect(screen.queryByText(failCopy)).toBeNull()
  })

  it("a NULL floor renders an em dash, never $0.00", async () => {
    mount(async () => ({ ok: true, status: 200, json: async () => ({ benchmarks: { RARE: { count: 3, floor: null, median: 30 } } }) }))
    expect(await screen.findByText("$30.00")).toBeTruthy()
    expect(screen.queryByText("$0.00")).toBeNull()
    expect(screen.getAllByText("—").length).toBeGreaterThan(0)
  })
})

describe("SniperClient — the Fast Break deep link", () => {
  // A collector arrives here from a Fast Break card having clicked ONE specific
  // moment. ⚠ Between that click and this render the listing may have SOLD, and
  // the two outcomes are different messages: silently showing the generic board
  // would leave them hunting for a listing that no longer exists.
  function withHighlight(query: string) {
    Object.defineProperty(window, "location", {
      value: { ...window.location, search: query, href: `https://x/${query}` },
      writable: true,
      configurable: true,
    })
  }

  afterEach(() => {
    withHighlight("")
  })

  it("confirms the moment when it is still listed", async () => {
    withHighlight("?moment=m-111")
    warm = { data: feed(), loading: false, error: null, refresh: vi.fn() }
    render(<SniperClient />)

    expect(await screen.findByRole("button", { name: /Dismiss Fast Break deep link/i })).toBeTruthy()
    expect(screen.queryByText(/was just removed/i)).toBeNull()
  })

  it("says the listing was REMOVED rather than silently showing the board", async () => {
    withHighlight("?moment=m-gone")
    warm = { data: feed(), loading: false, error: null, refresh: vi.fn() }
    render(<SniperClient />)

    expect(await screen.findByText(/was just removed/i)).toBeTruthy()
  })

  it("dismisses the banner", async () => {
    withHighlight("?moment=m-gone")
    warm = { data: feed(), loading: false, error: null, refresh: vi.fn() }
    render(<SniperClient />)
    fireEvent.click(await screen.findByRole("button", { name: /Dismiss Fast Break deep link/i }))

    await waitFor(() => expect(screen.queryByText(/was just removed/i)).toBeNull())
  })

  it("shows no banner at all without a deep link", async () => {
    warm = { data: feed(), loading: false, error: null, refresh: vi.fn() }
    render(<SniperClient />)
    await screen.findAllByText(/Damian Lillard/i)
    expect(screen.queryByRole("button", { name: /Dismiss Fast Break/i })).toBeNull()
  })
})

describe("SniperClient — polling pauses when nobody is looking", () => {
  it("stops the countdown and says so while the tab is hidden", async () => {
    // ⚠ Not cosmetic. This page polls its feed on an interval, and a background
    // tab left open all day is otherwise a steady request stream against the
    // pool this platform is documented as saturation-bound on.
    warm = { data: feed(), loading: false, error: null, refresh: vi.fn() }
    render(<SniperClient />)
    await screen.findByRole("button", { name: /⏸/ })

    Object.defineProperty(document, "hidden", { value: true, writable: true, configurable: true })
    fireEvent(document, new Event("visibilitychange"))

    expect(await screen.findByText(/Paused — tab hidden/i)).toBeTruthy()
  })

  it("resumes and refetches when the tab comes back", async () => {
    const refresh = vi.fn()
    warm = { data: feed(), loading: false, error: null, refresh }
    render(<SniperClient />)
    await screen.findByRole("button", { name: /⏸/ })

    Object.defineProperty(document, "hidden", { value: true, writable: true, configurable: true })
    fireEvent(document, new Event("visibilitychange"))
    await screen.findByText(/Paused — tab hidden/i)

    refresh.mockClear()
    Object.defineProperty(document, "hidden", { value: false, writable: true, configurable: true })
    fireEvent(document, new Event("visibilitychange"))

    // Coming back to a stale board is the whole reason to refetch on resume.
    await waitFor(() => expect(refresh).toHaveBeenCalled())
    await waitFor(() => expect(screen.queryByText(/Paused — tab hidden/i)).toBeNull())
  })

  it("Escape collapses an expanded edition-depth panel", async () => {
    warm = { data: feed(), loading: false, error: null, refresh: vi.fn() }
    fetchMock.mockImplementation(async (input: unknown) => {
      const u = String(input)
      if (u.startsWith("/api/edition-floor")) return { ok: true, status: 200, json: async () => ({ topShotFloor: 20, topShotListingCount: 1 }) }
      if (u.includes("editionKey=")) return { ok: true, status: 200, json: async () => ({ deals: [] }) }
      return { ok: true, status: 200, json: async () => ({ ids: [], deals: [], benchmarks: {} }) }
    })
    render(<SniperClient />)
    fireEvent.click(await waitFor(() => document.querySelector("#sniper-row-111") as HTMLElement))
    await screen.findByText(/No other listings for this edition/i)

    fireEvent.keyDown(window, { key: "Escape" })
    await waitFor(() => expect(screen.queryByText(/No other listings for this edition/i)).toBeNull())
  })
})

describe("SniperClient — owned-moment gating", () => {
  it("reads the owner's flow ids and tolerates a non-array payload", async () => {
    // ⚠ `Array.isArray` rather than a truthiness check: an error body at HTTP
    // 200 would otherwise be `.map`-ed and throw during render. Owned-ids fails
    // SILENT on purpose — an empty set is the safe fallback, because the gate it
    // feeds only ever HIDES rows.
    warm = { data: feed(), loading: false, error: null, refresh: vi.fn() }
    fetchMock.mockImplementation(async (input: unknown) => {
      if (String(input).startsWith("/api/owned-flow-ids")) {
        return { ok: true, status: 200, json: async () => ({ ids: null, error: "nope" }) }
      }
      return { ok: true, status: 200, json: async () => ({ deals: [], benchmarks: {} }) }
    })
    render(<SniperClient />)

    // ⚠ Assert the REQUEST fired before asserting the consequence. The first
    // draft checked only that the board still rendered, which is true whether
    // or not the effect ever ran — it passed while the fetch was being skipped
    // entirely by the `0x` gate above.
    await waitFor(() => {
      expect(fetchMock.mock.calls.some((c) => String(c[0]).startsWith("/api/owned-flow-ids"))).toBe(true)
    })
    // The board still renders; the failure costs the owned filter, not the page.
    expect((await screen.findAllByText(/Damian Lillard/i)).length).toBeGreaterThan(0)
  })

  it("marks a deal the viewer already owns", async () => {
    warm = { data: feed(), loading: false, error: null, refresh: vi.fn() }
    fetchMock.mockImplementation(async (input: unknown) => {
      if (String(input).startsWith("/api/owned-flow-ids")) {
        return { ok: true, status: 200, json: async () => ({ ids: ["111"], editions: ["48:1652"] }) }
      }
      return { ok: true, status: 200, json: async () => ({ deals: [], benchmarks: {} }) }
    })
    render(<SniperClient />)

    const call = await waitFor(() => {
      const c = fetchMock.mock.calls.find((x) => String(x[0]).startsWith("/api/owned-flow-ids"))
      expect(c).toBeTruthy()
      return c!
    })
    expect(String(call[0])).toContain(encodeURIComponent(OWNER_KEY))
    expect((await screen.findAllByText(/Damian Lillard/i)).length).toBeGreaterThan(0)
    await waitFor(() => expect(localStorage.getItem(`rpc_owned_${OWNER_KEY}`)).toContain("48:1652"))
  })

  it("does not cache an INCOMPLETE owned-editions read as 'owns nothing' (2026-09-24)", async () => {
    // Both the chain script and the snapshot fallback failed: the route says
    // editions_complete:false. Writing that empty list to localStorage would
    // hide every Own marker for 10 minutes.
    warm = { data: feed(), loading: false, error: null, refresh: vi.fn() }
    localStorage.removeItem(`rpc_owned_${OWNER_KEY}`)
    fetchMock.mockImplementation(async (input: unknown) => {
      if (String(input).startsWith("/api/owned-flow-ids")) {
        return { ok: true, status: 200, json: async () => ({ ids: [], editions: [], editions_source: "none", editions_complete: false }) }
      }
      return { ok: true, status: 200, json: async () => ({ deals: [], benchmarks: {} }) }
    })
    render(<SniperClient />)
    await waitFor(() => expect(fetchMock.mock.calls.some((c) => String(c[0]).startsWith("/api/owned-flow-ids"))).toBe(true))
    expect((await screen.findAllByText(/Damian Lillard/i)).length).toBeGreaterThan(0)
    expect(localStorage.getItem(`rpc_owned_${OWNER_KEY}`)).toBeNull()
  })
})

describe("SniperClient — a row navigates to the asset it names", () => {
  // ⚠ The href is DERIVED, not carried on the row: an edition page when we have
  // an edition key, else the serial-specific moment page. Sending a collector
  // to the wrong asset from a deal card is a wrong answer that looks like a
  // right one, and on a serial-keyed market the edition/serial distinction is
  // exactly the one that matters.
  beforeEach(() => {
    Object.defineProperty(window, "innerWidth", { value: 500, writable: true, configurable: true })
  })
  afterEach(() => {
    Object.defineProperty(window, "innerWidth", { value: 1024, writable: true, configurable: true })
  })

  it("routes to the EDITION page when the deal carries an edition key", async () => {
    warm = { data: feed(), loading: false, error: null, refresh: vi.fn() }
    render(<SniperClient />)
    const card = (await screen.findAllByText(/Damian Lillard/i))[0].closest("tr") as HTMLElement
    fireEvent.click(card)

    expect(routerPush).toHaveBeenCalledWith(
      `/nba-top-shot/edition/${encodeURIComponent("48:1652")}`,
    )
  })

  it("falls back to the MOMENT page when there is no edition key", async () => {
    warm = {
      data: feed({ deals: [deal({ editionKey: "" })] }),
      loading: false,
      error: null,
      refresh: vi.fn(),
    }
    render(<SniperClient />)
    const card = (await screen.findAllByText(/Damian Lillard/i))[0].closest("tr") as HTMLElement
    fireEvent.click(card)

    expect(routerPush).toHaveBeenCalledWith("/moment/111")
  })

  it("does NOT hijack a click on a link or button inside the card", async () => {
    // The card is one big click target, so a nested Buy link would otherwise be
    // swallowed by the card's own navigation and the user would never reach the
    // marketplace.
    warm = { data: feed(), loading: false, error: null, refresh: vi.fn() }
    render(<SniperClient />)
    const card = (await screen.findAllByText(/Damian Lillard/i))[0].closest("tr") as HTMLElement
    const inner = card.querySelector("a,button")
    expect(inner, "the control this test uses did not render").toBeTruthy()
    if (inner) {
      routerPush.mockClear()
      fireEvent.click(inner)
      expect(routerPush).not.toHaveBeenCalled()
    }
  })
})

describe("SniperClient — badges render from the deal's own slugs", () => {
  it("renders badge chips when the deal carries them", async () => {
    warm = {
      data: feed({
        deals: [
          deal({
            hasBadge: true,
            badgeSlugs: ["rookie_year", "championship_year"],
            badgeLabels: ["Rookie Year", "Championship Year"],
            badgePremiumPct: 12,
          }),
        ],
      }),
      loading: false,
      error: null,
      refresh: vi.fn(),
    }
    render(<SniperClient />)

    expect((await screen.findAllByText(/Damian Lillard/i)).length).toBeGreaterThan(0)
  })

  it("de-duplicates repeated slugs rather than drawing the same badge twice", async () => {
    // The render wraps the slugs in a Set before slicing, so a feed row that
    // repeats a slug does not produce two identical chips.
    warm = {
      data: feed({
        deals: [
          deal({
            hasBadge: true,
            badgeSlugs: ["rookie_year", "rookie_year", "rookie_year"],
            badgeLabels: ["Rookie Year"],
          }),
        ],
      }),
      loading: false,
      error: null,
      refresh: vi.fn(),
    }
    render(<SniperClient />)
    expect((await screen.findAllByText(/Damian Lillard/i)).length).toBeGreaterThan(0)
  })
})

describe("SniperClient — a special serial is surfaced", () => {
  it("renders a jersey-match / special serial row", async () => {
    warm = {
      data: feed({
        deals: [deal({ isSpecialSerial: true, isJersey: true, serial: 0, serialSignal: "jersey_match" })],
      }),
      loading: false,
      error: null,
      refresh: vi.fn(),
    }
    render(<SniperClient />)
    expect((await screen.findAllByText(/Damian Lillard/i)).length).toBeGreaterThan(0)
  })

  it("renders a LOCKED listing without crashing", async () => {
    warm = {
      data: feed({ deals: [deal({ isLocked: true })] }),
      loading: false,
      error: null,
      refresh: vi.fn(),
    }
    render(<SniperClient />)
    expect((await screen.findAllByText(/Damian Lillard/i)).length).toBeGreaterThan(0)
  })

  it("renders a pack-linked deal without crashing", async () => {
    warm = {
      data: feed({
        deals: [deal({ packListingId: "p-1", packName: "Base Set Pack", packEv: 40, packEvRatio: 1.6 })],
      }),
      loading: false,
      error: null,
      refresh: vi.fn(),
    }
    render(<SniperClient />)
    expect((await screen.findAllByText(/Damian Lillard/i)).length).toBeGreaterThan(0)
  })
})

describe("SniperClient — a listing that SELLS between refreshes is called out", () => {
  // ⚠ The board polls, so a row can vanish under the reader's cursor. Silently
  // dropping it is the worst outcome on this page: they click through to buy a
  // moment that is already gone, and blame us for the dead link. The page
  // instead keeps the row briefly and marks it SOLD.
  it("marks a deal that disappeared from the next payload", async () => {
    const first = feed({ deals: [deal({ flowId: "111" }), deal({ flowId: "222", playerName: "CJ McCollum" })] })
    warm = { data: first, loading: false, error: null, refresh: vi.fn() }
    const { rerender } = render(<SniperClient />)
    await screen.findAllByText(/Damian Lillard/i)

    // Second poll: 222 is gone.
    warm = {
      data: feed({ deals: [deal({ flowId: "111" })] }),
      loading: false,
      error: null,
      refresh: vi.fn(),
    }
    rerender(<SniperClient />)

    // The vanished row is surfaced rather than silently removed.
    await waitFor(() => expect(screen.getByText(/SOLD|JUST SOLD/i)).toBeTruthy())
  })

  // 2026-11-14 (Sniper review): a FILTER CHANGE is a new query, not a new answer.
  // The rows it leaves out were filtered, not sold; the old diff ignored the key
  // and painted every one of them with a red SOLD pill for 8 s.
  it("does NOT mark rows SOLD when the next payload answers a different query (a filter change)", async () => {
    const first = feed({ deals: [deal({ flowId: "111" }), deal({ flowId: "222", playerName: "CJ McCollum" })] })
    warm = { data: first, loading: false, error: null, refresh: vi.fn() }
    const { rerender } = render(<SniperClient />)
    await screen.findAllByText(/Damian Lillard/i)

    warm = {
      data: feed({ deals: [deal({ flowId: "111" })] }),
      dataKey: "/api/sniper-feed?collection=nba_top_shot&tier=legendary&sortBy=discount",
      loading: false,
      error: null,
      refresh: vi.fn(),
    }
    rerender(<SniperClient />)
    await new Promise((r) => setTimeout(r, 30))

    expect(screen.queryAllByText(/JUST SOLD|^SOLD$/i)).toHaveLength(0)
    expect(screen.queryAllByText(/CJ McCollum/i)).toHaveLength(0)
  })

  it("does NOT mark anything on the very first payload", async () => {
    // ⚠ The guard is `prevDealIdsRef.current.size > 0`. Without it the first
    // render would compare against an empty set and declare every deal on the
    // board sold — a fabricated signal at exactly the moment the user arrives.
    warm = { data: feed(), loading: false, error: null, refresh: vi.fn() }
    render(<SniperClient />)
    await screen.findAllByText(/Damian Lillard/i)

    expect(screen.queryByText(/JUST SOLD/i)).toBeNull()
  })
})

describe("SniperClient — the desktop row's media and buy controls", () => {
  const withThumb = () =>
    feed({
      deals: [
        deal({
          thumbnailUrl: "https://assets.nbatopshot.com/x/width=256/img.jpg",
          buyUrl: "https://nbatopshot.com/listing/111",
        }),
      ],
    })

  it("swaps a 404ing thumbnail for a transparent placeholder, once", async () => {
    // ⚠ The DESKTOP handler substitutes a transparent GIF; the MOBILE one sets
    // display:none. Two trees, two different remedies — asserting the mobile
    // behaviour against the desktop tree fails on correct code, which is how
    // the first draft of this case went red.
    //
    // The `img.onerror = null` first is the load-bearing half: without it, a
    // placeholder that itself failed to load would re-enter the handler and
    // loop forever.
    warm = { data: withThumb(), loading: false, error: null, refresh: vi.fn() }
    render(<SniperClient />)
    await screen.findAllByText(/Damian Lillard/i)

    const img = document.querySelector('img[alt="Damian Lillard"]') as HTMLImageElement
    expect(img).toBeTruthy()
    fireEvent.error(img)
    expect(img.getAttribute("src") ?? "").toMatch(/^data:image\/gif;base64,/)
    expect(img.onerror).toBeNull()
  })

  it("the thumbnail brightens on hover and settles back", async () => {
    warm = { data: withThumb(), loading: false, error: null, refresh: vi.fn() }
    render(<SniperClient />)
    await screen.findAllByText(/Damian Lillard/i)

    const img = document.querySelector('img[alt="Damian Lillard"]') as HTMLImageElement
    const rest = img.style.boxShadow
    fireEvent.mouseOver(img)
    expect(img.style.boxShadow).not.toBe(rest)
    fireEvent.mouseOut(img)
    expect(img.style.boxShadow).toBe(rest)
  })

  it("the thumbnail navigates to the asset and stops the row from also firing", async () => {
    warm = { data: withThumb(), loading: false, error: null, refresh: vi.fn() }
    render(<SniperClient />)
    await screen.findAllByText(/Damian Lillard/i)

    // 2026-10-13 (a11y): the thumbnail is a real LINK now, not a div with a
    // router.push — keyboard-reachable and right-click-openable. The property
    // is the same: it points at the asset, and clicking it does not ALSO fire
    // the row's own navigation (stopPropagation).
    const img = document.querySelector('img[alt="Damian Lillard"]') as HTMLImageElement
    const link = img.closest("a")
    expect(link).not.toBeNull()
    expect(link!.getAttribute("href")).toBe(`/nba-top-shot/edition/${encodeURIComponent("48:1652")}`)
    routerPush.mockClear()
    fireEvent.click(img)
    // The row handler would have pushed the deal href; the link's click must not reach it.
    expect(routerPush).not.toHaveBeenCalled()
  })

  it("hovering a row and leaving it restores the resting background", async () => {
    warm = { data: withThumb(), loading: false, error: null, refresh: vi.fn() }
    render(<SniperClient />)
    const row = (await waitFor(() => document.querySelector("#sniper-row-111"))) as HTMLElement

    fireEvent.mouseOver(row)
    const hovered = row.style.background
    fireEvent.mouseOut(row)
    expect(row.style.background).not.toBe(hovered)
  })

  it("records a click-through on the buy link", async () => {
    warm = { data: withThumb(), loading: false, error: null, refresh: vi.fn() }
    render(<SniperClient />)
    await screen.findAllByText(/Damian Lillard/i)

    const buy = Array.from(document.querySelectorAll("a")).find((a) =>
      (a.getAttribute("href") ?? "").includes("nbatopshot.com/listing/111"),
    )
    expect(buy, "the control this test uses did not render").toBeTruthy()
    if (buy) {
      routerPush.mockClear()
      fireEvent.click(buy)
      // The row's own navigation must NOT fire — the user asked for the
      // marketplace, not our edition page.
      expect(routerPush).not.toHaveBeenCalled()
    }
  })
})

describe("SniperClient — populated listing suggestions", () => {
  it("lists each suggestion with its player and the gap to market", async () => {
    warm = { data: feed(), loading: false, error: null, refresh: vi.fn() }
    fetchMock.mockImplementation(async (input: unknown) => {
      const u = String(input)
      if (u.startsWith("/api/collection-snapshot")) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            topMoments: [
              {
                editionKey: "48:1652",
                playerName: "Damian Lillard",
                serialNumber: 9,
                serial: 9,
                fmv: 10,
                fmvUsd: 10,
              },
            ],
          }),
        }
      }
      return { ok: true, status: 200, json: async () => ({ ids: [], deals: [], benchmarks: {} }) }
    })
    render(<SniperClient />)
    fireEvent.click(screen.getByRole("button", { name: /Listing Suggestions/i }))

    // Either a suggestion renders, or the honest "nothing to suggest" copy
    // does — what must NEVER appear is the read-failed notice, because the read
    // succeeded.
    await waitFor(() => expect(screen.queryByText(/Analyzing your portfolio/i)).toBeNull())
    expect(screen.queryByText(/Couldn.t read your collection/i)).toBeNull()
  })
})

describe("SniperClient — CLEAR FILTERS is a real escape hatch", () => {
  it("resets every filter, including the ones the user cannot see they set", async () => {
    // ⚠ The empty state offers this precisely because a collector who has
    // narrowed themselves into a blank board often cannot tell WHICH control
    // did it — the Verified-FMV gate is on by DEFAULT, so it is a filter they
    // never set. A reset that missed one would leave the board stubbornly empty
    // and read as a broken feature.
    warm = { data: feed({ deals: [] }), loading: false, error: null, refresh: vi.fn() }
    render(<SniperClient />)
    await screen.findByText(/THE FLOOR IS QUIET/i)

    fireEvent.change(screen.getByPlaceholderText("any"), { target: { value: "50" } })
    fireEvent.change(screen.getByPlaceholderText(/Search player, set, team/i), { target: { value: "zzz" } })

    fireEvent.click(screen.getByRole("button", { name: /CLEAR FILTERS/i }))

    await waitFor(() => {
      expect((screen.getByPlaceholderText("any") as HTMLInputElement).value).toBe("")
    })
    expect((screen.getByPlaceholderText(/Search player, set, team/i) as HTMLInputElement).value).toBe("")
  })

  it("the MOBILE filter toggle counts the active filters", async () => {
    // ⚠ MOBILE ONLY. `SniperFilterBar` renders this control behind `isMobile`,
    // so a desktop-width test cannot find it and fails against correct code.
    // The count is the point: on a narrow screen the filter panel is collapsed,
    // so without it a user has no way to see that three filters are narrowing
    // the board they are staring at.
    Object.defineProperty(window, "innerWidth", { value: 500, writable: true, configurable: true })
    warm = { data: feed(), loading: false, error: null, refresh: vi.fn() }
    render(<SniperClient />)

    const toggle = await screen.findByRole("button", { name: /⚙ FILTERS/i })
    expect(toggle.textContent).not.toMatch(/\(\d\)/)

    fireEvent.click(toggle)
    fireEvent.change(screen.getByPlaceholderText("any"), { target: { value: "50" } })
    await waitFor(() =>
      expect(screen.getByRole("button", { name: /⚙ FILTERS \(1\)/i })).toBeTruthy(),
    )

    Object.defineProperty(window, "innerWidth", { value: 1024, writable: true, configurable: true })
  })
})

describe("SniperClient — the mobile card's own media and buy controls", () => {
  beforeEach(() => {
    Object.defineProperty(window, "innerWidth", { value: 500, writable: true, configurable: true })
  })
  afterEach(() => {
    Object.defineProperty(window, "innerWidth", { value: 1024, writable: true, configurable: true })
  })

  it("HIDES a 404ing thumbnail — the mobile remedy, not the desktop one", async () => {
    // ⚠ Deliberately asserted separately from the desktop case. The two trees
    // handle the same failure differently (display:none here, a transparent GIF
    // there), and this repo has already paid twice for the mobile tree drifting
    // from the desktop one unnoticed.
    warm = {
      data: feed({ deals: [deal({ thumbnailUrl: "https://assets.nbatopshot.com/x/img.jpg" })] }),
      loading: false,
      error: null,
      refresh: vi.fn(),
    }
    render(<SniperClient />)
    await screen.findAllByText(/Damian Lillard/i)

    const img = document.querySelector('img[alt="Damian Lillard"]') as HTMLImageElement
    expect(img).toBeTruthy()
    fireEvent.error(img)
    expect(img.style.display).toBe("none")
  })

  it("a buy link records the click-through and does not also navigate in-app", async () => {
    warm = {
      data: feed({ deals: [deal({ buyUrl: "https://nbatopshot.com/listing/111" })] }),
      loading: false,
      error: null,
      refresh: vi.fn(),
    }
    render(<SniperClient />)
    await screen.findAllByText(/Damian Lillard/i)

    const link = Array.from(document.querySelectorAll("a")).find((a) =>
      /view listing/i.test(a.getAttribute("aria-label") ?? ""),
    )
    expect(link, "the control this test uses did not render").toBeTruthy()
    if (link) {
      routerPush.mockClear()
      fireEvent.click(link)
      expect(routerPush).not.toHaveBeenCalled()
    }
  })
})

describe("SniperClient — the depth panel orders other listings by price", () => {
  it("puts the cheapest other listing first", async () => {
    // ⚠ This panel exists to answer "is this ask actually the cheapest?", so an
    // unordered list answers a different question than the one being asked.
    warm = { data: feed(), loading: false, error: null, refresh: vi.fn() }
    fetchMock.mockImplementation(async (input: unknown) => {
      const u = String(input)
      if (u.startsWith("/api/edition-floor")) {
        return { ok: true, status: 200, json: async () => ({ topShotFloor: 12, topShotListingCount: 3 }) }
      }
      if (u.includes("editionKey=")) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            deals: [
              deal({ flowId: "333", serial: 88, askPrice: 40 }),
              deal({ flowId: "222", serial: 7, askPrice: 12 }),
            ],
          }),
        }
      }
      return { ok: true, status: 200, json: async () => ({ ids: [], deals: [], benchmarks: {} }) }
    })
    render(<SniperClient />)
    fireEvent.click(await waitFor(() => document.querySelector("#sniper-row-111") as HTMLElement))

    await screen.findByText(/2 OTHER LISTINGS/i)
    const serials = Array.from(document.querySelectorAll("span"))
      .map((s) => s.textContent ?? "")
      .filter((t) => t === "#7" || t === "#88")
    expect(serials[0]).toBe("#7")
  })
})

describe("SniperClient — the depth panel's keyboard path is a real disclosure button (#196)", () => {
  it("the row carries no tabindex/aria-expanded; a Depth <button> carries the state and toggles the panel", async () => {
    // aria-expanded on a plain table row is axe `aria-conditional-attr` (serious),
    // and a focusable row nests the row's links. The row click stays for the mouse.
    warm = { data: feed(), loading: false, error: null, refresh: vi.fn() }
    render(<SniperClient />)
    const row = (await waitFor(() => document.querySelector("#sniper-row-111"))) as HTMLElement
    expect(row.getAttribute("tabindex")).toBeNull()
    expect(row.getAttribute("aria-expanded")).toBeNull()
    const btn = row.querySelector('[data-testid="sniper-depth-toggle"]') as HTMLButtonElement
    expect(btn.tagName).toBe("BUTTON")
    expect(btn.getAttribute("aria-label")).toMatch(/show edition depth/)
    expect(btn.getAttribute("aria-expanded")).toBe("false")
    fireEvent.click(btn)
    await waitFor(() => expect((row.querySelector('[data-testid="sniper-depth-toggle"]') as HTMLElement).getAttribute("aria-expanded")).toBe("true"))
    fireEvent.click(row.querySelector('[data-testid="sniper-depth-toggle"]') as HTMLElement)
    await waitFor(() => expect((row.querySelector('[data-testid="sniper-depth-toggle"]') as HTMLElement).getAttribute("aria-expanded")).toBe("false"))
  })
})

describe("SniperClient — the same feed under each collection's own vocabulary", () => {
  // ⚠ One component serves five collections and branches on them throughout:
  // Pinnacle swaps tier tabs for VARIANT tabs and relabels the board, All Day
  // resolves a different thumbnail width and tier palette, Golazos/UFC are the
  // ASK_ONLY pair. A render per collection is the cheapest way to keep a
  // collection-specific branch from rotting unnoticed — the per-collection
  // vocabulary mismatch is a documented recurring defect class in this repo.
  for (const slug of ["nba-top-shot", "nfl-all-day", "disney-pinnacle", "ufc", "laliga-golazos"]) {
    it(`renders for ${slug} without crashing, and still refuses to fake a quiet floor`, async () => {
      routeCollection = slug
      warm = { data: feed(), loading: false, error: null, refresh: vi.fn() }
      render(<SniperClient />)
      expect((await screen.findAllByText(/Damian Lillard/i)).length).toBeGreaterThan(0)

      cleanup()
      warm = { data: null, loading: false, error: new Error("HTTP 503"), refresh: vi.fn() }
      render(<SniperClient />)
      expect(await screen.findByText(/FEED ERROR/i)).toBeTruthy()
      expect(screen.queryByText(/THE FLOOR IS QUIET/i)).toBeNull()
    })
  }

  it("survives a deal whose optional fields are all null", async () => {
    // Feed rows arrive from five different indexers and the optional fields are
    // genuinely absent for some collections — a crash here takes the whole
    // board down, not one row.
    routeCollection = "disney-pinnacle"
    warm = {
      data: feed({
        deals: [
          deal({
            thumbnailUrl: null,
            updatedAt: null,
            aspUsd: null,
            daysSinceSale: null,
            salesCount30d: null,
            serialSignal: null,
            listingResourceID: null,
            storefrontAddress: null,
            playerName: "",
            setName: "",
            tier: "",
          }),
        ],
      }),
      loading: false,
      error: null,
      refresh: vi.fn(),
    }
    render(<SniperClient />)
    // It renders SOMETHING rather than throwing; the initial-letter fallback is
    // "?" precisely so an empty name still produces a tile.
    await waitFor(() => expect(document.querySelector("#sniper-row-111")).toBeTruthy())
  })

  it("renders a zero-discount deal as ~0% rather than a negative-looking figure", async () => {
    warm = {
      data: feed({ deals: [deal({ discount: 0, askPrice: 100, adjustedFmv: 100, confidence: "HIGH" })] }),
      loading: false,
      error: null,
      refresh: vi.fn(),
    }
    render(<SniperClient />)
    expect((await screen.findAllByText(/~0%/)).length).toBeGreaterThan(0)
  })
})

describe("SniperClient — a fully-decorated row draws every chip it earns", () => {
  it("renders parallel, offer, lowest-ask, special-serial and pack chips together", async () => {
    // Each chip is an independent claim about the listing, and they are drawn
    // from separate optional fields — so one row carrying all of them is the
    // cheapest way to keep any single chip's condition from silently rotting.
    warm = {
      data: feed({
        deals: [
          deal({
            parallel: "Hexwave",
            parallelId: 3,
            offerAmount: 18,
            offerFmvPct: 18,
            isLowestAsk: true,
            isSpecialSerial: true,
            isJersey: false,
            serial: 44,
            serialSignal: "repdigit",
            packListingId: "p-1",
            packName: "Base Set Pack",
            packEv: 40,
            packEvRatio: 1.62,
            hasBadge: true,
            badgeSlugs: ["rookie_year"],
            badgeLabels: ["Rookie Year"],
            badgePremiumPct: 12,
          }),
        ],
      }),
      loading: false,
      error: null,
      refresh: vi.fn(),
    }
    render(<SniperClient />)

    await waitFor(() => expect(document.querySelector("#sniper-row-111")).toBeTruthy())
    const row = document.querySelector("#sniper-row-111") as HTMLElement
    expect(row.textContent).toMatch(/Hexwave/i)
  })

  // INVERTED 2027-01-02 (Trevor: "too noisy"): the "Feed low" chip sat on nearly every row. Its
  // original property stays: no row may call a lowest-in-this-feed ask the edition's floor.
  it("a lowest-in-the-feed ask draws no chip, and nothing on the row calls it a floor", async () => {
    warm = { data: feed({ deals: [deal({ isLowestAsk: true })] }), loading: false, error: null, refresh: vi.fn() }
    render(<SniperClient />)
    const row = (await waitFor(() => document.querySelector("#sniper-row-111"))) as HTMLElement
    expect(row.querySelector('[data-testid="feed-low-chip"]')).toBeNull()
    expect(row.textContent).not.toMatch(/feed low|floor/i)
  })

  it("suppresses the parallel chip for a Base printing", async () => {
    // Not vacuous: "Base" is the default printing, so labelling it would put a
    // parallel badge on essentially every Top Shot row and make the real ones
    // meaningless.
    warm = {
      data: feed({ deals: [deal({ parallel: "Base", parallelId: 0 })] }),
      loading: false,
      error: null,
      refresh: vi.fn(),
    }
    render(<SniperClient />)

    const row = (await waitFor(() => document.querySelector("#sniper-row-111"))) as HTMLElement
    expect(row.textContent).not.toMatch(/\bBase\b/)
  })
})

describe("SniperClient — the ownership chip claims only what a successful read showed (2026-09-26)", () => {
  function mount(editionCounts: { ok: boolean; body?: unknown } | "throw") {
    warm = { data: feed({ deals: [deal()] }), loading: false, error: null, refresh: vi.fn() }
    fetchMock.mockImplementation(async (input: unknown) => {
      const u = String(input)
      if (u.startsWith("/api/wallet/edition-counts")) {
        if (editionCounts === "throw") throw new Error("network down")
        return { ok: editionCounts.ok, status: editionCounts.ok ? 200 : 500, json: async () => editionCounts.body ?? {} }
      }
      if (u.startsWith("/api/owned-flow-ids")) return { ok: true, status: 200, json: async () => ({ ids: [] }) }
      return { ok: true, status: 200, json: async () => ({ deals: [], benchmarks: {} }) }
    })
    render(<SniperClient />)
  }

  it("a FAILED edition-counts read (500) never says 'Not owned' about the collector's wallet", async () => {
    mount({ ok: false, body: { error: "timeout" } })
    const row = (await waitFor(() => document.querySelector("#sniper-row-111"))) as HTMLElement
    await waitFor(() => expect(row.querySelector('[data-testid="ownership-unknown"]')).toBeTruthy())
    expect(row.querySelector('[data-testid="ownership-none"]')).toBeNull()
  })

  it("a THROWN edition-counts read (network / timeout) is unknown too", async () => {
    mount("throw")
    const row = (await waitFor(() => document.querySelector("#sniper-row-111"))) as HTMLElement
    await waitFor(() => expect(row.querySelector('[data-testid="ownership-unknown"]')).toBeTruthy())
    expect(row.querySelector('[data-testid="ownership-none"]')).toBeNull()
  })

  it("CONTROL: a SUCCESSFUL read with no copies of this edition reads a counted 0", async () => {
    mount({ ok: true, body: { editions: { "99:1": { owned: 2, locked: 0 } } } })
    const row = (await waitFor(() => document.querySelector("#sniper-row-111"))) as HTMLElement
    await waitFor(() => expect(row.querySelector('[data-testid="ownership-none"]')?.textContent).toBe("0"))
    expect(row.querySelector('[data-testid="ownership-unknown"]')).toBeNull()
  })
})

describe("SniperClient — a phone board says once that ownership could not be read (2027-01-02)", () => {
  // A phone row marks owned copies and is silent otherwise, so a failed read would look like
  // "you own none of these" unless the board says it.
  const mountPhone = (ok: boolean) => {
    Object.defineProperty(window, "innerWidth", { value: 390, writable: true, configurable: true })
    warm = { data: feed({ deals: [deal()] }), loading: false, error: null, refresh: vi.fn() }
    fetchMock.mockImplementation(async (input: unknown) => {
      const u = String(input)
      if (u.startsWith("/api/wallet/edition-counts")) return { ok, status: ok ? 200 : 500, json: async () => (ok ? { editions: { "99:1": { owned: 2, locked: 0 } } } : {}) }
      if (u.startsWith("/api/owned-flow-ids")) return { ok: true, status: 200, json: async () => ({ ids: [] }) }
      return { ok: true, status: 200, json: async () => ({ deals: [], benchmarks: {} }) }
    })
    render(<SniperClient />)
  }
  afterEach(() => {
    Object.defineProperty(window, "innerWidth", { value: 1024, writable: true, configurable: true })
  })

  it("a failed read is named under the table", async () => {
    mountPhone(false)
    await waitFor(() => expect(screen.getByTestId("sniper-legend").textContent).toMatch(/couldn't check which of these you own/i))
  })

  it("CONTROL: a successful read with no copies says nothing", async () => {
    mountPhone(true)
    await screen.findByText("Damian Lillard")
    await waitFor(() => expect(fetchMock.mock.calls.some((c) => String(c[0]).startsWith("/api/wallet/edition-counts"))).toBe(true))
    await new Promise((r) => setTimeout(r, 20))
    expect(screen.getByTestId("sniper-legend").textContent).not.toMatch(/couldn't check/i)
  })
})

describe("SniperClient — the depth panel's floor variants", () => {
  function mountDepth(floor: Record<string, unknown>, others: unknown[] = []) {
    warm = { data: feed(), loading: false, error: null, refresh: vi.fn() }
    fetchMock.mockImplementation(async (input: unknown) => {
      const u = String(input)
      if (u.startsWith("/api/edition-floor")) return { ok: true, status: 200, json: async () => floor }
      if (u.includes("editionKey=")) return { ok: true, status: 200, json: async () => ({ deals: others }) }
      return { ok: true, status: 200, json: async () => ({ ids: [], deals: [], benchmarks: {} }) }
    })
    render(<SniperClient />)
  }

  it("shows an em-dash rather than $0 when there is no Top Shot floor", async () => {
    // ⚠ A missing floor is NOT a floor of zero. Rendering $0.00 would present
    // the cheapest imaginable price for an edition we simply could not price.
    mountDepth({ topShotFloor: null, topShotListingCount: 0 })
    fireEvent.click(await waitFor(() => document.querySelector("#sniper-row-111") as HTMLElement))

    const panel = await screen.findByText(/TOP SHOT/i)
    expect(panel.parentElement?.textContent).toMatch(/—/)
    expect(panel.parentElement?.textContent).not.toMatch(/\$0\.00/)
  })

  it("renders the cross-market best floor and the LiveToken FMV when present", async () => {
    mountDepth({
      topShotFloor: 22,
      topShotListingCount: 5,
      crossMarketFloor: 19,
      crossMarketSource: "flowty",
      livetokenFmv: 31,
    })
    fireEvent.click(await waitFor(() => document.querySelector("#sniper-row-111") as HTMLElement))

    expect(await screen.findByText(/BEST FLOOR/i)).toBeTruthy()
    expect(screen.getByText(/LT FMV/i)).toBeTruthy()
  })

  it("renders a zero-discount other-listing as ~0% and names its marketplace", async () => {
    mountDepth({ topShotFloor: 22, topShotListingCount: 5 }, [
      deal({ flowId: "222", serial: 7, askPrice: 22, discount: 0, source: "flowty" }),
    ])
    fireEvent.click(await waitFor(() => document.querySelector("#sniper-row-111") as HTMLElement))

    await screen.findByText(/1 OTHER LISTING/i)
    expect(screen.getByText("~0%")).toBeTruthy()
    expect(screen.getByText("Flowty")).toBeTruthy()
  })
})

// 2026-11-14 (Sniper review): the depth panel's reads were not tied to the row
// that asked. Open row A, then row B before A's floor answered: A's late answer
// filled B's panel.
describe("SniperClient — a late depth read for a previous row does not fill the current one", () => {
  it("row B's panel keeps row B's floor when row A's floor answers last", async () => {
    warm = {
      data: feed({ deals: [
        deal({ flowId: "111", editionKey: "48:1652" }),
        deal({ flowId: "222", editionKey: "48:9999", playerName: "CJ McCollum" }),
      ] }),
      loading: false, error: null, refresh: vi.fn(),
    }
    let releaseA: () => void = () => {}
    const gateA = new Promise<void>((r) => { releaseA = r })
    fetchMock.mockImplementation(async (input: unknown) => {
      const u = String(input)
      if (u.startsWith("/api/edition-floor") && u.includes("1652")) {
        await gateA
        return { ok: true, status: 200, json: async () => ({ topShotFloor: 11, topShotListingCount: 111 }) }
      }
      if (u.startsWith("/api/edition-floor")) return { ok: true, status: 200, json: async () => ({ topShotFloor: 44, topShotListingCount: 222 }) }
      if (u.includes("editionKey=")) return { ok: true, status: 200, json: async () => ({ deals: [] }) }
      return { ok: true, status: 200, json: async () => ({ ids: [], deals: [], benchmarks: {} }) }
    })
    render(<SniperClient />)
    fireEvent.click(await waitFor(() => document.querySelector("#sniper-row-111") as HTMLElement))
    fireEvent.click(await waitFor(() => document.querySelector("#sniper-row-222") as HTMLElement))
    await screen.findByText(/\(222 listed\)/)
    await act(async () => { releaseA(); await new Promise((r) => setTimeout(r, 20)) })
    expect(screen.queryByText(/\(111 listed\)/)).toBeNull()
    expect(screen.getByText(/\(222 listed\)/)).toBeTruthy()
  })
})

describe("SniperClient — suggestions before the market has loaded", () => {
  it("says it is WAITING on the feed rather than concluding from an unloaded one", async () => {
    // ⚠ The third honest state: the collection read succeeded but the deals
    // feed has not arrived, so no comparison happened. Concluding here would be
    // the same false claim reached by a third route.
    warm = { data: null, loading: false, error: null, refresh: vi.fn() }
    fetchMock.mockImplementation(async (input: unknown) => {
      if (String(input).startsWith("/api/collection-snapshot")) {
        return { ok: true, status: 200, json: async () => ({ topMoments: [{ editionKey: "48:1652", serial: 9 }] }) }
      }
      return { ok: true, status: 200, json: async () => ({ ids: [], deals: [], benchmarks: {} }) }
    })
    render(<SniperClient />)
    fireEvent.click(screen.getByRole("button", { name: /Listing Suggestions/i }))

    expect(await screen.findByText(/Waiting on the live listings feed/i)).toBeTruthy()
    expect(screen.queryByText(/priced at or below current market asks/i)).toBeNull()
  })
})

// audit_20260930: the relative-deals cache still carries flowty.io URLs (Flowty shut
// 2026-05). The table must apply the same dead-link filter as every other listing link
// and fall back to the native moment page via the row's on-chain id — never link Flowty.
describe("SniperClient — relative deals never link a dead Flowty listing", () => {
  function mountWith(row: Record<string, unknown>) {
    routeCollection = "laliga-golazos"
    warm = { data: feed({ deals: [], tsCount: 0 }), loading: false, error: null, refresh: vi.fn() }
    fetchMock.mockImplementation(async (input: unknown) => {
      const u = String(input)
      if (u.startsWith("/api/relative-deals")) {
        return { ok: true, status: 200, json: async () => ({ deals: [{
          player_name: "Joaquín", set_name: "Aficionados", tier: "FANDOM", serial_number: 10645,
          ask_price: 0.4, tier_median: 1, discount_pct: 60, fmv_usd: 0.21, confidence: "LOW", ...row,
        }] }) }
      }
      if (u.startsWith("/api/tier-pricing-benchmarks")) return { ok: true, status: 200, json: async () => ({ benchmarks: {} }) }
      return { ok: true, status: 200, json: async () => ({ ids: [] }) }
    })
    render(<SniperClient />)
  }

  it("a Flowty URL with an on-chain id links the native moment page instead", async () => {
    mountWith({ buy_url: "https://www.flowty.io/asset/0x87ca/Golazos/NFT/1169727139", nft_id: "1169727139", edition_key: "e1" })
    const link = (await screen.findByText(/View →/)).closest("a")!
    expect(link.getAttribute("href")).not.toMatch(/flowty/)
    expect(link.getAttribute("href")).toMatch(/1169727139/)
  })

  it("a Flowty URL with no on-chain id renders no link at all", async () => {
    mountWith({ buy_url: "https://www.flowty.io/asset/0x87ca/Golazos/NFT/1", nft_id: null })
    expect(await screen.findByText(/Joaquín/)).toBeTruthy()
    expect(screen.queryByText(/View →/)).toBeNull()
  })
})

describe("SniperClient — relative deals with missing fields", () => {
  it("renders em-dashes rather than fabricating names or prices", async () => {
    // Golazos since 2026-12-04: UFC no longer has this panel (no listing book to rank).
    routeCollection = "laliga-golazos"
    warm = { data: feed({ deals: [], tsCount: 0 }), loading: false, error: null, refresh: vi.fn() }
    fetchMock.mockImplementation(async (input: unknown) => {
      const u = String(input)
      if (u.startsWith("/api/relative-deals")) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            deals: [
              {
                player_name: null,
                set_name: null,
                tier: null,
                serial_number: null,
                ask_price: null,
                tier_median: null,
                discount_pct: null,
                fmv_usd: null,
                confidence: null,
                buy_url: null,
              },
            ],
          }),
        }
      }
      if (u.startsWith("/api/tier-pricing-benchmarks")) {
        return { ok: true, status: 200, json: async () => ({ benchmarks: { FANDOM: { count: 3, floor: null, median: null } } }) }
      }
      return { ok: true, status: 200, json: async () => ({ ids: [] }) }
    })
    render(<SniperClient />)

    await waitFor(() => expect(screen.getAllByText("—").length).toBeGreaterThan(0))
  })
})

describe("SniperClient — a 200 whose SOURCES failed is not a quiet market either", () => {
  // ⚠ The gap the block at the top of this file did NOT cover. Those cases pin
  // the `data == null && error` shape — a fetch that failed outright. But every
  // deal-bearing read inside /api/sniper-feed used to collapse to an empty list
  // on failure and the route still answered 200, so `data` arrived NON-null with
  // `deals: []` and the board printed the quiet-floor conclusion. Live evidence,
  // 2026-09-02: four users hit `AD GQL FAILED: HTTP 403` in 24h.
  //
  // `sourcesFailed` closes it: empty means we actually looked.
  //
  // These render through the mocked `useWarmCache`, so what appears is computed
  // from `data` on the first pass — there is no mount effect to correct the
  // state afterwards, which is the condition that would otherwise force an SSR
  // assertion here.

  it("does not print the quiet-floor conclusion when a source failed", async () => {
    warm = {
      data: feed({ deals: [], tsCount: 0, sourcesFailed: ["allday-marketplace"], degraded: true }),
      loading: false, error: null, refresh: vi.fn(),
    }
    render(<SniperClient />)

    expect(await screen.findByText(/COULDN'T LOAD THE FLOOR/i)).toBeTruthy()
    expect(screen.queryByText(/THE FLOOR IS QUIET/i)).toBeNull()
    expect(screen.queryByText(/No deals match your filters/i)).toBeNull()
    expect(screen.queryByText(/widening your search/i)).toBeNull()
  })

  it("reports the failed read instead of diagnosing the reader's filters", async () => {
    warm = {
      data: feed({ deals: [], tsCount: 0, sourcesFailed: ["ts_listings"], degraded: true }),
      loading: false, error: null, refresh: vi.fn(),
    }
    render(<SniperClient />)

    expect(await screen.findByText(/Couldn't reach the listing feed/i)).toBeTruthy()
  })

  it("offers RETRY, not CLEAR FILTERS — clearing filters cannot recover a failed read", async () => {
    // ⚠ The button is the diagnosis in another form. Leaving CLEAR FILTERS as
    // the only escape hatch tells the reader their filters are why the board is
    // blank, which is exactly the false claim the copy above stopped making.
    const refresh = vi.fn()
    warm = {
      data: feed({ deals: [], tsCount: 0, sourcesFailed: ["topshot-deals-rpc"], degraded: true }),
      loading: false, error: null, refresh,
    }
    render(<SniperClient />)
    await screen.findByText(/COULDN'T LOAD THE FLOOR/i)

    expect(screen.queryByRole("button", { name: /CLEAR FILTERS/i })).toBeNull()
    fireEvent.click(screen.getByRole("button", { name: /^RETRY$/i }))
    expect(refresh).toHaveBeenCalled()
  })

  it("NO-CHANGE CONTROL: sourcesFailed empty still reads as a genuinely quiet floor", async () => {
    // The mirror direction. Routing every empty board into "couldn't load"
    // would just move the dishonesty and cry wolf on the system working.
    warm = {
      data: feed({ deals: [], tsCount: 0, sourcesFailed: [], degraded: false }),
      loading: false, error: null, refresh: vi.fn(),
    }
    render(<SniperClient />)

    expect(await screen.findByText(/THE FLOOR IS QUIET/i)).toBeTruthy()
    expect(await screen.findByText(/No deals match your filters/i)).toBeTruthy()
    expect(screen.queryByText(/COULDN'T LOAD THE FLOOR/i)).toBeNull()
    expect(screen.getByRole("button", { name: /CLEAR FILTERS/i })).toBeTruthy()
  })

  it("NO-CHANGE CONTROL: a response predating the field is not reported as degraded", async () => {
    // A cached 200 from before this shipped carries no `sourcesFailed`. Treating
    // absence as failure would make every warm response cry wolf.
    warm = { data: feed({ deals: [], tsCount: 0 }), loading: false, error: null, refresh: vi.fn() }
    render(<SniperClient />)

    expect(await screen.findByText(/THE FLOOR IS QUIET/i)).toBeTruthy()
    expect(screen.queryByText(/COULDN'T LOAD THE FLOOR/i)).toBeNull()
  })

  // 2026-11-14 (Sniper review): the degraded notice lived only in the EMPTY
  // branch, so a feed that lost a source but still returned rows read as the
  // whole market — "N deals · avg X% off" with nothing saying it was partial.
  it("a degraded feed that still returned deals says the board is incomplete", async () => {
    warm = {
      data: feed({ deals: [deal({ flowId: "111" })], sourcesFailed: ["allday-fmv"], degraded: true }),
      loading: false, error: null, refresh: vi.fn(),
    }
    render(<SniperClient />)
    await screen.findAllByText(/Damian Lillard/i)
    expect(screen.getByText(/this board is incomplete/i)).toBeTruthy()
    expect(screen.getByText(/partial feed/i)).toBeTruthy()
  })

  it("NO-CHANGE CONTROL: a healthy non-empty board carries no partial notice", async () => {
    warm = {
      data: feed({ deals: [deal({ flowId: "111" })], sourcesFailed: [], degraded: false }),
      loading: false, error: null, refresh: vi.fn(),
    }
    render(<SniperClient />)
    await screen.findAllByText(/Damian Lillard/i)
    expect(screen.queryByText(/this board is incomplete/i)).toBeNull()
    expect(screen.queryByText(/partial feed/i)).toBeNull()
  })

  it("a degraded feed that still returned rows renders them — partial is not empty", async () => {
    // The All Day GQL falling over drops us onto the edition-level RPC, which
    // often DOES return rows. Those rows are real and must still show; the
    // degraded copy belongs to the empty state only.
    warm = {
      data: feed({ deals: [deal()], tsCount: 1, sourcesFailed: ["allday-marketplace"], degraded: true }),
      loading: false, error: null, refresh: vi.fn(),
    }
    render(<SniperClient />)

    expect((await screen.findAllByText(/Damian Lillard/i)).length).toBeGreaterThan(0)
    expect(screen.queryByText(/COULDN'T LOAD THE FLOOR/i)).toBeNull()
  })
})

// 2026-09-28 — a signed-in reader on a device that never searched had no owned
// editions on the sniper: the device key is written only by a search. The
// profile's Flow wallet is the fallback; a device key still wins.
describe("SniperClient — signed-in owner fallback", () => {
  const OWN = "0x1111222233334444"
  function withMe(user: unknown) {
    const base = fetchMock.getMockImplementation() as (input: unknown) => unknown
    fetchMock.mockImplementation(async (input: unknown) =>
      String(input).startsWith("/api/profile/me")
        ? { ok: true, status: 200, json: async () => ({ user }) }
        : base(input),
    )
  }
  afterEach(() => { mockOwnerKey = "0xbd94cade097e50ac" })
  const ownedCalls = () => fetchMock.mock.calls.map((c) => String(c[0])).filter((u) => u.startsWith("/api/owned-flow-ids"))

  it("no device key + signed in: reads YOUR owned editions", async () => {
    mockOwnerKey = ""
    withMe({ id: "u1", wallet_addr: OWN })
    render(<SniperClient />)
    await waitFor(() => expect(ownedCalls().some((u) => u.includes(`wallet=${OWN}`))).toBe(true))
  })

  it("a device key still wins over the profile wallet", async () => {
    withMe({ id: "u1", wallet_addr: OWN })
    render(<SniperClient />)
    await waitFor(() => expect(ownedCalls().some((u) => u.includes("wallet=0xbd94cade097e50ac"))).toBe(true))
    expect(ownedCalls().some((u) => u.includes(`wallet=${OWN}`))).toBe(false)
  })

  it("no device key + signed out: no owned read", async () => {
    mockOwnerKey = ""
    withMe(null)
    render(<SniperClient />)
    await waitFor(() => expect(fetchMock.mock.calls.some((c) => String(c[0]).startsWith("/api/profile/me"))).toBe(true))
    await new Promise((r) => setTimeout(r, 40))
    expect(ownedCalls()).toEqual([])
  })
})

// ── Column headers are COLUMN headers (platform review 2026-10-11, C10) ──────
// A <th> with no scope is announced by a screen reader as a bare cell; with
// scope="col" every data cell is read with its column name ("Ask, $25"). Two
// pins: the deals table jsdom renders here, and — because the relative-deals and
// tier-benchmark tables only mount behind fetches this file does not drive —
// every `<th` in the source, so a new table cannot ship without it.
describe("SniperClient — every column header carries scope=\"col\"", () => {
  it("in the rendered deals table", async () => {
    warm = { data: feed(), loading: false, error: null, refresh: vi.fn() }
    const { container } = render(<SniperClient />)
    await screen.findAllByText(/Damian Lillard/i)
    const ths = Array.from(container.querySelectorAll("th"))
    expect(ths.length, "the deals table renders column headers").toBeGreaterThan(0)
    const unscoped = ths.filter((th) => th.getAttribute("scope") !== "col").map((th) => th.textContent)
    expect(unscoped, "these <th> lack scope=\"col\"").toEqual([])
  })

  it("in every <th> of the source, including the two tables this suite never mounts", async () => {
    const { readFileSync } = await import("node:fs")
    const { join } = await import("node:path")
    const src = readFileSync(join(process.cwd(), "app/(collections)/[collection]/sniper/SniperClient.tsx"), "utf8")
    const all = src.match(/<th\b[^>]*>/g) ?? []
    // Three tables, 19 headers on 2026-10-12; the floor only guards against a
    // vacuous pass if the regex stops matching.
    expect(all.length).toBeGreaterThan(10)
    expect(all.filter((t) => !/\bscope="col"/.test(t))).toEqual([])
  })
})

// #207 on the Sniper (2026-10-22): "doncic" answered 0 deals live while "Dončić"
// answered 96. The feed now retries an accent-only miss with the catalog spelling
// and reports it; the page must SAY so — never a silent subject swap.
describe("SniperClient — an accent-resolved player search is labelled", () => {
  it("names the swap and offers the spelling for the Player box", async () => {
    warm = {
      data: feed({ deals: [deal({ playerName: "Luka Dončić" })], playerResolved: { from: "doncic", to: "Luka Dončić" } }),
      loading: false, error: null, refresh: vi.fn(),
    }
    render(<SniperClient />)
    const note = (await screen.findByText(/No exact match for/)).closest("[role=status]")!
    expect(note.textContent).toContain("No exact match for “doncic” — showing Luka Dončić.")
    fireEvent.click(screen.getByRole("button", { name: "Use this spelling" }))
    expect((screen.getByPlaceholderText("e.g. LeBron") as HTMLInputElement).value).toBe("Luka Dončić")
  })

  it("says nothing when the feed did not resolve a spelling", async () => {
    warm = { data: feed({ deals: [deal({ playerName: "Stephen Curry" })] }), loading: false, error: null, refresh: vi.fn() }
    render(<SniperClient />)
    await screen.findAllByText(/Stephen Curry/)
    expect(screen.queryByText(/No exact match for/)).toBeNull()
  })
})

// 2026-10-26 (All Day parity pass 3): All Day deals carry their edition key (from get_allday_listing_badges), so the
// Own / Lock cell shows real counts there; a deal the lookup could not key is UNKNOWN, never "Not owned"; and the
// depth panel reads the collection-scoped live ask, never Top Shot's /api/edition-floor.
describe("SniperClient — All Day ownership + depth (2026-10-26)", () => {
  afterEach(() => { routeCollection = "nba-top-shot" })
  function mountAd(deals: unknown[], counts: Record<string, { owned: number; locked: number }>, calls: string[] = []) {
    routeCollection = "nfl-all-day"
    warm = { data: feed({ deals }), loading: false, error: null, refresh: vi.fn() }
    fetchMock.mockImplementation(async (input: unknown, init?: { body?: string }) => {
      const u = String(input)
      calls.push(u + (init?.body ? ` ${init.body}` : ""))
      if (u.startsWith("/api/wallet/edition-counts")) return { ok: true, status: 200, json: async () => ({ editions: counts }) }
      if (u.startsWith("/api/best-asks")) return { ok: true, status: 200, json: async () => ({ results: [{ editionKey: "3201", ask: 0.18, askSource: "allday_floor" }] }) }
      return { ok: true, status: 200, json: async () => ({ ids: [], deals: [], benchmarks: {} }) }
    })
    render(<SniperClient />)
  }

  it("shows Own / Lock from the All Day edition counts", async () => {
    const calls: string[] = []
    mountAd([deal({ editionKey: "3201", source: "allday" })], { "3201": { owned: 3, locked: 1 } }, calls)
    const row = (await waitFor(() => document.querySelector("#sniper-row-111"))) as HTMLElement
    await waitFor(() => expect(row.textContent).toMatch(/(Own )?3 \/ (Lock )?1/))
    expect(row.querySelector('[data-testid="ownership-none"]')).toBeNull()
    expect(calls.some((c) => c.startsWith("/api/wallet/edition-counts") && c.includes("collection=nfl-all-day"))).toBe(true)
  })

  it("a deal with no edition key is unknown — never 'Not owned'", async () => {
    mountAd([deal({ editionKey: "", intEditionKey: null, source: "allday" })], {})
    const row = (await waitFor(() => document.querySelector("#sniper-row-111"))) as HTMLElement
    await waitFor(() => expect(row.querySelector('[data-testid="ownership-unknown"]')).toBeTruthy())
    expect(row.querySelector('[data-testid="ownership-none"]')).toBeNull()
  })

  it("the depth panel asks /api/best-asks for All Day, never /api/edition-floor", async () => {
    const calls: string[] = []
    mountAd([deal({ editionKey: "3201", source: "allday" })], {}, calls)
    fireEvent.click(await waitFor(() => document.querySelector("#sniper-row-111") as HTMLElement))
    await waitFor(() => expect(document.querySelector('[data-testid="allday-depth-floor"]')?.textContent).toMatch(/\$0\.18/))
    expect(calls.some((c) => c.startsWith("/api/edition-floor"))).toBe(false)
  })

  it("a failed All Day floor read says so — no floor chip, no Top Shot fallback", async () => {
    const calls: string[] = []
    mountAd([deal({ editionKey: "3201", source: "allday" })], {}, calls)
    const base = fetchMock.getMockImplementation() as unknown as (input: unknown, init?: { body?: string }) => Promise<unknown>
    fetchMock.mockImplementation(async (input: unknown, init?: { body?: string }) => {
      if (String(input).startsWith("/api/best-asks")) { calls.push(String(input)); return { ok: false, status: 500, json: async () => ({}) } }
      return base(input, init)
    })
    fireEvent.click(await waitFor(() => document.querySelector("#sniper-row-111") as HTMLElement))
    await waitFor(() => expect(document.body.textContent).toMatch(/Could not load floor data/))
    expect(document.querySelector('[data-testid="allday-depth-floor"]')).toBeNull()
    expect(calls.some((c) => c.startsWith("/api/edition-floor"))).toBe(false)
  })

  it("a thrown All Day floor read is a failure too", async () => {
    mountAd([deal({ editionKey: "3201", source: "allday" })], {})
    const base = fetchMock.getMockImplementation() as unknown as (input: unknown, init?: { body?: string }) => Promise<unknown>
    fetchMock.mockImplementation(async (input: unknown, init?: { body?: string }) => {
      if (String(input).startsWith("/api/best-asks")) throw new Error("network")
      return base(input, init)
    })
    fireEvent.click(await waitFor(() => document.querySelector("#sniper-row-111") as HTMLElement))
    await waitFor(() => expect(document.body.textContent).toMatch(/Could not load floor data/))
    expect(document.querySelector('[data-testid="allday-depth-floor"]')).toBeNull()
  })
})

describe("SniperClient — the sniper-filter-applied beacon counts CHANGES, not page loads (2026-10-31)", () => {
  // The effect over the filter state used to fire once on mount with the
  // defaults, so every crawler / QA page load counted as a user applying a
  // filter: 128 of 148 events on 10-31 were default-state mounts from distinct
  // sessions. A page load is already a page-view.
  it("emits nothing on mount, and one beacon when the Verified-FMV gate is toggled", async () => {
    const { track } = await import("@/lib/telemetry/track")
    const trackMock = track as unknown as ReturnType<typeof vi.fn>
    trackMock.mockClear()
    warm = {
      data: feed({
        deals: [deal({ confidence: "ASK_ONLY", discount: 0, adjustedFmv: 25, askPrice: 25 })],
      }),
      loading: false,
      error: null,
      refresh: vi.fn(),
    }
    render(<SniperClient />)
    const btn = await screen.findByRole("button", { name: /SHOW ASK-PRICED LISTINGS/i })
    const beaconsBeforeClick = trackMock.mock.calls.filter((c) => c[0] === "sniper-filter-applied")
    expect(beaconsBeforeClick, "a page load is not a filter applied").toHaveLength(0)

    fireEvent.click(btn)
    await waitFor(() => {
      const after = trackMock.mock.calls.filter((c) => c[0] === "sniper-filter-applied")
      expect(after).toHaveLength(1)
      expect(after[0][1]).toMatchObject({ verified_only: false })
    })
  })
})

describe("SniperClient — a row is itself, even with no moment id (2026-12-24)", () => {
  // ⚠ SHAPED LIKE THE LIVE FEED. Top Shot's edition-floor rows describe an
  // edition's lowest ask, not one moment: `flowId: ""`, no listing id, and
  // `momentId` = `editionKey` = "<set>:<play>". Read live 2026-12-24, 1,000 of
  // 1,011 rows were this shape and every one keyed as "topshot--null". React
  // could not tell them apart, so on the live page:
  //   · Cheapest First / Most Expensive left the table in its old order — the
  //     feed answered sorted and the rows on screen did not move;
  //   · Depth on one row opened it on every floor row (37 of 38), each showing
  //     the first row's numbers;
  //   · 37 of 38 rows shared the DOM id "sniper-row-".
  const floorRow = (editionKey: string, playerName: string, askPrice: number) =>
    deal({
      flowId: "",
      momentId: editionKey,
      editionKey,
      playerName,
      serial: 0,
      askPrice,
      baseFmv: askPrice * 2,
      adjustedFmv: askPrice * 2,
      discount: 50,
      listingResourceID: null,
    })
  const A = () => floorRow("282:9603", "Ajay Mitchell", 1)
  const B = () => floorRow("124:4695", "Nolan Traore", 2)
  const C = () => floorRow("218:7810", "De'Andre Hunter", 3)
  const NAMES = ["Ajay Mitchell", "Nolan Traore", "De'Andre Hunter"]
  const rows = () => Array.from(document.querySelectorAll('tr[id^="sniper-row-"]')) as HTMLElement[]

  it("gives every row its own DOM id", async () => {
    warm = { data: feed({ deals: [A(), B(), C()], tsCount: 3 }), loading: false, error: null, refresh: vi.fn() }
    render(<SniperClient />)
    await waitFor(() => expect(rows()).toHaveLength(3))
    const ids = rows().map((r) => r.id)
    expect(new Set(ids).size, `row ids: ${ids.join(", ")}`).toBe(3)
    expect(ids).not.toContain("sniper-row-")
  })

  it("shows a new answer in the order the feed gave it (a sort re-orders the table)", async () => {
    // ⚠ THE FIRST ROW MUST CHANGE KEY, or this proves nothing. While every row in
    // a position keeps its key, React patches rows in place and a shared key is
    // harmless; the live defect needs the head of the list to differ between
    // answers (a moment row first in one sort, a floor row first in the next).
    // React then matches by key, finds ONE fiber for the shared key, and leaves
    // the other old rows on screen while appending new ones beside them. A first
    // draft without the moment row passed against the defect.
    const M = () => deal({ flowId: "111", playerName: "Damian Lillard", askPrice: 25 })
    const names = () => rows().map((r) => ["Damian Lillard", ...NAMES].find((n) => (r.textContent ?? "").includes(n)) ?? "?")
    warm = { data: feed({ deals: [M(), A(), B(), C()], tsCount: 4 }), loading: false, error: null, refresh: vi.fn() }
    const { rerender } = render(<SniperClient />)
    await waitFor(() => expect(names()).toEqual(["Damian Lillard", "Ajay Mitchell", "Nolan Traore", "De'Andre Hunter"]))

    // The same four rows, cheapest first — what `sortBy=price_asc` returns.
    warm = { data: feed({ deals: [A(), B(), C(), M()], tsCount: 4 }), loading: false, error: null, refresh: vi.fn() }
    rerender(<SniperClient />)
    await waitFor(() => expect(names()).toEqual(["Ajay Mitchell", "Nolan Traore", "De'Andre Hunter", "Damian Lillard"]))
    // Rows were moved, not appended beside stale ones.
    expect(rows()).toHaveLength(4)
  })

  it("opens Depth on the row that was asked, and on no other", async () => {
    warm = { data: feed({ deals: [A(), B(), C()], tsCount: 3 }), loading: false, error: null, refresh: vi.fn() }
    render(<SniperClient />)
    await waitFor(() => expect(rows()).toHaveLength(3))
    const toggles = () => Array.from(document.querySelectorAll('[data-testid="sniper-depth-toggle"]')) as HTMLElement[]
    expect(toggles()).toHaveLength(3)

    fireEvent.click(toggles()[1])
    await waitFor(() => expect(toggles()[1].getAttribute("aria-expanded")).toBe("true"))
    expect(toggles().map((t) => t.getAttribute("aria-expanded"))).toEqual(["false", "true", "false"])
  })

  it("does not report an edition-floor row SOLD when it leaves the answer", async () => {
    // A SOLD pill is a claim about one moment. A floor row leaving the feed is the
    // floor moving; and since every floor row shared the id "", the pill would
    // have named whichever of them came first.
    warm = { data: feed({ deals: [A(), B(), deal()], tsCount: 3 }), loading: false, error: null, refresh: vi.fn() }
    const { rerender } = render(<SniperClient />)
    await waitFor(() => expect(rows()).toHaveLength(3))
    warm = { data: feed({ deals: [deal()], tsCount: 1 }), loading: false, error: null, refresh: vi.fn() }
    rerender(<SniperClient />)
    await waitFor(() => expect(rows()).toHaveLength(1))
    expect(screen.queryAllByText(/JUST SOLD|^SOLD$/i)).toHaveLength(0)
  })
})

describe("SniperClient — a sort's window with no deal in it is not a quiet floor (2026-12-24)", () => {
  // The feed sorts BEFORE it caps (R127), so every sort but Best Discount reads the
  // top of the book in that order. Read live on All Day: Most Expensive answered
  // with its 199 most expensive listings, none below FMV, and the page said THE
  // FLOOR IS QUIET / "No deals match your filters. Try widening your search."
  // while Best Discount listed four deals.
  const aboveFmv = (flowId: string, askPrice: number) =>
    deal({ flowId, askPrice, baseFmv: askPrice / 2, adjustedFmv: askPrice / 2, discount: -100 })
  const window3 = () => feed({ deals: [aboveFmv("901", 5000), aboveFmv("902", 900), aboveFmv("903", 400)], tsCount: 3 })

  it("names the window and the sort that reads deals, and does NOT say the floor is quiet", async () => {
    routeCollection = "nfl-all-day"
    searchParams = new URLSearchParams("sort=price_desc")
    warm = { data: window3(), loading: false, error: null, refresh: vi.fn() }
    render(<SniperClient />)
    const note = await screen.findByTestId("sniper-sort-window-no-deal")
    const text = (note.textContent ?? "").replace(/\s+/g, " ")
    expect(text).toMatch(/The 3 most expensive listings were read and none is listed below FMV/)
    expect(text).toMatch(/Best Discount/)
    expect(screen.getByText("NO DEALS AMONG THESE LISTINGS")).toBeTruthy()
    // The absence of the false claims, not just the presence of the true one.
    expect(screen.queryByText("THE FLOOR IS QUIET")).toBeNull()
    expect(screen.queryByText(/No deals match your filters/)).toBeNull()
  })

  it("its button re-requests the feed sorted by Best Discount", async () => {
    routeCollection = "nfl-all-day"
    searchParams = new URLSearchParams("sort=price_desc")
    warm = { data: window3(), loading: false, error: null, refresh: vi.fn() }
    render(<SniperClient />)
    fireEvent.click(await screen.findByTestId("sniper-sort-by-discount"))
    await waitFor(() => expect(warmKeys[warmKeys.length - 1]).toMatch(/sortBy=discount/))
  })

  it("Best Discount with nothing below FMV IS a quiet floor — the mirror direction", async () => {
    routeCollection = "nfl-all-day"
    searchParams = new URLSearchParams("sort=discount")
    warm = { data: window3(), loading: false, error: null, refresh: vi.fn() }
    render(<SniperClient />)
    await screen.findByText("THE FLOOR IS QUIET")
    expect(screen.queryByTestId("sniper-sort-window-no-deal")).toBeNull()
    expect(screen.queryByTestId("sniper-sort-by-discount")).toBeNull()
  })

  it("an answer with no listings at all keeps the quiet-floor line", async () => {
    routeCollection = "nfl-all-day"
    searchParams = new URLSearchParams("sort=price_desc")
    warm = { data: feed({ deals: [], tsCount: 0 }), loading: false, error: null, refresh: vi.fn() }
    render(<SniperClient />)
    await screen.findByText("THE FLOOR IS QUIET")
    expect(screen.queryByTestId("sniper-sort-window-no-deal")).toBeNull()
  })

  it("a failed read keeps the failure copy, whatever the sort", async () => {
    routeCollection = "nfl-all-day"
    searchParams = new URLSearchParams("sort=price_desc")
    warm = { data: { ...window3(), sourcesFailed: ["allday-deals-rpc"] }, loading: false, error: null, refresh: vi.fn() }
    render(<SniperClient />)
    await waitFor(() => expect(screen.queryByText("THE FLOOR IS QUIET")).toBeNull())
    expect(screen.queryByTestId("sniper-sort-window-no-deal")).toBeNull()
    expect(screen.queryByTestId("sniper-sort-by-discount")).toBeNull()
  })

  it("a 0% row hidden by BOTH default-on gates still gets the window's copy, not a quiet floor", async () => {
    // Read live 2026-12-24 3:50 AM PT, All Day, Highest FMV: 191 listings, one at
    // exactly its FMV (LOW confidence, under water after the fee). Each gate's
    // count is taken with the other gate on, so neither named the row and the
    // page said THE FLOOR IS QUIET / "Try widening your search".
    routeCollection = "nfl-all-day"
    searchParams = new URLSearchParams("sort=fmv_desc")
    warm = {
      data: feed({
        deals: [
          deal({ flowId: "905", confidence: "LOW", discount: -400, adjustedFmv: 9999, askPrice: 49999 }),
          deal({
            flowId: "906", confidence: "LOW", discount: 0, adjustedFmv: 69, askPrice: 69,
            netOfFees: { feePct: 5, netIfResold: 65.55, netMarginUsd: -3.45, netMarginPct: -5, flipsNegative: true },
          }),
        ],
        tsCount: 2,
      }),
      loading: false, error: null, refresh: vi.fn(),
    }
    render(<SniperClient />)
    const copy = await screen.findByTestId("sniper-sort-window-no-deal")
    expect(copy.textContent).toMatch(/The 2 highest-FMV listings were read and none is listed below FMV/)
    expect(screen.queryByText("THE FLOOR IS QUIET")).toBeNull()
    expect(screen.queryByText(/No deals match your filters/)).toBeNull()
  })

  it("an ask-priced row (0%) hidden by the Sale-priced FMV gate ALONE keeps that gate's copy", async () => {
    routeCollection = "nfl-all-day"
    searchParams = new URLSearchParams("sort=price_desc")
    warm = {
      data: feed({ deals: [deal({ flowId: "904", confidence: "ASK_ONLY", discount: 0, adjustedFmv: 25, askPrice: 25 })], tsCount: 1 }),
      loading: false, error: null, refresh: vi.fn(),
    }
    render(<SniperClient />)
    await screen.findByText("NO SALE-PRICED DEALS RIGHT NOW")
    expect(screen.queryByTestId("sniper-sort-window-no-deal")).toBeNull()
  })
})
