import { describe, it, expect, vi, beforeEach } from "vitest"

// GET /api/profile/trophy-challenges/needs (2026-12-20): what a signed-in collector still needs for an open
// challenge, and what that costs at confirmed Top Shot asks.
const state: any = {}
const user = { id: "u1" }
vi.mock("@/lib/auth/supabase-server", () => ({
  requireUser: async () => {
    if (!state.signedIn) throw new Response(JSON.stringify({ error: "Authentication required" }), { status: 401 })
    return user
  },
}))
function chain(t: string) {
  const c: any = { filters: {} as Record<string, unknown> }
  for (const m of ["select", "eq", "in", "gte", "order", "limit", "not"]) c[m] = (...a: unknown[]) => { if (m === "eq") c.filters[a[0] as string] = a[1]; return c }
  c.then = (res: any, rej: any) => Promise.resolve(state.read(t, c.filters)).then(res, rej)
  return c
}
vi.mock("@/lib/supabase", () => ({ supabase: {}, supabaseAdmin: { from: (t: string) => chain(t) } }))
import { GET } from "@/app/api/profile/trophy-challenges/needs/route"

const NOW = new Date().toISOString()
const challenge = { id: "c1", slug: "blazers-legends-3j", title: "Blazers Legends: 3J", is_active: true, starts_at: "2020-01-01T00:00:00Z", ends_at: "2099-01-01T00:00:00Z",
  rules: { player_names: ["CJ McCollum"], team_minimum: { count: 3, team_names: ["Portland Trail Blazers"], label: "his Blazers years" }, collection_slugs: ["nba_top_shot", "panini_blockchain"] } }
const editions = [
  { external_id: "1:1", team_name: "Portland Trail Blazers" }, { external_id: "1:2", team_name: "Portland Trail Blazers" }, { external_id: "1:3", team_name: "Portland Trail Blazers" },
  { external_id: "2:1", team_name: "New Orleans Pelicans" }, { external_id: "2:2", team_name: "New Orleans Pelicans" }, { external_id: "2:3", team_name: "New Orleans Pelicans" },
]
const held = (moment_id: string, edition_key: string) => ({ wallet_address: "0xabc", moment_id, edition_key, last_seen_at: NOW, is_locked: false, lock_checked_at: null })

beforeEach(() => {
  state.signedIn = true
  const tables: Record<string, any> = {
    trophy_challenges: { data: [challenge], error: null },
    editions: { data: editions, error: null },
    // The cheapest Blazers listing is the collector's OWN moment m1 — never priced as something to buy.
    edition_offers: { data: [
      { external_id: "1:1", low_ask: 0.2, low_ask_nft_id: "m1" }, { external_id: "1:2", low_ask: 0.3, low_ask_nft_id: "z2" }, { external_id: "1:3", low_ask: 0.4, low_ask_nft_id: "z3" },
      { external_id: "2:1", low_ask: 0.1, low_ask_nft_id: "z4" }, { external_id: "2:2", low_ask: 0.15, low_ask_nft_id: "z5" },
    ], error: null },
    saved_wallets: { data: [{ wallet_addr: "0xabc" }], error: null },
    wallet_moments_cache: { data: [held("m1", "1:1"), held("m2", "2:3"), held("m3", "2:3"), held("m4", "2:1")], error: null },
    trophy_cases: { data: [], error: null },
  }
  state.tables = tables
  state.read = (t: string) => tables[t]
})

const req = (slug = "blazers-legends-3j") => new Request(`https://x/api/profile/trophy-challenges/needs?slug=${slug}`) as any

describe("challenge needs route", () => {
  it("counts what the collector holds and prices the rest, team slots from the team", async () => {
    const r = await GET(req())
    expect(r.status).toBe(200)
    // Holds 1 Blazers + 3 others = 4 → needs 2, both from his Blazers years: 0.30 + 0.40 (their own 0.20 listing is skipped).
    expect(await r.json()).toEqual({ held: 4, need: 2, teamNeed: 2, teamLabel: "his Blazers years", costUsd: 0.7, short: 0, wallets: 1 })
  })
  it("401 signed out; 400 bad slug; 404 closed challenge", async () => {
    state.signedIn = false
    expect((await GET(req())).status).toBe(401)
    state.signedIn = true
    expect((await GET(req("Bad Slug!"))).status).toBe(400)
    state.tables.trophy_challenges = { data: [{ ...challenge, ends_at: "2020-02-01T00:00:00Z" }], error: null }
    expect((await GET(req())).status).toBe(404)
  })
  it("a failed holdings or price read is a 5xx, never 'you need all 6'", async () => {
    state.tables.wallet_moments_cache = { data: null, error: { message: "down" } }
    const r = await GET(req())
    expect(r.status).toBeGreaterThanOrEqual(500)
    expect(JSON.stringify(await r.json())).not.toMatch(/need/)
    state.tables.wallet_moments_cache = { data: [], error: null }
    state.tables.edition_offers = { data: null, error: { message: "down" } }
    expect((await GET(req())).status).toBeGreaterThanOrEqual(500)
  })
  it("no saved wallet says so (wallets: 0) instead of reading as holding nothing", async () => {
    state.tables.saved_wallets = { data: [], error: null }
    const j = await (await GET(req())).json()
    expect(j.wallets).toBe(0)
  })
})
