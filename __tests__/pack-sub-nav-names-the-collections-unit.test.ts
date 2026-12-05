import { describe, it, expect } from "vitest"
import { readFileSync, readdirSync, statSync } from "node:fs"
import { join } from "node:path"
import { getEntityLabels } from "@/lib/entity-labels"

// 2026-12-04 live sweep: the Moments | Packs toggle read "MOMENTS" on Panini's and Candy's
// market pages (they sell Cards — Trevor, 2026-11-25), because two of three callers took
// PackSubNav's "Moments" default and the third hardcoded a Pinnacle-only ternary. Every
// caller must name the collection's own unit through getEntityLabels.

function walk(dir: string, out: string[] = []): string[] {
  for (const n of readdirSync(dir)) {
    const p = join(dir, n)
    if (statSync(p).isDirectory()) { if (n !== "node_modules") walk(p, out) }
    else if (/\.tsx$/.test(n)) out.push(p)
  }
  return out
}

describe("every <PackSubNav> names the collection's unit", () => {
  const sites = [...walk("app"), ...walk("components")].flatMap((f) => {
    const src = readFileSync(f, "utf8")
    return [...src.matchAll(/<PackSubNav\b[\s\S]*?\/>/g)].map((m) => ({ f, tag: m[0] }))
  })
  it("found the callers (not vacuous)", () => {
    expect(sites.length).toBeGreaterThanOrEqual(3)
  })
  for (const { f, tag } of sites) {
    it(f, () => {
      expect(tag).toMatch(/momentsLabel=\{getEntityLabels\([^)]*\)\.units\}/)
    })
  }
  it("the labels map off the sports lines", () => {
    expect(getEntityLabels("disney-pinnacle").units).toBe("Pins")
    expect(getEntityLabels("panini-blockchain").units).toBe("Cards")
    expect(getEntityLabels("candy-mlb").units).toBe("Cards")
    expect(getEntityLabels("nba-top-shot").units).toBe("Moments")
  })
})
