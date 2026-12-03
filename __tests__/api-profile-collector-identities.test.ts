import { describe, it, expect, beforeEach, vi } from "vitest"

// /api/profile/collector-identities — linking a Panini USERNAME to a profile
// (2026-09-25). Pins the three states (read failed ≠ not read yet ≠ read),
// the 5-per-user cap shared with saved wallets, and the lowercased stored form.

const PANINI_UUID = "d1a0a7f5-609a-49f4-a1a7-4eaac55b020b"

const state: {
  user: any
  tables: Record<string, any>
  rpc: any
  inserts: any[]
  planLimit: number | null
} = { user: null, tables: {}, rpc: null, inserts: [], planLimit: 5 }

vi.mock("@/lib/supabase", () => {
  const build = (table: string) => {
    const b: any = {
      select: () => b, update: () => b, upsert: () => b,
      delete: () => b, eq: () => b, order: () => b, limit: () => b,
      insert: (row: any) => {
        state.inserts.push({ table, row })
        return { then: (resolve: any) => resolve({ error: null }) }
      },
      single: async () => state.tables[table] ?? { data: null, error: null },
      maybeSingle: async () => state.tables[table + ":single"] ?? { data: null, error: null },
      then: (resolve: any) => resolve(state.tables[table] ?? { data: [], error: null, count: 0 }),
    }
    return b
  }
  const client: any = { from: (t: string) => build(t), rpc: async () => state.rpc }
  return { supabase: client, supabaseAdmin: client }
})

vi.mock("@/lib/auth/supabase-server", () => ({
  requireUser: async () => {
    if (!state.user)
      throw new Response(JSON.stringify({ error: "Authentication required" }), { status: 401 })
    return state.user
  },
}))

vi.mock("@/lib/pro-tier", () => ({
  checkFeatureQuota: async () => ({ daily_limit: state.planLimit, plan: "free" }),
}))

import { GET, POST } from "@/app/api/profile/collector-identities/route"

const req = (body: any) => ({ json: async () => body }) as any

const seen = (n: number) => ({
  data: { username: "moesidani", cards_seen: n, listed_now: n, special_serials: 0, editions: n, last_seen_at: null },
  error: null,
})

beforeEach(() => {
  state.user = { id: "u1" }
  state.tables = {
    saved_wallets: { data: [{ wallet_addr: "0xbd94cade097e50ac" }], error: null },
    saved_collector_identities: { data: [], error: null, count: 0 },
  }
  state.rpc = seen(7731)
  state.inserts = []
  state.planLimit = 5
})

