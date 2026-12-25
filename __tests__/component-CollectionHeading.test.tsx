// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { render, cleanup } from "@testing-library/react"

// CollectionHeading decides whether the collection banner's title is a real <h1> or a
// plain styled <div>. That decision is load-bearing SEO/a11y and is invisible on screen —
// the two branches render identical pixels — so nothing but a test can catch a regression.
//
// Measured 2026-07-28 against server-rendered HTML: /{collection}/{overview,collection,
// market,sets} shipped 0 h1 AND 0 h2 across ~5 collections x 6 tabs, the site's
// highest-traffic surface. The naive fix (hardcode <h1> in the banner) REGRESSES the
// pages that are already right: the same banner is mounted by [collection]/layout.tsx
// over every entity route, and those already render their own specific h1.

const state = vi.hoisted(() => ({ pathname: "/nba-top-shot/overview" }))

vi.mock("next/navigation", () => ({
  usePathname: () => state.pathname,
}))

import CollectionHeading from "@/components/CollectionHeading"
import { getCollection } from "@/lib/collections"

// Real registry entries (pure) rather than hand-rolled fixtures, so a registry shape
// change surfaces here instead of being papered over by a stub.
const COLLECTION = getCollection("nba-top-shot")!
const PINNACLE = getCollection("disney-pinnacle")!

// Queries are scoped to each render's OWN container, and every render is torn down after
// the case. This harness does not auto-cleanup, so a document-wide `querySelector("h1")`
// would keep finding the FIRST h1 any earlier case left mounted — every negative
// assertion here would then pass or fail for the wrong reason.
const headingIn = (container: HTMLElement) => container.querySelector("h1")

beforeEach(() => {
  state.pathname = "/nba-top-shot/overview"
})
afterEach(() => cleanup())

describe("CollectionHeading — tab routes get the <h1> they were missing", () => {
  it.each([
    ["/nba-top-shot/overview", "Overview"],
    ["/nba-top-shot/collection", "Binder"],
    ["/nba-top-shot/market", "Market"],
    ["/nba-top-shot/analytics", "Analytics"],
  ])("renders an h1 on %s", (path, tabLabel) => {
    state.pathname = path
    const { container } = render(<CollectionHeading collection={COLLECTION} />)
    const h1 = headingIn(container)
    expect(h1).not.toBeNull()
    // The collection label stays the VISIBLE text — this is a semantics fix, not a
    // redesign — with the tab carried in an sr-only span so the h1 still matches that
    // tab's own distinct <title> instead of repeating across all six tabs.
    expect(h1!.textContent).toContain(COLLECTION.label)
    expect(h1!.textContent).toContain(tabLabel)
    expect(h1!.querySelector(".sr-only")?.textContent).toContain(tabLabel)
  })

  it("renders an h1 with no tab suffix on the bare collection root", () => {
    state.pathname = "/nba-top-shot"
    const { container } = render(<CollectionHeading collection={COLLECTION} />)
    expect(headingIn(container)).not.toBeNull()
    expect(headingIn(container)!.querySelector(".sr-only")).toBeNull()
  })
})

