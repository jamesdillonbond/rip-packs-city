import { describe, it, expect } from "vitest"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { stripComments } from "../scripts/lib/strip-comments.mjs"

// 2026-11-23 (served-HTML read): /panini-blockchain/packs and /candy-mlb/packs each shipped TWO <h1> — the collection
// banner's ("Panini Blockchain — Packs", components/CollectionHeading.tsx, which lists these Packs tabs as having no
// own h1) and the bespoke pack view's ("Panini — Pack Market"). The same views also mount inside the Market tab,
// whose page owns an h1. So the views carry an h2; the banner keeps the page h1 in every state (loading and failed
// included, where the view rendered no heading at all).
describe("bespoke pack market views carry no <h1>", () => {
  for (const f of ["components/packs/PaniniPackMarket.tsx", "components/packs/CandyPackMarket.tsx"]) {
    it(f, () => {
      const src = stripComments(readFileSync(join(process.cwd(), f), "utf8"))
      expect(src).not.toMatch(/<h1[\s>]/)
      expect(src).toMatch(/<h2[\s>]/)
    })
  }
  it("the banner still owns the Packs h1 for Panini and Candy", () => {
    const heading = readFileSync(join(process.cwd(), "components/CollectionHeading.tsx"), "utf8")
    expect(heading).toMatch(/"panini-blockchain": new Set\(\["packs"\]\)/)
    expect(heading).toMatch(/"candy-mlb": new Set\(\["packs"\]\)/)
  })
})

// 2026-12-24 (rendered DOM, live): /ballerz/market?kind=versus and ?kind=pickup each shipped TWO <h1>, the banner's
// "Ballerz — Market" and the view's own "Head to head" / "Three on three". Both views mount only inside the Market
// tab (components/item-collection/ItemViews.tsx), whose banner owns the page h1 and cannot see the query string, so
// the views carry an h2, as the two pack views above do.
describe("Ballerz views mounted inside the Market tab carry no <h1>", () => {
  for (const f of ["components/item-collection/BallerzVersus.tsx", "components/item-collection/BallerzPickup.tsx"]) {
    it(f, () => {
      const src = stripComments(readFileSync(join(process.cwd(), f), "utf8"))
      expect(src).not.toMatch(/<h1[\s>]/)
      expect(src).toMatch(/<h2[\s>]/)
    })
  }
  it("ItemMarket is their only mount, and the Market page is its only caller", () => {
    const views = stripComments(readFileSync(join(process.cwd(), "components/item-collection/ItemViews.tsx"), "utf8"))
    expect(views).toMatch(/kind\) === "versus"\) return await BallerzVersus\(/)
    expect(views).toMatch(/kind\) === "pickup"\) return await BallerzPickup\(/)
    expect(views.match(/\bBallerzVersus\(/g)).toHaveLength(1)
    expect(views.match(/\bBallerzPickup\(/g)).toHaveLength(1)
    const page = readFileSync(join(process.cwd(), "app/(collections)/[collection]/market/page.tsx"), "utf8")
    expect(page).toMatch(/<ItemMarket\b/)
  })
  it("the banner still owns the Market h1 for Ballerz", () => {
    const heading = stripComments(readFileSync(join(process.cwd(), "components/CollectionHeading.tsx"), "utf8"))
    // Listing `market` as a tab with its own h1 would leave these two views with none.
    expect(heading).not.toMatch(/ballerz["']?\s*:\s*new Set\(\[[^\]]*["']market["']/)
    const shared = heading.slice(heading.indexOf("const TABS_WITH_OWN_H1"), heading.indexOf("])", heading.indexOf("const TABS_WITH_OWN_H1")))
    expect(shared.length).toBeGreaterThan(40)
    expect(shared).not.toMatch(/["']market["']/)
  })
})
