import { describe, it, expect, beforeEach, vi } from "vitest"
import { makeInstrumentedSupabaseFixture } from "./helpers/route-harness"

// GET /api/market — the Top Shot "# Listed" column (2026-12-18).
//
// get_topshot_sniper_deals_v3 returns no listed count, so every Top Shot row used to answer
// `listedCount: null` and the column was an em-dash. The route now reads Top Shot's own count
// for the PAGE of rows (get_topshot_listed_counts). These tests assert what the column must
// not say: a number when the read failed, and "0" beside an ask.

const state = vi.hoisted(() => ({ sb: null as unknown }))
vi.mock("@/lib/supabase", () => ({
  supabaseAdmin: new Proxy({}, { get: (_t, prop) => (state.sb as Record<PropertyKey, unknown>)[prop] }),
}))

import { GET } from "@/app/api/market/route"

const TS = "95f28a17-224a-4025-96ad-adf8a4c63bfd"
const CANDY = "209ade70-32c5-4470-bc7c-4793d660f713"
const req = (u: string) => ({ nextUrl: new URL(u) }) as never

const deal = (id: string, ask: number) => ({
  moment_id: id, ask_price: ask, fmv_usd: ask + 1, tier: "COMMON", circulation_count: 8000, player_name: `P ${id}`, set_name: "Base Set",
})
const topshot = (extra: Record<string, unknown>) => ({
  "rpc:get_topshot_sniper_deals_v3": { data: [deal("90:4045", 2), deal("90:4045::17", 9), deal("91:5000", 4)], error: null },
  editions: { data: [], error: null },
  "rpc:get_edition_badge_titles": { data: {}, error: null },
  ...extra,
})
type Body = { listings: Array<{ momentId: string; listedCount: number | null }>; diagnostics: Record<string, unknown> }
const counts = (b: Body) => Object.fromEntries(b.listings.map((r) => [r.momentId, r.listedCount]))

let rec: ReturnType<typeof makeInstrumentedSupabaseFixture>
const install = (f: Record<string, unknown>) => {
  rec = makeInstrumentedSupabaseFixture(f as never)
  state.sb = rec.fixture
}
beforeEach(() => { state.sb = null })

describe("GET /api/market — Top Shot # Listed", () => {
  it("each Top Shot row carries Top Shot's own count for ITS edition; an edition without one stays null", async () => {
    install(topshot({
      "rpc:get_topshot_listed_counts": {
        data: [
          { external_id: "90:4045", num_listed: 341, seen_at: "2026-12-18T21:43:00Z" },
          { external_id: "90:4045::17", num_listed: 3, seen_at: "2026-12-18T21:43:00Z" },
        ],
        error: null,
      },
    }))
    const res = await GET(req(`https://t/api/market?collectionId=${TS}`))
    expect(res.status).toBe(200)
    const body = (await res.json()) as Body
    expect(counts(body)).toEqual({ "90:4045": 341, "90:4045::17": 3, "91:5000": null })
    expect(body.diagnostics.listedCountsUnavailable).toBeUndefined()
  })

  it("asks for exactly the page's edition ids", async () => {
    install(topshot({ "rpc:get_topshot_listed_counts": { data: [], error: null } }))
    await GET(req(`https://t/api/market?collectionId=${TS}`))
    const call = rec.rpcCalls.filter((c) => c.name === "get_topshot_listed_counts")
    expect(call).toHaveLength(1)
    expect([...(call[0].args?.p_external_ids as string[])].sort()).toEqual(["90:4045", "90:4045::17", "91:5000"])
  })

  it("a FAILED count read leaves every row null and says so in diagnostics — the listings still answer 200", async () => {
    install(topshot({
      "rpc:get_topshot_listed_counts": { data: null, error: { message: "canceling statement due to statement timeout" } },
    }))
    const res = await GET(req(`https://t/api/market?collectionId=${TS}`))
    expect(res.status).toBe(200)
    const body = (await res.json()) as Body
    expect(body.listings).toHaveLength(3)
    expect(Object.values(counts(body))).toEqual([null, null, null])
    // The absence of a false claim: no row may carry a number out of a failed read.
    expect(body.listings.some((r) => typeof r.listedCount === "number")).toBe(false)
    expect(body.diagnostics.listedCountsUnavailable).toBe(true)
  })

  it("a zero from Top Shot beside an ask is NOT shown as 0 listed — the row stays null", async () => {
    install(topshot({
      "rpc:get_topshot_listed_counts": {
        data: [{ external_id: "90:4045", num_listed: 0 }, { external_id: "91:5000", num_listed: 12 }],
        error: null,
      },
    }))
    const body = (await (await GET(req(`https://t/api/market?collectionId=${TS}`))).json()) as Body
    expect(counts(body)["90:4045"]).toBeNull()
    expect(body.listings.some((r) => r.listedCount === 0)).toBe(false)
    expect(counts(body)["91:5000"]).toBe(12)
  })

  // ⚠ The control is CANDY, not All Day, on purpose. All Day rows reach this point with
  // `momentId: null`, so with the Top Shot gate removed nothing is asked and an All Day control
  // passes either way (it did — the first version of this test survived that planted defect).
  // Candy rows carry their token mint in momentId and may have no count of their own: they are
  // the rows an ungated read would actually be made for, and written onto.
  it("is not asked for another collection: a Candy row's mint is never looked up as a Top Shot edition", async () => {
    install({
      candy_market_board: {
        data: [
          { token_mint: "mintA", edition_id: "e1", external_id: "x1", player_name: "Aaron Judge", edition_name: "ICON", set_name: "Series 1", team_name: "NYY", tier: "LEGENDARY", circulation_count: 25, thumbnail_url: "https://img/a.png", serial_number: 7, ask_usd: 120, fmv_usd: 200, confidence: "HIGH", discount_pct: 40, seller: "sellerA", first_seen_at: "2026-09-10T00:00:00Z", last_seen_at: "2026-09-12T00:00:00Z" },
        ],
        error: null,
      },
      editions: { data: [], error: null },
      // Would be wrong for Candy if it were ever read and applied:
      "rpc:get_topshot_listed_counts": { data: [{ external_id: "mintA", num_listed: 999 }], error: null },
    })
    const res = await GET(req(`https://t/api/market?collectionId=${CANDY}`))
    expect(res.status).toBe(200)
    const body = (await res.json()) as Body
    expect(body.listings).toHaveLength(1)
    expect(body.listings[0].momentId).toBe("mintA")
    expect(rec.rpcCalls.some((c) => c.name === "get_topshot_listed_counts")).toBe(false)
    expect(body.listings[0].listedCount).not.toBe(999)
  })
})
