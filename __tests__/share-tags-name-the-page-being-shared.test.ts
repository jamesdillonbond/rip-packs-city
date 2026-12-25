// A pasted link should show the page that was pasted.
//
// 2026-12-10, measured live with a link-preview fetcher on 258 pages:
//   - the folded tabs (/<collection>/pack-sniper, /challenges, /hot-floors)
//     inherited the collection layout's share block: the card read
//     "<Collection> Analytics" and `og:url` named the collection root, which is
//     auth-gated and redirects. Facebook and LinkedIn follow `og:url`, so a
//     shared Pack Sniper link showed and opened the Overview.
//   - the public Trade Block pages (browse, a listing, Compare) set a title and
//     description but no share block, so they showed the HOMEPAGE's.
//
// Pins the share tags, and the two things that must NOT move: the folded tabs'
// canonical (search consolidation, 08-21) and the gate/closed-market fallbacks.

import { describe, it, expect } from "vitest"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import {
  FOLDED_TAB_PARENT,
  foldedTabCanonical,
  foldedTabShareMetadata,
  pageShareMetadata,
  collectionLayoutMetadata,
  isStandaloneFoldedTab,
} from "@/lib/seo"
import { COLLECTIONS, PAGE_LABELS, collectionHasPage, type CollectionPage } from "@/lib/collections"
import { closedMarket } from "@/lib/market-closed"

const BASE = "https://www.rippackscity.com"
type Og = { title?: string; description?: string; url?: string; siteName?: string; images?: { url: string }[] }
type Tw = { card?: string; site?: string; title?: string; description?: string; images?: unknown[] }

const FOLDED = Object.keys(FOLDED_TAB_PARENT)
const published = COLLECTIONS.filter((c) => c.published)
const shipped: Array<[string, string]> = published.flatMap((c) =>
  FOLDED.filter((p) => collectionHasPage(c.id, p as CollectionPage) && !closedMarket(c.id)).map((p) => [c.id, p] as [string, string]),
)
const notShipped: Array<[string, string]> = published.flatMap((c) =>
  FOLDED.filter((p) => !collectionHasPage(c.id, p as CollectionPage)).map((p) => [c.id, p] as [string, string]),
)

