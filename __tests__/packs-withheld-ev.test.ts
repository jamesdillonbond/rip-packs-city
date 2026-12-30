import { describe, expect, it } from "vitest"
import { applyAllDayEv, isWithheldEv } from "@/lib/packs/withheld-ev"

const row = (dist_id: string, collection_slug = "nfl_all_day") => ({ dist_id, collection_slug, gross_ev: 25.41, value_ratio: 2.5, is_positive_ev: true })

describe("isWithheldEv", () => {
  it("is true only for the view's own word", () => {
    expect(isWithheldEv({ ev_method: "withheld" })).toBe(true)
    for (const r of [null, undefined, {}, { ev_method: null }, { ev_method: "copies_left" }]) expect(isWithheldEv(r)).toBe(false)
  })
})

describe("applyAllDayEv — the concierge ranks All Day packs by the EV the site shows", () => {
  it("swaps in the shown EV and drops the ratio and flag computed from the raw one", () => {
    expect(applyAllDayEv([row("1")], [{ dist_id: "1", corrected_gross_ev: "3.5", ev_method: "copies_left" }]))
      .toEqual([{ dist_id: "1", collection_slug: "nfl_all_day", gross_ev: 3.5, value_ratio: null, is_positive_ev: null }])
  })
  it("a withheld drop is left out, never ranked by its raw EV", () => {
    expect(applyAllDayEv([row("1113"), row("2")], [{ dist_id: 1113, corrected_gross_ev: null, ev_method: "withheld" }])).toEqual([row("2")])
  })
  it("a failed read drops every All Day row and no other", () => {
    expect(applyAllDayEv([row("1"), row("1", "nba_top_shot")], null)).toEqual([row("1", "nba_top_shot")])
  })
  it("another collection's drop with the same number is untouched", () => {
    expect(applyAllDayEv([row("1", "nba_top_shot")], [{ dist_id: "1", corrected_gross_ev: null, ev_method: "withheld" }])).toEqual([row("1", "nba_top_shot")])
  })
})

describe("pack page: a withheld drop is not also called survivor-biased (2026-12-30)", () => {
  it("passes the withheld state into the survivor gate, which reads the raw model's depletion", async () => {
    const { readFileSync } = await import("node:fs")
    const src = readFileSync("app/(collections)/[collection]/pack/dist/[distId]/page.tsx", "utf8")
    // dist 1113 read "EV inflated by survivor bias (pool 100% drawn)" with 54% of its packs sealed
    expect(src).toMatch(/const poolMostlyOpened = [^\n]*&& !evIsCopiesLeft && !evWithheld\n/)
    expect(src).toMatch(/const coverageCaveat: string \| null = \(\(\) => \{\s*if \(evWithheld\) return null/)
    expect(src).toMatch(/const evSurvivorBiased = isSurvivorBiased\(\{[^}]*useCorrectedEv: useCorrectedEv \|\| evWithheld,/)
  })
})
