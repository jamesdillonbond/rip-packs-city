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