describe("CollectionHeading — never competes with a page that owns its h1", () => {
  // 3+ segments. These pages render their own specific h1 ("LeBron James", the edition
  // name, …); a generic collection-label h1 here would sit AHEAD of it in the DOM and
  // dilute the strongest title signal on the pages that currently get it right.
  it.each([
    "/nba-top-shot/edition/some-edition-slug",
    "/nba-top-shot/moment/12345",
    "/nba-top-shot/player/lebron-james",
    "/nba-top-shot/team/portland-trail-blazers",
    "/nba-top-shot/set/base-set",
    "/nba-top-shot/series/series-4",
    "/nba-top-shot/pack/dist/8537",
    "/nba-top-shot/profile/jamesdillonbond",
  ])("renders a div, not an h1, on the entity route %s", (path) => {
    state.pathname = path
    const { container } = render(<CollectionHeading collection={COLLECTION} />)
    expect(headingIn(container)).toBeNull()
    expect(container.firstElementChild!.tagName).toBe("DIV")
    expect(container.textContent).toContain(COLLECTION.label)
  })

  // 2 segments, but these tabs already put an h1 on the page. `sniper` also covers the
  // bespoke Disney Pinnacle sniper page, which is why the rule keys on the tab SEGMENT
  // rather than the full path.
  //
  // ⚠ packs / play / pack-sniper are here because their heading comes from a CHILD
  // component: `grep -c '<h1' <tab>/page.tsx` reports 0 for all three, so a grep-derived
  // list omitted them and shipped TWO h1s on those routes (caught by measuring the served
  // HTML). These three cases are the regression pin for that mistake.
  it.each([
    "sniper",
    "sets",
    "challenges",
    "hot-floors",
    "fast-break",
    "road-to-the-ring",
    "packs",
    "play",
    "pack-sniper",
  ])(
    "renders a div, not an h1, on the self-headed tab /%s",
    (tab) => {
      state.pathname = `/nba-top-shot/${tab}`
      const { container } = render(<CollectionHeading collection={COLLECTION} />)
      expect(headingIn(container)).toBeNull()
    },
  )

  it("applies the exclusion to every collection, incl. the bespoke Pinnacle sniper page", () => {
    state.pathname = "/disney-pinnacle/sniper"
    const { container } = render(<CollectionHeading collection={PINNACLE} />)
    expect(headingIn(container)).toBeNull()
  })
})

// 2026-11-09: the tab segment alone was not enough. Served HTML showed two h1s on Panini's
// Collection / Analytics / Product index (their own components carry one) and none on the
// Packs tab of Panini and Candy (their bespoke packs views carry none, unlike the shared
// Top Shot packs page).
describe("CollectionHeading — per-collection departures from the tab rule", () => {
  const PANINI = getCollection("panini-blockchain")!
  const CANDY = getCollection("candy-mlb")!

  it.each(["collection", "analytics", "product"])("leaves Panini /%s to the page's own h1", (tab) => {
    state.pathname = `/panini-blockchain/${tab}`
    const { container } = render(<CollectionHeading collection={PANINI} />)
    expect(headingIn(container)).toBeNull()
  })

  // 2026-12-25: the Browse page (12-24) titles itself "Every Candy collection" in an <h1>.
  it("leaves Candy /browse to the page's own h1, and no other Candy tab", () => {
    state.pathname = "/candy-mlb/browse"
    expect(headingIn(render(<CollectionHeading collection={CANDY} />).container)).toBeNull()
    cleanup()
    for (const tab of ["overview", "market", "collection"]) {
      state.pathname = `/candy-mlb/${tab}`
      expect(headingIn(render(<CollectionHeading collection={CANDY} />).container)).not.toBeNull()
      cleanup()
    }
  })

  it("gives the Packs tab of Panini and Candy the h1 their views lack", () => {
    for (const c of [PANINI, CANDY]) {
      state.pathname = `/${c.id}/packs`
      const { container } = render(<CollectionHeading collection={c} />)
      expect(headingIn(container)).not.toBeNull()
      cleanup()
    }
  })

  it("does not leak either departure onto another collection", () => {
    state.pathname = "/nba-top-shot/packs"
    expect(headingIn(render(<CollectionHeading collection={COLLECTION} />).container)).toBeNull()
    cleanup()
    state.pathname = "/nba-top-shot/collection"
    expect(headingIn(render(<CollectionHeading collection={COLLECTION} />).container)).not.toBeNull()
  })
})

describe("CollectionHeading — visual parity between the two branches", () => {
  // The whole premise is that promoting the tag changes nothing on screen. An <h1>
  // carries a UA margin the <div> did not, so margin:0 must be pinned explicitly.
  it("renders both branches with identical inline styles and no UA margin", () => {
    state.pathname = "/nba-top-shot/overview"
    const { container: withH1 } = render(<CollectionHeading collection={COLLECTION} />)
    const h1 = withH1.querySelector("h1")!
    const h1Style = h1.getAttribute("style")
    const h1Margin = h1.style.margin
    cleanup()

    state.pathname = "/nba-top-shot/edition/x"
    const { container: withDiv } = render(<CollectionHeading collection={COLLECTION} />)
    const div = withDiv.querySelector("div")!

    expect(h1Style).toBe(div.getAttribute("style"))
    expect(h1Margin).toBe("0px")
  })
})
