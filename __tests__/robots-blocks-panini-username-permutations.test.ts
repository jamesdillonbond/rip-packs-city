import { describe, it, expect } from "vitest"
import robots, { PREVIEW_FETCHERS_MAY_READ } from "../app/robots"

// 2026-12-13: Panini's collection/sets tabs take `?username=` — the Panini form of the
// `?wallet=` per-user permutation. Boards link there for the biggest collectors, so an
// uncovered param sent crawlers straight to the most expensive read on the site
// (/api/panini-collection past its 25 s budget, ~20 times in two hours overnight).
describe("robots.txt keeps search crawlers off ?username= permutations", () => {
  const rules = robots().rules
  const groups = Array.isArray(rules) ? rules : [rules]
  const asList = (v: string | string[] | undefined) => (v == null ? [] : Array.isArray(v) ? v : [v])

  it("the catch-all group disallows /*?username=", () => {
    const star = groups.find((g) => asList(g.userAgent).includes("*"))
    expect(star).toBeTruthy()
    expect(asList(star!.disallow)).toContain("/*?username=")
  })

  it("link-preview fetchers may still read a shared Panini collection link", () => {
    expect(PREVIEW_FETCHERS_MAY_READ).toContain("/*?username=")
  })
})
