import { describe, it, expect } from "vitest"
import fs from "node:fs"
import path from "node:path"
import { TCGPLAYER_CREDIT } from "@/lib/physical/price-credit"

// 2026-12-24: TCGplayer's terms prescribe this sentence for products that show its prices. Found by walking the pages, not
// from a list, so a new page that shows a price without it is named.
const walk = (d: string): string[] => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : e.name.endsWith(".tsx") ? [path.join(d, e.name).replace(/\\/g, "/")] : []))
const PUBLIC = [...walk("app/sealed"), ...walk("app/cards"), ...walk("components/sealed"), ...walk("components/physical")]
// Parts of a page whose own page prints it.
const WITHIN: Record<string, string> = {
  "components/sealed/SetSinglesPanel.tsx": "app/sealed/set/[groupId]/page.tsx",
  "components/physical/PhysicalSets.tsx": "components/physical/MyPhysicalCards.tsx",
  "components/physical/CardListTools.tsx": "components/physical/MyPhysicalCards.tsx",
}

describe("TCGplayer prices carry their credit", () => {
  it("keeps the prescribed wording", () => {
    expect(TCGPLAYER_CREDIT).toBe("This product uses TCGplayer data but is not endorsed or certified by TCGplayer.")
  })
  it("every page or panel that shows a TCGplayer market price prints it", () => {
    const showing = PUBLIC.filter((f) => /TCGplayer(&apos;s)? market( price)?/.test(fs.readFileSync(f, "utf8")))
    expect(showing.length).toBeGreaterThanOrEqual(8)
    const missing = showing.filter((f) => !/TCGPLAYER_CREDIT(\}| :)/.test(fs.readFileSync(WITHIN[f] ?? f, "utf8")))
    expect(missing.filter((f) => !f.endsWith("PhysicalProfileChoice.tsx"))).toEqual([])
  })
})
