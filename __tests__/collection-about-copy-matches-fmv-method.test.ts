import { describe, it, expect } from "vitest"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { stripComments } from "../scripts/lib/strip-comments.mjs"
import { COLLECTION_TIERS } from "@/lib/collection-tiers"

/**
 * 2026-10-22: the overview About panels claimed FMV never uses asks ("never ask prices", "not ask
 * prices", "rather than what sellers are asking") for Top Shot, All Day and Candy — every one of
 * which prices an edition with no recent sales from its lowest live ask (ASK_ONLY, marked "from
 * asks", as /legal/fmv-methodology states) — and called Pinnacle's FMV "driven by ask-price
 * intelligence" when most priced pins are priced from sales. Stated as the ABSENCE of the false
 * claims, with a control that the methodology still describes the ask arm.
 */
const about = stripComments(readFileSync(join(process.cwd(), "app/(collections)/[collection]/overview/CollectionOverviewClient.tsx"), "utf8"))
const block = about.slice(about.indexOf("const COLLECTION_ABOUT"), about.indexOf("const TIER_COLORS"))
const method = readFileSync(join(process.cwd(), "app/legal/fmv-methodology/page.tsx"), "utf8")

describe("overview About copy agrees with the FMV method", () => {
  it("guards a real slice", () => {
    expect(block.length).toBeGreaterThan(2000)
    expect(block).not.toContain("TIER_COLORS")
    expect(block).toContain('"nfl-all-day"')
  })
  it("no collection claims FMV never comes from an ask", () => {
    for (const bad of [/never ask prices/i, /not ask prices/i, /not what sellers are asking/i, /rather than what sellers are asking/i, /ask-price intelligence/i]) {
      expect(block, String(bad)).not.toMatch(bad)
    }
  })
  it("the sales-first, ask-when-none rule is stated where the old claim was", () => {
    expect(block.match(/priced from its lowest live ask and marked as such/g)?.length ?? 0).toBeGreaterThanOrEqual(2)
  })
  it("CONTROL: the methodology page still describes pricing from a listing", () => {
    expect(method).toContain("Priced from a listing.")
  })
  // 2026-12-28: the Golazos panel named a Fandom tier it has never had (its fourth is Common, 125 editions) and said
  // its sniper reads "the edition's recent median sale". get_relative_deals compares asks with the tier's median ask.
  it("Golazos names its own four tiers, and the comparison its sniper makes", () => {
    const golazos = block.slice(block.indexOf('"laliga-golazos"'), block.indexOf('"candy-mlb"'))
    expect(golazos.length).toBeGreaterThan(300)
    expect(golazos).not.toMatch(/fandom/i)
    expect(golazos).not.toMatch(/median sale/i)
    for (const t of COLLECTION_TIERS["laliga-golazos"]) expect(golazos).toMatch(new RegExp(t, "i"))
    expect(golazos).toContain("median ask of the same tier")
  })
  it("no sniper promise of a primary market it does not read", () => {
    expect(block).not.toMatch(/pack-era primary market/i)
  })
})

// Same pass, the collection ticker (components/collection-chrome.tsx), rendered on every tab.
// 2026-12-25: the feature ticker was removed (Trevor: "Do it all"), and its per-collection
// lists with it. The two cases here read those lists (Pinnacle's sniper line; "every edition
// priced"). What is left to pin is that the claims cannot come back through this file.
describe("the collection chrome carries no feature-blurb copy to go false", () => {
  const chrome = stripComments(readFileSync(join(process.cwd(), "components/collection-chrome.tsx"), "utf8"))
  it("has no ticker list, and none of the claims the lists once made", () => {
    expect(chrome).not.toContain("TICKER_ITEMS")
    expect(chrome).not.toMatch(/relative deal scoring/i)
    expect(chrome).not.toMatch(/every edition priced|FMV on every card/i)
    expect(chrome).not.toMatch(/COVERAGE — growing/)
  })
})
