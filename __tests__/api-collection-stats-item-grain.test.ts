import { describe, it, expect, vi } from "vitest"

// GET /api/collection-stats for an ITEM-grain collection (MFL, BALLERZ).
//
// 2026-12-04, found by scripts/qa/api-collection-probe.mjs: get_collection_stats' generic arm reads
// the edition sales feeds, which hold no MFL row, so the route answered `sales_24h: 0, volume_7d: 0,
// top_sales: []` for MFL on a day with 843 sales in flow_item_sales. A zero from a feed that does not
// carry the collection is not a measurement: the fields are null and `sales_tracked` is false.

const RPC_ZEROS = { fmv_pct: null, fmv_covered: 0, volume_24h: 0, volume_7d: 0, sales_24h: 0, top_sales: [], sniper_deals: [], listing_count: 0 }
const asked: string[] = []

vi.mock("@/lib/supabase", () => {
  const b: any = {}
  for (const m of ["select", "eq", "gte", "order", "limit", "maybeSingle"]) b[m] = () => b
  b.then = (res: any, rej: any) => Promise.resolve({ data: null, error: null }).then(res, rej)
  return {
    supabaseAdmin: {
      rpc: async (_name: string, params: { p_slug: string }) => { asked.push(params.p_slug); return { data: { slug: params.p_slug, ...RPC_ZEROS }, error: null } },
      from: () => b,
    },
  }
})
vi.mock("@/lib/sniper/ufc-aptos", () => ({ computeUfcAptosSniperFeed: async () => ({ deals: [] }) }))

import { GET } from "@/app/api/collection-stats/route"
const req = (u: string) => ({ nextUrl: new URL(u) }) as any
const SALES_FIELDS = ["volume_24h", "volume_7d", "sales_24h", "top_sales", "listing_count", "sniper_deals"]

describe("GET /api/collection-stats — item-grain collections", () => {
  for (const slug of ["mfl", "ballerz"]) {
    it(`${slug}: the edition-feed zeros are null and sales_tracked is false`, async () => {
      const res = await GET(req(`https://t/api/collection-stats?collection=${slug}`))
      expect(res.status).toBe(200)
      const body = await res.json()
      for (const k of SALES_FIELDS) expect(body[k], k).toBeNull()
      expect(body.sales_tracked).toBe(false)
      // What the RPC did measure is passed through.
      expect(body.slug).toBe(slug)
      expect(body.fmv_covered).toBe(0)
    })
  }

  it("positive control: an edition-grain collection keeps the RPC's own zeros (Golazos had no sale this week)", async () => {
    const body = await (await GET(req("https://t/api/collection-stats?collection=laliga-golazos"))).json()
    expect(asked).toContain("laliga_golazos")
    expect(body.sales_24h).toBe(0)
    expect(body.volume_7d).toBe(0)
    expect(body.top_sales).toEqual([])
    expect(body.sales_tracked).toBeUndefined()
  })
})
