import { describe, it, expect, vi, beforeEach } from "vitest"

/** GET /api/panini-catalogue (2026-12-24): a failed read is a server error, never a short or ungrouped catalogue. */

const h = vi.hoisted(() => ({ rows: null as unknown, board: null as unknown }))
vi.mock("@/lib/supabase", () => ({ supabaseAdmin: {} }))
vi.mock("@/lib/panini/product", () => ({ listPaniniProducts: async () => { if (h.rows instanceof Error) throw h.rows; return h.rows } }))
vi.mock("@/lib/panini/properties", () => ({ fetchPaniniPropertyBoard: async () => h.board }))

import { GET } from "@/app/api/panini-catalogue/route"
import { toCatalogue } from "@/lib/panini/catalogue"

const rows = [{ slug: "nba-24", name: "2024-25 Panini NFT Prizm Basketball", sport: "Basketball", editions: 9, sets: 1, fmv_total_usd: null, listed_editions: 1, sales_30d: 0, sales_30d_volume_usd: null, cover_path: "a/b.png", product_set_ids: [2120] }]
const okBoard = { ok: true, board: { properties: [{ slug: "nba", name: "NBA", heading: "leagues", category: "Basketball", products: 1, editions: 9, sales_30d: 0, sales_30d_volume_usd: null, first_season: null, last_season: "2024-25" }], productProperty: { "nba-24": "nba" }, unplacedProducts: 0 } }

beforeEach(() => { h.rows = rows; h.board = okBoard })

describe("GET /api/panini-catalogue", () => {
  it("answers leagues and products the browse sheet can parse, edge-cached", async () => {
    const res = await GET()
    expect(res.status).toBe(200)
    expect(res.headers.get("cache-control")).toContain("s-maxage")
    const c = toCatalogue(await res.json())!
    expect(c.leagues.map((l) => l.slug)).toEqual(["nba"])
    expect(c.products[0]).toMatchObject({ slug: "nba-24", short: "Prizm Basketball", league: "nba", fmv: null, cover: "a/b.png", setIds: [2120] })
  })
  it.each([
    ["the product read failed", () => { h.rows = null }],
    ["the product read threw", () => { h.rows = new Error("boom") }],
    ["the league board failed", () => { h.board = { ok: false, board: null } }],
    ["the newest run holds nothing", () => { h.rows = [] }],
  ])("%s: a 5xx the sheet reads as a failure, not cached as an answer", async (_n, arrange) => {
    arrange()
    const res = await GET()
    expect(res.status).toBeGreaterThanOrEqual(500)
    expect(res.headers.get("cache-control") ?? "").not.toContain("s-maxage")
    expect(toCatalogue(await res.json())).toBeNull()
  })
})
