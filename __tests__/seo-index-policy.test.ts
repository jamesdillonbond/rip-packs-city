// 2026-12-31: which catalogue pages ask to be indexed (lib/seo-index-policy.ts). The page's robots tag
// and the sitemap read the same rule; sitemap-data.test.ts holds the sitemap half.
import { describe, it, expect } from "vitest"
import { editionPageMetadata } from "@/lib/seo"
import { isEditionSearchable, isItemKindSearchable } from "@/lib/seo-index-policy"

const payload = (fmv: unknown) => ({ route_slug: "c:x:y", external_id: "c:x:y", player_name: "Bat Cowl", set_name: "The Bat Cowl Collection", fmv })

describe("edition pages", () => {
  it("an unpriced Candy card is noindex, follow, and keeps its canonical and card image", () => {
    for (const fmv of [null, undefined, { fmv_usd: null }, { fmv_usd: 0 }]) {
      const m = editionPageMetadata(payload(fmv), "candy-mlb")
      expect(m.robots, JSON.stringify(fmv)).toEqual({ index: false, follow: true })
      expect(m.alternates?.canonical).toContain("/candy-mlb/edition/c%3Ax%3Ay")
      expect(m.openGraph).toBeTruthy()
    }
  })

  it("a priced Candy card is not held back", () => {
    expect(editionPageMetadata(payload({ fmv_usd: 0.17 }), "candy-mlb").robots).not.toEqual({ index: false, follow: true })
  })

  it("no other collection is touched, priced or not (Panini earns the edition clicks)", () => {
    for (const c of ["panini-blockchain", "nba-top-shot", "nfl-all-day", "laliga-golazos", "ufc"]) {
      expect(isEditionSearchable(c, null), c).toBe(true)
      expect(editionPageMetadata(payload(null), c).robots, c).not.toEqual({ index: false, follow: true })
    }
  })
})

it("no single-NFT item kind is listed", () => {
  for (const k of ["player", "club", "pack", "baller", "sneaker"] as const) expect(isItemKindSearchable(k), k).toBe(false)
})