describe("folded tabs: the share card names the tab and points at it", () => {
  it("is exercised: some collection ships each folded tab, and some collection lacks one", () => {
    expect(shipped.length).toBeGreaterThanOrEqual(FOLDED.length)
    for (const p of FOLDED) expect(shipped.some(([, q]) => q === p), p).toBe(true)
    expect(notShipped.length).toBeGreaterThan(0)
  })

  it.each(shipped)("%s/%s — og:url is the tab's own URL, title and description name the tab", (id, page) => {
    const m = foldedTabShareMetadata(page, id)
    const og = m.openGraph as Og
    const tw = m.twitter as Tw
    expect(og.url).toBe(`${BASE}/${id}/${page}`)
    expect(og.title).toContain(PAGE_LABELS[page as CollectionPage])
    expect(og.title).toMatch(/\| Rip Packs City$/)
    expect(og.title!.match(/Rip Packs City/g)!.length).toBe(1)
    expect(og.siteName).toBe("Rip Packs City")
    expect(og.images?.[0]?.url).toBe(`${BASE}/api/og/collection?id=${id}`)
    expect(og.description!.length).toBeGreaterThan(40)
    expect(tw.card).toBe("summary_large_image")
    expect(tw.site).toBe("@RipPacksCity")
    expect(tw.title).toBe(og.title)
    expect(tw.description).toBe(og.description)
    // It no longer says what the layout says, and no longer points at the gated root.
    const layout = collectionLayoutMetadata(id).openGraph as Og
    expect(og.title).not.toBe(layout.title)
    expect(og.url).not.toBe(layout.url)
  })

  // 2026-12-25 re-pin: a tab the collection ships WITHOUT its parent is a page of its own
  // (isStandaloneFoldedTab) and is pinned in the next case. Every other shipped tab is still folded.
  const folded = shipped.filter(([id, page]) => !isStandaloneFoldedTab(page, id))
  const standalone = shipped.filter(([id, page]) => isStandaloneFoldedTab(page, id))

  it("the fold is still exercised, on more tabs than stand alone", () => {
    expect(folded.length).toBeGreaterThan(standalone.length)
    expect(folded.some(([, p]) => p === "challenges"), "some collection still folds challenges").toBe(true)
  })

  it.each(folded)("%s/%s — no-change control: the canonical still names the parent tab", (id, page) => {
    const parent = FOLDED_TAB_PARENT[page]
    const expected = collectionHasPage(id, parent as CollectionPage) ? parent : "overview"
    expect(foldedTabCanonical(page, id)).toBe(`${BASE}/${id}/${expected}`)
    // the share URL and the canonical are different tags with different jobs
    expect((foldedTabShareMetadata(page, id).openGraph as Og).url).not.toBe(foldedTabCanonical(page, id))
  })

  it.each(standalone)("%s/%s — a page of its own: canonical and share URL are both the tab's own URL", (id, page) => {
    expect(foldedTabCanonical(page, id)).toBe(`${BASE}/${id}/${page}`)
    expect((foldedTabShareMetadata(page, id).openGraph as Og).url).toBe(`${BASE}/${id}/${page}`)
  })

  it.each(notShipped)("%s/%s — a tab the collection does not ship gets NO share block (the gate shell is not the feature)", (id, page) => {
    expect(foldedTabShareMetadata(page, id)).toEqual({})
  })

  it("a page that is not a folded tab, or an unknown collection, gets nothing", () => {
    expect(foldedTabShareMetadata("market", "nba-top-shot")).toEqual({})
    expect(foldedTabShareMetadata("pack-sniper", "totally-bogus-slug")).toEqual({})
    expect(foldedTabShareMetadata("__proto__", "nba-top-shot")).toEqual({})
  })

  it("every folded-tab layout spreads the share block after its canonical", () => {
    for (const p of FOLDED) {
      const src = readFileSync(join(process.cwd(), `app/(collections)/[collection]/${p}/layout.tsx`), "utf8")
      expect(src, p).toContain(`foldedTabCanonical("${p}", collection.id)`)
      expect(src, p).toContain(`...foldedTabShareMetadata("${p}", collection.id)`)
    }
  })
})

describe("pageShareMetadata: a page's own title, description and URL on the site card", () => {
  const m = pageShareMetadata({ title: "Trade Block", description: "Collectors' trade listings.", path: "/trades/block" })
  const og = m.openGraph as Og
  const tw = m.twitter as Tw

  it("carries the page's own values", () => {
    expect(og.title).toBe("Trade Block | Rip Packs City")
    expect(og.description).toBe("Collectors' trade listings.")
    expect(og.url).toBe(`${BASE}/trades/block`)
    expect(og.siteName).toBe("Rip Packs City")
    expect(og.images?.[0]?.url).toMatch(/^\/api\/og\/default/)
    expect(tw.card).toBe("summary_large_image")
    expect(tw.title).toBe(og.title)
    expect(tw.images?.length).toBe(1)
  })

  it("the public Trade Block pages use it, each with its own path", () => {
    const read = (f: string) => readFileSync(join(process.cwd(), f), "utf8")
    expect(read("app/trades/block/layout.tsx")).toMatch(/pageShareMetadata\(\{[^}]*path: "\/trades\/block"/)
    expect(read("app/trades/compare/layout.tsx")).toMatch(/pageShareMetadata\(\{[^}]*path: "\/trades\/compare"/)
    // A listing must not inherit the browse page's og:url.
    expect(read("app/trades/block/[code]/page.tsx")).toMatch(/pageShareMetadata\(\{[^}]*path: `\/trades\/block\/\$\{code\}`/)
  })
})
