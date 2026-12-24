import { describe, it, expect, beforeEach, vi } from "vitest"
import { renderToStaticMarkup } from "react-dom/server"

// 2026-11-23: Disney Pinnacle Pack Reality (get_pinnacle_pack_reality). Pins: an unknown value stays
// unknown (never $0 / never a ratio), a failed read is a 5xx / degraded page — never an empty board,
// and a non-payload body is a failure.

let rpcResult: { data: unknown; error: unknown } = { data: null, error: null }
vi.mock("@/lib/supabase", () => {
  const admin = { rpc: async () => rpcResult, from: () => { throw new Error("no table reads") } }
  return { supabaseAdmin: admin, supabase: admin }
})

import { bundleRatio, shapePinnacleReality, valueToPriceRatio, num } from "@/lib/insights/pinnacle-pack-reality-board"
import { GET } from "@/app/api/public/insights/pinnacle-pack-reality/route"
import Page from "@/app/insights/pinnacle-pack-reality/page"

const drop = {
  drop_name: "Star Wars Halloween Vol.1", price_usd: 49.95, dist_ids: ["8891"], packs_opened: 414,
  first_open_at: "2026-10-09T16:00:50Z", last_open_at: "2026-10-09T16:40:11Z",
  n_at_open: 414, avg_value_at_open: 59.67, n_today: 414, avg_value_today: 39.83,
  median_value_today: 21, best_pull_today: 202.5, pct_today_at_or_above_price: 11.1,
}
const unknownDrop = { ...drop, drop_name: "Predator Vol.1", dist_ids: ["8909"], n_at_open: 0, avg_value_at_open: null }

beforeEach(() => { rpcResult = { data: null, error: null } })

describe("shape + ratio", () => {
  it("keeps NULLs null (no $0 at open for a late-priced drop)", () => {
    const p = shapePinnacleReality({ since: "x", min_opens: 25, drops: [unknownDrop] })
    expect(p.drops[0].avg_value_at_open).toBeNull()
    expect(num(null)).toBeNull()
    expect(num("")).toBeNull()
  })
  it("carries the rebuilt-at-open count, and a payload without it reads 0, never NaN", () => {
    const p = shapePinnacleReality({ since: "x", min_opens: 25, drops: [{ ...drop, n_at_open_rebuilt: 450 }, unknownDrop] })
    expect(p.drops[0].n_at_open_rebuilt).toBe(450)
    expect(p.drops[1].n_at_open_rebuilt).toBe(0)
  })
  it("throws on a body that is not the function's shape", () => {
    expect(() => shapePinnacleReality(null)).toThrow()
    expect(() => shapePinnacleReality({ rows: [] })).toThrow()
  })
  it("ratio is null when either side is unknown", () => {
    expect(valueToPriceRatio({ avg_value_today: 39.83, price_usd: 49.95 })).toBe(0.8)
    expect(valueToPriceRatio({ avg_value_today: null, price_usd: 49.95 })).toBeNull()
    expect(valueToPriceRatio({ avg_value_today: 10, price_usd: null })).toBeNull()
  })
})

describe("GET /api/public/insights/pinnacle-pack-reality", () => {
  it("returns the drops", async () => {
    rpcResult = { data: { since: "2026-09-01", min_opens: 25, drops: [drop] }, error: null }
    const res = await GET()
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.rows).toHaveLength(1)
    expect(body.meta.source).toBe("get_pinnacle_pack_reality")
  })
  it("a failed read is a 5xx, never an empty board", async () => {
    rpcResult = { data: null, error: { message: "timeout" } }
    const res = await GET()
    expect(res.status).toBeGreaterThanOrEqual(500)
    const body = await res.json()
    expect(body.rows).toBeUndefined()
  })
})

describe("page", () => {
  it("renders rows; an unknown 'at open' is an em-dash, not $0", async () => {
    rpcResult = { data: { since: "2026-09-01", min_opens: 25, drops: [drop, unknownDrop] }, error: null }
    const html = renderToStaticMarkup(await Page())
    expect(html).toContain("Star Wars Halloween Vol.1")
    expect(html).toContain("0.80×")
    expect(html).toContain("/disney-pinnacle/pack/dist/8909")
    expect(html).not.toContain("$0.00")
  })
  it("a failed read does not claim 'no drop'", async () => {
    rpcResult = { data: null, error: { message: "down" } }
    const html = renderToStaticMarkup(await Page())
    expect(html).not.toContain("No drop has")
  })
})

// 2026-12-24: products that hold sealed packs (Pin-Mas calendars, Collector Packs, Collector Boxes).
const partial = {
  bundle_key: "pinmas-reserve", bundle_name: "Pin-Mas Pinnacle Reserve", price_usd: 300, source_url: "u", parts: 12, parts_valued: 11,
  value_counted: 509.21, value_counted_ex_best: 433.48, best_pack_today: 2705.4,
  detail: [
    { part: "Door 1", qty: 1, opened: 37, valued: 36, usable: true, avg_value_today: 29.89 },
    { part: "Door 2", qty: 1, opened: 30, valued: 9, usable: false, avg_value_today: 12.5 },
    { part: "Finale door", qty: 1, opened: 0, valued: 0, usable: false, avg_value_today: null },
  ],
}
const whole = {
  bundle_key: "c", bundle_name: "Pixar Gingerbread Vol.1 Collector Pack", price_usd: 20, source_url: "u", parts: 2, parts_valued: 2,
  value_counted: 25, value_counted_ex_best: 24.9, best_pack_today: 60,
  detail: [
    { part: "Chance Pack", qty: 3, opened: 100, valued: 100, usable: true, avg_value_today: 5 },
    { part: "Topper Pack", qty: 1, opened: 50, valued: 50, usable: true, avg_value_today: 10 },
  ],
}

describe("bundles", () => {
  const withBundles = (bundles: unknown) => ({ data: { since: "2026-09-01", min_opens: 25, drops: [drop], bundles }, error: null })
  it("a part-counted bundle has no ratio: part of the value over the whole price would mislead", () => {
    const [a, b] = shapePinnacleReality(withBundles([partial, whole]).data).bundles
    expect(bundleRatio(a)).toBeNull()
    expect(bundleRatio(b)).toBe(1.25)
    expect(shapePinnacleReality({ since: "x", min_opens: 25, drops: [] }).bundles).toEqual([]) // an older body
  })
  it("the page says how much is counted, and what one big pack adds", async () => {
    rpcResult = withBundles([partial, whole])
    const text = renderToStaticMarkup(await Page()).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ")
    expect(text).toContain("$509 so far")
    expect(text).toContain("11 of 12 doors counted; the rest will add to this.")
    expect(text).toContain("$433 without the single best pack ($2,705)")
    expect(text).toContain("only 9 valued")
    expect(text).toContain("none opened yet")
    expect(text).toContain("$25.00 average value today")
    expect(text).toContain("1.25× the price")
    expect(text).toContain("3 × Chance Pack")
    expect(text).not.toContain("$24.90 without") // a 0.4 % difference is not worth a line
  })
  it("no bundles, no section", async () => {
    rpcResult = withBundles([])
    expect(renderToStaticMarkup(await Page())).not.toContain("pinnacle-bundles")
  })
  it("the API carries them", async () => {
    rpcResult = withBundles([partial])
    expect((await (await GET()).json()).bundles[0]).toMatchObject({ bundle_key: "pinmas-reserve", parts_valued: 11 })
  })
})
