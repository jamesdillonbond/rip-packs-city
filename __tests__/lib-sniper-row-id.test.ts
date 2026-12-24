// __tests__/lib-sniper-row-id.test.ts
//
// `sortWindowHoldsNoDeal` (second half of this file) — when an empty Sniper may
// NOT say the floor is quiet.
//
// `sniperRowId` — the one identity a Sniper row has (React key, DOM id, the row
// a Depth panel belongs to, the row a deep link highlights).
//
// Why it exists: Top Shot's edition-floor rows carry `flowId: ""` and no listing
// id. Keyed on flowId, 1,000 of 1,011 live rows were the same row to React
// (2026-12-24): a sort did not re-order the table and Depth opened on all of
// them. The component suite proves the page; this proves the function.

import { describe, it, expect } from "vitest"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { sniperRowId, sortWindowHoldsNoDeal, SNIPER_SORT_WINDOW_NOUN } from "@/lib/sniper/helpers"

const row = (over: Record<string, unknown> = {}) => ({
  flowId: "",
  momentId: "",
  editionKey: "",
  source: "topshot",
  listingResourceID: null as string | null,
  ...over,
}) as Parameters<typeof sniperRowId>[0]

describe("sniperRowId", () => {
  it("is the moment id when the row has one (so ?highlight=<flowId> still matches)", () => {
    expect(sniperRowId(row({ flowId: "47902273", editionKey: "171:5964", momentId: "47902273" }))).toBe("47902273")
  })

  it("tells two edition-floor rows apart by their edition", () => {
    const a = sniperRowId(row({ editionKey: "282:9603", momentId: "282:9603" }))
    const b = sniperRowId(row({ editionKey: "124:4695", momentId: "124:4695" }))
    expect(a).not.toBe(b)
    expect(a).not.toBe("")
    expect(b).not.toBe("")
  })

  it("is distinct across a whole board of floor rows shaped like the live feed", () => {
    const board = Array.from({ length: 1000 }, (_, i) => row({ editionKey: `${100 + (i % 40)}:${5000 + i}`, momentId: `${100 + (i % 40)}:${5000 + i}` }))
    expect(new Set(board.map((d, i) => sniperRowId(d, i))).size).toBe(1000)
  })

  it("is never the empty string, and never collides with a real moment id", () => {
    const floor = sniperRowId(row({ editionKey: "47902273" }))
    expect(floor).not.toBe("")
    // An edition whose key happens to read like a moment id is still not that moment.
    expect(floor).not.toBe(sniperRowId(row({ flowId: "47902273" })))
  })

  it("falls back to the moment field, then the listing, then the position", () => {
    expect(sniperRowId(row({ momentId: "9:9" }))).toContain("9:9")
    expect(sniperRowId(row({ listingResourceID: "abc-1" }))).toContain("abc-1")
    expect(sniperRowId(row(), 3)).not.toBe(sniperRowId(row(), 4))
  })

  it("scopes a floor row to its source, so two venues' floors for one edition differ", () => {
    expect(sniperRowId(row({ editionKey: "1:2", source: "topshot" }))).not.toBe(sniperRowId(row({ editionKey: "1:2", source: "flowty" })))
  })
})


describe("sortWindowHoldsNoDeal", () => {
  const above = { discount: -40, source: "allday" as const }
  const below = { discount: 12, source: "allday" as const }
  const askPriced = { discount: 0, source: "allday" as const }

  it("is true when a windowed sort answered with listings and none is below FMV", () => {
    for (const sort of Object.keys(SNIPER_SORT_WINDOW_NOUN)) {
      expect(sortWindowHoldsNoDeal([above, above], sort), sort).toBe(true)
    }
  })

  it("is false for Best Discount, whose empty answer IS 'nothing is below FMV'", () => {
    expect(sortWindowHoldsNoDeal([above, above], "discount")).toBe(false)
  })

  it("is false when any row is below FMV", () => {
    expect(sortWindowHoldsNoDeal([above, below], "price_desc")).toBe(false)
    expect(sortWindowHoldsNoDeal([askPriced, below], "price_desc")).toBe(false)
  })

  it("a row listed AT its FMV (0%) is not below it, so the window still holds no deal", () => {
    // Read live 2026-12-24: All Day's Highest FMV answered 191 listings, one at
    // exactly 0%. Both default-on gates hid that row, neither gate's count named
    // it, and with `>= 0` here the page fell through to THE FLOOR IS QUIET.
    expect(sortWindowHoldsNoDeal([above, askPriced], "fmv_desc")).toBe(true)
    expect(sortWindowHoldsNoDeal([askPriced], "price_desc")).toBe(true)
  })

  it("is false for an empty answer, an unknown sort, and an asks board", () => {
    expect(sortWindowHoldsNoDeal([], "price_desc")).toBe(false)
    expect(sortWindowHoldsNoDeal([above], "made_up")).toBe(false)
    // UFC's Aptos asks are listed asks, not discounts: never "none is below FMV".
    expect(sortWindowHoldsNoDeal([{ discount: -40, source: "ufc_aptos" }], "price_desc")).toBe(false)
  })

  it("every sort the page offers except Best Discount has a window noun", () => {
    // Read from the page's own option list, so a sort added there without a noun
    // (it would render "The 200 undefined listings were read") reds here.
    const src = readFileSync(join(process.cwd(), "app/(collections)/[collection]/sniper/SniperClient.tsx"), "utf8")
    const block = src.slice(src.indexOf("const SORT_OPTIONS"), src.indexOf("];", src.indexOf("const SORT_OPTIONS")))
    const offered = [...block.matchAll(/value:\s*"([a-z_]+)"/g)].map((m) => m[1])
    expect(offered.length, "found the page's sort options").toBeGreaterThanOrEqual(5)
    expect(offered).toContain("discount")
    expect(Object.keys(SNIPER_SORT_WINDOW_NOUN).sort()).toEqual(offered.filter((v) => v !== "discount").sort())
  })
})
