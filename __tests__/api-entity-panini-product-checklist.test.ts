// __tests__/api-entity-panini-product-checklist.test.ts
// Panini product checklist route (2026-12-06, "a card of every player in the product"). Pins: inputs are validated
// before any read; an unknown product and a product with no single-player card are 404s (the panel hides), never
// an empty checklist; a failed or malformed read is an error, never a 200; image paths leave absolute or null.

import { beforeEach, describe, expect, it, vi } from "vitest"

const state: { res: { data: unknown; error: { message: string } | null }; calls: Array<[string, Record<string, unknown>]> } = {
  res: { data: null, error: null },
  calls: [],
}
vi.mock("@/lib/supabase", () => ({
  supabaseAdmin: { rpc: async (fn: string, args: Record<string, unknown>) => { state.calls.push([fn, args]); return state.res } },
}))

import { GET } from "@/app/api/entity/panini-product-checklist/route"

const req = (qs: string) => new Request("http://localhost/api/entity/panini-product-checklist" + qs)
const row = (over: Record<string, unknown> = {}) => ({
  external_id: "packcard-1", player_name: "Aaron Hickey", set_name: "Base Prizms Silver", cost_usd: 1, cost_source: "ask",
  owned_count: null, player_cards: 7, thumbnail_url: "pack/1037/thumbnail/a.png", ...over,
})
const payload = (over: Record<string, unknown> = {}) => ({
  product: "2026 Panini NFT Prizm World Cup Soccer", product_slug: "wc", username: null, total: 1, cards: [row()], ...over,
})

beforeEach(() => {
  state.res = { data: null, error: null }
  state.calls = []
})

describe("GET /api/entity/panini-product-checklist", () => {
  it("reads get_panini_product_player_checklist by slug and normalised username", async () => {
    state.res = { data: payload({ username: "ywrr" }), error: null }
    const res = await GET(req("?slug=WC&username=YWRR"))
    expect(res.status).toBe(200)
    expect(state.calls).toEqual([["get_panini_product_player_checklist", { p_slug: "wc", p_username: "ywrr" }]])
    expect(res.headers.get("cache-control")).toContain("no-store")
  })
  it("makes a relative image path absolute and drops an unsafe one", async () => {
    state.res = { data: payload({ total: 2, cards: [row(), row({ external_id: "packcard-2", thumbnail_url: "../../etc/passwd" })] }), error: null }
    const json = await (await GET(req("?slug=wc"))).json()
    expect(json.cards[0].thumbnail_url).toBe("https://assets.paniniamerica.net/catalog/product/pack/1037/thumbnail/a.png")
    expect(json.cards[1].thumbnail_url).toBeNull()
    expect(json.product).toBe("2026 Panini NFT Prizm World Cup Soccer")
  })
  it("rejects a bad slug or username without reading", async () => {
    expect((await GET(req(""))).status).toBe(400)
    expect((await GET(req("?slug=bad%20slug"))).status).toBe(400)
    expect((await GET(req("?slug=wc&username=%21"))).status).toBe(400)
    expect(state.calls).toHaveLength(0)
  })
  it("an unknown product, or one with no single-player card, is a 404 — not an empty checklist", async () => {
    state.res = { data: null, error: null }
    expect((await GET(req("?slug=nope"))).status).toBe(404)
    state.res = { data: payload({ total: 0, cards: [] }), error: null }
    expect((await GET(req("?slug=wc"))).status).toBe(404)
  })
  it("a failed read and a malformed payload are errors, never a 200", async () => {
    state.res = { data: null, error: { message: "canceling statement due to statement timeout" } }
    expect((await GET(req("?slug=wc"))).status).toBeGreaterThanOrEqual(500)
    state.res = { data: { total: 3 }, error: null }
    expect((await GET(req("?slug=wc"))).status).toBeGreaterThanOrEqual(500)
  })
})
