// @vitest-environment jsdom
import { describe, it, expect, afterEach, vi } from "vitest"
import { render, cleanup, within } from "@testing-library/react"

// collection-chrome.tsx renders the shared collection header chrome (ticker +
// breadcrumb/header/tabs banner) mounted by BOTH the generic [collection]/layout
// and the bespoke Pinnacle layout. The visible output is otherwise pure
// presentation, but it carries three real branches that only a test can pin:
//   1. CollectionTicker's items fall back to a generic line for an unknown
//      collection id (never empty, and never Top Shot's items — 2026-10-10),
//      and every item is DOUBLED so the marquee loops seamlessly.
//   2. CollectionBanner's release-stage badge styles ALPHA red but every other
//      badge in the collection accent — and renders nothing when badge is unset.
//   3. CollectionBanner maps collection.chain through chainLabel, falling back to
//      the raw chain string for an unmapped value.
//
// The banner composes three client children (CollectionSwitcher, CollectionTabBar,
// CollectionHeading) that each call usePathname / the supabase
// browser client on mount. We stub them to inert markers so these tests exercise
// the banner's OWN logic in isolation rather than the children's data seams.

vi.mock("@/components/CollectionSwitcher", () => ({
  default: () => <div data-testid="switcher" />,
}))
vi.mock("@/components/collection-tab-bar", () => ({
  CollectionTabBar: () => <div data-testid="tab-bar" />,
}))
vi.mock("@/components/CollectionHeading", () => ({
  default: ({ collection }: { collection: { label: string } }) => (
    <div data-testid="heading">{collection.label}</div>
  ),
}))

// A closed market, on demand. CLOSED_MARKETS is empty today (UFC reopened on Aptos, 11-26), and
// the ticker now renders ONLY for a closed market, so its one surviving branch needs one.
const market = vi.hoisted(() => ({ closedSlug: null as string | null }))
vi.mock("@/lib/market-closed", async (orig) => {
  const actual = await orig<typeof import("@/lib/market-closed")>()
  return {
    ...actual,
    closedMarket: (slug: string | null | undefined) =>
      slug && slug === market.closedSlug ? { closedOn: "2026-05-13", venue: "UFC Strike" } : actual.closedMarket(slug),
  }
})

import { CollectionTicker, CollectionBanner } from "@/components/collection-chrome"
import { getCollection, type Collection } from "@/lib/collections"

const TOPSHOT = getCollection("nba-top-shot")!
const UFC = getCollection("ufc")! // carries a BETA badge in the registry
const PANINI = getCollection("panini-blockchain")! // chain: "panini"

afterEach(() => {
  cleanup()
  market.closedSlug = null
})

// ⚠ INVERTED 2026-12-25 (Trevor: "Do it all", on "keep it on desktop or drop it everywhere").
// These three pinned the feature-blurb marquee: a collection's own five lines, doubled; Golazos's
// own copy; a generic line for an unmapped collection. The bar is gone for every trading
// collection, at every width, and the per-collection lists were deleted with it.
describe("CollectionTicker — a trading collection has no ticker", () => {
  it("renders nothing for a trading collection, mapped or not", () => {
    const golazos = getCollection("laliga-golazos")!
    const unknown = { ...TOPSHOT, id: "totally-unmapped-collection", label: "Mystery" } as Collection
    for (const c of [TOPSHOT, golazos, PANINI, unknown]) {
      const { container } = render(<CollectionTicker collection={c} />)
      expect(container.innerHTML, c.id).toBe("")
      cleanup()
    }
  })

  it("the feature-blurb lists are gone from the source, not just unrendered", async () => {
    const { readFileSync } = await import("node:fs")
    const src = readFileSync("components/collection-chrome.tsx", "utf8")
    expect(src).not.toContain("TICKER_ITEMS")
    expect(src).not.toMatch(/COLLECTION ANALYZER|PACK EV CALCULATOR|COLLECTOR INTELLIGENCE/)
    // No "LIVE" pill either: a closed market's label is the only one left to draw.
    expect(src).not.toMatch(/>\s*LIVE\s*</)
  })

  it("a closed market keeps its bar: the fact, doubled for a seamless loop, and no feature blurb", () => {
    market.closedSlug = "ufc"
    const { container } = render(<CollectionTicker collection={UFC} />)
    const bar = container.querySelector(".rpc-coll-ticker")!
    expect(bar.getAttribute("data-ticker-status")).toBe("notice")
    expect(container.textContent).toContain("CLOSED")
    expect(container.textContent).toContain("UFC STRIKE MARKET CLOSED 13 MAY 2026")
    const spans = container.querySelectorAll("span")
    expect(spans.length).toBe(8) // four closed-market lines, doubled
    expect(Array.from(spans).filter((x) => x.getAttribute("aria-hidden") === "true").length).toBe(4)
    expect(container.textContent).not.toMatch(/\bLIVE\b/)
  })
})