describe("POST /api/profile/collector-identities", () => {
  it("401s when unauthenticated", async () => {
    state.user = null
    expect((await POST(req({ username: "MoeSidani" }))).status).toBe(401)
  })

  it("400s on a string that is not a Panini username", async () => {
    const res = await POST(req({ username: "not a username!" }))
    expect(res.status).toBe(400)
    expect(state.inserts).toHaveLength(0)
  })

  it("stores the username LOWERCASED under the Panini collection", async () => {
    const res = await POST(req({ username: "MoeSidani" }))
    expect(res.status).toBe(200)
    expect(state.inserts).toEqual([
      {
        table: "saved_collector_identities",
        row: { user_id: "u1", collection_id: PANINI_UUID, identity_kind: "username", identity_value: "moesidani" },
      },
    ])
  })

  // ⚠ INVERTED 2026-09-28. This pinned a REFUSAL of any username with 0 cards
  // in the serial index. Linking is what schedules the profile walk, so the gate
  // blocked the one read that would find the cards (it refused the founder's own
  // username, whose walked profile holds 146 cards). A well-formed username with
  // nothing seen yet is LINKED, and says "not read yet".
  it("links a username with 0 cards seen yet — linking is what schedules the profile read", async () => {
    state.rpc = seen(0)
    const res = await POST(req({ username: "JamesDillonBond" }))
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.error).toBeUndefined()
    expect(body.identity.summary.profile).toEqual({ walked: false, profile_state: null, last_complete_at: null, cards_held: null, value: null })
    expect(state.inserts).toEqual([
      {
        table: "saved_collector_identities",
        row: { user_id: "u1", collection_id: PANINI_UUID, identity_kind: "username", identity_value: "jamesdillonbond" },
      },
    ])
  })

  it("a walked username reports what the profile read found", async () => {
    state.rpc = seen(0)
    state.tables["panini_collector_walks:single"] = { data: { profile_state: "public", last_complete_at: "2026-09-28T12:00:53Z" }, error: null }
    state.tables.panini_user_holdings = { data: null, error: null, count: 146 }
    const body = await (await POST(req({ username: "jamesdillonbond" }))).json()
    expect(body.identity.summary.profile).toEqual({
      walked: true, profile_state: "public", last_complete_at: "2026-09-28T12:00:53Z", cards_held: 146, value: null,
    })
  })

  it("carries the newest recorded collection value (2026-11-25 Saved Wallets tile); NULL FMV stays null", async () => {
    state.rpc = seen(0)
    state.tables["panini_collector_walks:single"] = { data: { profile_state: "public", last_complete_at: "2026-09-28T12:00:53Z" }, error: null }
    state.tables.panini_user_holdings = { data: null, error: null, count: 146 }
    state.tables["panini_portfolio_daily:single"] = { data: { day: "2026-11-25", cards: 140, priced_cards: 120, fmv_usd: "812.40" }, error: null }
    let body = await (await POST(req({ username: "jamesdillonbond" }))).json()
    expect(body.identity.summary.profile.value).toEqual({ day: "2026-11-25", cards: 140, priced_cards: 120, fmv_usd: 812.4 })
    state.tables["panini_portfolio_daily:single"] = { data: { day: "2026-11-25", cards: 3, priced_cards: 0, fmv_usd: null }, error: null }
    body = await (await POST(req({ username: "jamesdillonbond" }))).json()
    expect(body.identity.summary.profile.value).toEqual({ day: "2026-11-25", cards: 3, priced_cards: 0, fmv_usd: null })
    // a failed value read is no value -- never a failed link, never $0
    state.tables["panini_portfolio_daily:single"] = { data: null, error: { message: "timeout" } }
    body = await (await POST(req({ username: "jamesdillonbond" }))).json()
    expect(body.identity.summary.profile.value).toBeNull()
    expect(body.identity.summary.profile.cards_held).toBe(146)
  })

  it("a FAILED profile read is an error, never '0 cards' and never a silent link", async () => {
    state.tables["panini_collector_walks:single"] = { data: null, error: { message: "canceling statement due to statement timeout" } }
    const res = await POST(req({ username: "jamesdillonbond" }))
    expect(res.status).toBeGreaterThanOrEqual(500)
    expect(state.inserts).toHaveLength(0)
  })

  it("a walked username whose card count did not come back is a failed read, not 0", async () => {
    state.tables["panini_collector_walks:single"] = { data: { profile_state: "public", last_complete_at: null }, error: null }
    state.tables.panini_user_holdings = { data: null, error: null, count: null }
    const res = await POST(req({ username: "jamesdillonbond" }))
    expect(res.status).toBeGreaterThanOrEqual(500)
    expect(state.inserts).toHaveLength(0)
  })

  it("a FAILED summary read is an error, never 'username not seen'", async () => {
    state.rpc = { data: null, error: { message: "boom", code: "57014" } }
    const res = await POST(req({ username: "MoeSidani" }))
    expect(res.status).toBeGreaterThanOrEqual(500)
    expect((await res.json()).error).not.toBe("username_not_seen")
    expect(state.inserts).toHaveLength(0)
  })

  it("4 wallets + 1 linked username fills the cap of 5 (409, nothing stored, no plan mentioned)", async () => {
    state.tables.saved_wallets = {
      data: ["0xa", "0xb", "0xc", "0xd"].map((wallet_addr) => ({ wallet_addr })),
      error: null,
    }
    state.tables.saved_collector_identities = { data: [], error: null, count: 1 }
    state.planLimit = null // a plan saying "unlimited" must not matter
    const res = await POST(req({ username: "MoeSidani" }))
    expect(res.status).toBe(409)
    expect(JSON.stringify(await res.json())).not.toMatch(/plan|upgrade|pro\b|pricing/i)
    expect(state.inserts).toHaveLength(0)
  })

  it("fails CLOSED when the linked-identity count cannot be read", async () => {
    state.tables.saved_collector_identities = { data: null, error: { message: "down" }, count: null }
    const res = await POST(req({ username: "MoeSidani" }))
    expect(res.status).toBeGreaterThanOrEqual(500)
    expect(state.inserts).toHaveLength(0)
  })

  it("a re-link of an already linked username skips the cap", async () => {
    state.planLimit = 0
    state.tables["saved_collector_identities:single"] = { data: { id: 1 }, error: null }
    const res = await POST(req({ username: "MoeSidani" }))
    expect(res.status).toBe(200)
    expect((await res.json()).created).toBe(false)
    expect(state.inserts).toHaveLength(0)
  })
})

describe("GET /api/profile/collector-identities", () => {
  it("a failed per-username summary is flagged, never rendered as 0 cards", async () => {
    state.tables.saved_collector_identities = {
      data: [{ collection_id: PANINI_UUID, identity_kind: "username", identity_value: "moesidani", created_at: "x" }],
      error: null,
    }
    state.rpc = { data: null, error: { message: "boom" } }
    const res = await GET()
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.identities[0].summary).toBeNull()
    expect(body.identities[0].summary_failed).toBe(true)
  })

  it("?summary=0 returns the names without the per-username summary read, and says it skipped it (2026-12-02)", async () => {
    state.tables.saved_collector_identities = {
      data: [{ collection_id: PANINI_UUID, identity_kind: "username", identity_value: "moesidani", created_at: "x" }],
      error: null,
    }
    let rpcCalled = false
    state.rpc = new Proxy({}, { get: () => { rpcCalled = true; return undefined } })
    const res = await GET({ nextUrl: new URL("https://t/api/profile/collector-identities?summary=0") } as any)
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.identities[0]).toMatchObject({ collection: "panini-blockchain", username: "moesidani", summary: null, summary_failed: false, summary_skipped: true })
    expect(rpcCalled).toBe(false)
  })

  it("a failed list read is an error, not an empty list", async () => {
    state.tables.saved_collector_identities = { data: null, error: { message: "down" } }
    const res = await GET()
    expect(res.status).toBeGreaterThanOrEqual(500)
  })
})
