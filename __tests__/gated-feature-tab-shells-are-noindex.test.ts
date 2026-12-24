import { describe, it, expect } from "vitest"
import { gatedTabRobots, pageMetadata, PUBLIC_TAB_PAGES, FOLDED_TAB_PARENT } from "@/lib/seo"
import { publishedCollections, collectionHasPage, type CollectionPage } from "@/lib/collections"

// ─────────────────────────────────────────────────────────────────────────────
// A tab URL for a collection that does not ship that tab renders a 200 "isn't
// available" shell (components/collection/FeatureTabGate.tsx, packs/layout.tsx)
// — a soft-404. The edge 307s only RETIRED_COLLECTION_TABS; the other ~19 shells
// were self-canonical + `index, follow` (review §3 E7). This pins: gated case →
// `robots: {index:false, follow:true}`; shipped case → NO robots override (the
// sitemap'd tabs must stay indexable); unknown collection → untouched (that is
// unknownCollectionMetadata's job). Derived over the registry × the tab set, so
// a new collection or tab is covered without editing this file.
// ─────────────────────────────────────────────────────────────────────────────

const TABS = [...PUBLIC_TAB_PAGES, ...Object.keys(FOLDED_TAB_PARENT)].filter((t) => t !== "overview")
const cases = publishedCollections().flatMap((c) => TABS.map((tab) => [c.id, tab] as const))

describe("gatedTabRobots — derived over every published collection × every tab", () => {
  it("the population has BOTH gated and shipped cells (not vacuous)", () => {
    const gated = cases.filter(([id, tab]) => !collectionHasPage(id, tab as CollectionPage))
    const shipped = cases.filter(([id, tab]) => collectionHasPage(id, tab as CollectionPage))
    expect(gated.length).toBeGreaterThan(5)
    expect(shipped.length).toBeGreaterThan(5)
    // Two shells the review named by URL.
    expect(collectionHasPage("ufc", "market")).toBe(false)
    // disney-pinnacle shipped hot-floors 2026-10-26; laliga-golazos still lacks it.
    expect(collectionHasPage("laliga-golazos", "hot-floors")).toBe(false)
  })

  it.each(cases)("%s/%s", (id, tab) => {
    const robots = gatedTabRobots(tab, id)
    if (collectionHasPage(id, tab as CollectionPage)) {
      expect(robots, `${id}/${tab} ships — it must stay indexable`).toEqual({})
    } else {
      expect(robots).toEqual({ robots: { index: false, follow: true } })
    }
  })

  it("an unknown collection is left to unknownCollectionMetadata (returns {})", () => {
    expect(gatedTabRobots("market", "totally-bogus-slug")).toEqual({})
  })
})

describe("the metadata the layouts actually export carries it", () => {
  it("pageMetadata: /ufc/market is noindex,follow and keeps its canonical; /nba-top-shot/market is not touched", () => {
    const gated = pageMetadata("market", "UFC Strike", "ufc")
    expect(gated.robots).toEqual({ index: false, follow: true })
    expect(gated.alternates?.canonical).toBe("https://www.rippackscity.com/ufc/market")
    const live = pageMetadata("market", "NBA Top Shot", "nba-top-shot")
    expect(live.robots).toBeUndefined()
  })

  // 2026-12-24: the shell's metadata says what the shell says. /ufc/packs was
  // titled "Pack Drop Tools — UFC Strike Pack Analysis & EV Calculator" over a page
  // that says there are no pack tools; a shared link previewed with that title.
  it("a gated tab is titled as unavailable in the title, the description and both social cards", () => {
    const m = pageMetadata("packs", "UFC Strike", "ufc")
    expect(m.title).toBe("Packs isn't available for UFC Strike")
    expect(String(m.description)).toContain("doesn't expose the Packs tab")
    expect(String(m.openGraph?.title)).toBe("Packs isn't available for UFC Strike | Rip Packs City")
    expect(String(m.openGraph?.description)).toBe(String(m.description))
    expect(String((m.twitter as { title?: string }).title)).toBe("Packs isn't available for UFC Strike")
    expect(JSON.stringify(m)).not.toMatch(/EV Calculator|Pack Drop Tools|Pack Analysis/)
    // canonical and robots are unchanged by the title
    expect(m.alternates?.canonical).toBe("https://www.rippackscity.com/ufc/packs")
    expect(m.robots).toEqual({ index: false, follow: true })
  })

  it.each(cases)("%s/%s: unavailable in the title exactly when the collection lacks the tab", (id, tab) => {
    const label = publishedCollections().find((c) => c.id === id)!.label
    const m = pageMetadata(tab, label, id)
    if (Object.keys(m).length === 0) return // a tab with no PAGE_META has no metadata of this kind
    const gated = !collectionHasPage(id, tab as CollectionPage)
    expect(/isn't available for/.test(String(m.title)), `${id}/${tab}`).toBe(gated)
    expect(/doesn't expose the/.test(String(m.description)), `${id}/${tab}`).toBe(gated)
  })

  it("CONTROL: an unknown collection keeps the tab's template (unknownCollectionMetadata owns it)", () => {
    const m = pageMetadata("packs", "Flow", "totally-bogus-slug")
    expect(String(m.title)).not.toMatch(/isn't available/)
  })

  it("pageMetadata still returns {} for a page with no PAGE_META (control)", () => {
    expect(pageMetadata("not-a-page", "X", "ufc")).toEqual({})
  })

  it.each(["hot-floors", "challenges", "pack-sniper"])("folded layout %s: noindex only where the collection lacks the tab", async (tab) => {
    const mod = await import(`@/app/(collections)/[collection]/${tab}/layout`)
    const meta = async (collection: string) => mod.generateMetadata({ params: Promise.resolve({ collection }) })
    // UFC ships none of the folded tabs; Top Shot ships all three.
    const ufc = await meta("ufc")
    expect(ufc.robots).toEqual({ index: false, follow: true })
    expect(ufc.alternates?.canonical).toMatch(/^https:\/\/www\.rippackscity\.com\/ufc\//)
    const ts = await meta("nba-top-shot")
    expect(ts.robots).toBeUndefined()
  })

  it.each(["market", "sets"])("[collection]/%s/layout.tsx: noindex exactly where the registry says the tab is absent", async (tab) => {
    const mod = await import(`@/app/(collections)/[collection]/${tab}/layout`)
    let gatedSeen = 0
    for (const c of publishedCollections()) {
      const m = await mod.generateMetadata({ params: Promise.resolve({ collection: c.id }) })
      if (collectionHasPage(c.id, tab as CollectionPage)) expect(m.robots, `${c.id}/${tab} ships`).toBeUndefined()
      else {
        gatedSeen++
        expect(m.robots, `${c.id}/${tab} is a gate shell`).toEqual({ index: false, follow: true })
      }
    }
    // `market` has a gated cell today (UFC); `sets` has none — every published
    // collection ships it — so only the shipped arm is exercised there. Said
    // explicitly so a future reader does not mistake this for coverage of both.
    if (tab === "market") expect(gatedSeen).toBeGreaterThan(0)
  })
})