describe("CollectionBanner — badge branch", () => {
  it("renders no release-stage badge when the collection has none", () => {
    const { container } = render(<CollectionBanner collection={TOPSHOT} />)
    expect(container.textContent).not.toContain("BETA")
    expect(container.textContent).not.toContain("ALPHA")
  })

  it("renders a BETA badge styled in the collection accent (not red)", () => {
    const { container } = render(<CollectionBanner collection={UFC} />)
    const badge = within(container as HTMLElement).getByText("BETA")
    // Non-ALPHA badges use the collection accent, never the red brand token.
    // (jsdom serializes the hex accent to rgba(), so we key on the ALPHA-only
    // var(--rpc-red) token being ABSENT rather than matching the raw accent hex.)
    expect(badge.getAttribute("style")).not.toContain("var(--rpc-red)")
  })

  it("styles an ALPHA badge with the red brand token", () => {
    const alpha = { ...TOPSHOT, badge: "ALPHA" } as Collection
    const { container } = render(<CollectionBanner collection={alpha} />)
    const badge = within(container as HTMLElement).getByText("ALPHA")
    expect(badge.getAttribute("style")).toContain("var(--rpc-red)")
  })
})

describe("CollectionBanner — chain label mapping", () => {
  it("maps a known chain to its display label", () => {
    const { container } = render(<CollectionBanner collection={TOPSHOT} />)
    expect(container.textContent).toContain("Flow") // chain "flow" → "Flow"
  })

  // 2026-09-06: the pill reads the REAL network (`dbChain`) when the registry
  // names one, and only falls back to the roadmap tag. "candy" once rendered
  // "Root Network" — a chain the registry itself records as dead.
  it("renders the real network from dbChain when the registry names one — Candy is Solana, not Root Network", () => {
    const candy = { ...TOPSHOT, id: "candy-mlb", chain: "candy", dbChain: "solana" } as any as Collection
    const { container: c2 } = render(<CollectionBanner collection={candy} />)
    expect(c2.textContent).toContain("Solana")
    expect(c2.textContent).not.toContain("Root Network")
  })

  // RE-PINNED 2026-09-20 (premise change, not an inversion — the pill is fine).
  // This row used to assert Panini renders "Ethereum", pinning `dbChain` beating
  // the roadmap tag. That premise died when the registry's Panini entry dropped
  // to `dbChain: null`: #64 made the WC Prizm plane the collection, and RPC holds
  // zero rows from the Ethereum bridge the old value named. The dbChain-wins
  // property is NOT orphaned — Candy exercises it in the row above, with a live
  // disagreement between its tag ("candy") and its chain ("solana"). Panini now
  // exercises the OTHER arm, and it is the arm that must stay honest: a
  // collection whose chain identity is unestablished falls back to the roadmap
  // tag and must never name a network we cannot back.
  it("Panini falls back to the roadmap tag — it must not claim a network RPC holds no rows from", () => {
    const { container } = render(<CollectionBanner collection={PANINI} />)
    expect(PANINI.dbChain ?? null).toBeNull()
    expect(container.textContent).toContain("Panini Chain")
    expect(container.textContent).not.toContain("Ethereum")
  })

  it("falls back to the roadmap tag, then the raw string, when no dbChain is set", () => {
    const weird = { ...TOPSHOT, chain: "moonbeam" as any, dbChain: null } as Collection
    const { container } = render(<CollectionBanner collection={weird} />)
    // chainLabel has no "moonbeam" key → renders the raw value verbatim.
    expect(container.textContent).toContain("moonbeam")
  })
})

describe("CollectionBanner — composition", () => {
  it("mounts the breadcrumb, heading, switcher and tab bar — and NO second sign-in (the header owns it since 2026-11-06)", () => {
    const { container, getByTestId } = render(<CollectionBanner collection={TOPSHOT} />)
    // Breadcrumb: the RPC home link + the collection label.
    expect(container.querySelector('a[href="/"]')?.textContent).toBe("RPC")
    expect(getByTestId("heading").textContent).toBe(TOPSHOT.label)
    expect(getByTestId("switcher")).toBeTruthy()
    expect(getByTestId("tab-bar")).toBeTruthy()
    expect(Array.from(container.querySelectorAll("a")).some((a) => a.getAttribute("href")?.startsWith("/login"))).toBe(false)
  })
})
