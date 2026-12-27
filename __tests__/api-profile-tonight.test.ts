import { describe, it, expect, beforeEach, vi } from "vitest"

// /api/profile/tonight (2026-12-27): today's games with the caller's own Moments. Pins the states:
// games unread ≠ no games, a wallet with nothing on record ≠ "you own none", a failed read is an error.

const s: {
  authed: boolean; slate: { games: unknown[]; ok: boolean }; wallets: { data: unknown; error: unknown }
  rpc: { data: unknown; error: unknown }; eqs: Array<[string, unknown]>; calls: Array<[string, any]>
} = { authed: true, slate: { games: [], ok: true }, wallets: { data: [], error: null }, rpc: { data: null, error: null }, eqs: [], calls: [] }

vi.mock("@/lib/supabase", () => ({
  supabaseAdmin: {
    from: () => {
      const b: any = {
        select: () => b, like: () => b,
        eq: (k: string, v: unknown) => { s.eqs.push([k, v]); return b },
        then: (res: any, rej: any) => Promise.resolve(s.wallets).then(res, rej),
      }
      return b
    },
    rpc: (fn: string, args: unknown) => { s.calls.push([fn, args]); return Promise.resolve(s.rpc) },
  },
}))
vi.mock("@/lib/fast-break/page-data", () => ({ fetchSlate: async () => s.slate }))
vi.mock("@/lib/auth/supabase-server", () => ({
  requireUser: async () => {
    if (!s.authed) throw new Response("{}", { status: 401 })
    return { id: "user-1" }
  },
}))

import { GET } from "@/app/api/profile/tonight/route"

const GAME = { gameId: "1", awayTeam: "OKC", homeTeam: "HOU", tipoffAt: "2099-01-01T00:00:00Z", status: "scheduled" }
const WALLET = { wallet_addr: "0xBD94CADE097E50AC" }

beforeEach(() => {
  Object.assign(s, { authed: true, slate: { games: [GAME], ok: true }, wallets: { data: [WALLET], error: null }, rpc: { data: { held_total: 0, players: [] }, error: null }, eqs: [], calls: [] })
})

describe("GET /api/profile/tonight", () => {
  it("needs a signed-in user", async () => {
    s.authed = false
    expect((await GET()).status).toBe(401)
  })
  it("games that could not be read are unavailable, not 'no games'", async () => {
    s.slate = { games: [], ok: false }
    expect(await (await GET()).json()).toEqual({ state: "unavailable" })
    s.slate = { games: [], ok: true }
    expect(await (await GET()).json()).toEqual({ state: "no_games" })
    expect(s.calls).toEqual([])
  })
  it("a failed wallet read or Moments read is an error status, never an empty answer", async () => {
    s.wallets = { data: null, error: { message: "boom" } }
    expect((await GET()).status).toBeGreaterThanOrEqual(500)
    s.wallets = { data: [WALLET], error: null }
    s.rpc = { data: null, error: { message: "boom" } }
    expect((await GET()).status).toBeGreaterThanOrEqual(500)
    s.rpc = { data: [], error: null }
    expect((await GET()).status).toBeGreaterThanOrEqual(500)
  })
  it("no saved Flow wallet, and nothing on record for one, are two different states", async () => {
    s.wallets = { data: [], error: null }
    expect(await (await GET()).json()).toEqual({ state: "no_wallet", games: 1 })
    s.wallets = { data: [WALLET], error: null }
    expect(await (await GET()).json()).toEqual({ state: "no_moments", games: 1 })
  })
  it("asks for the caller's own wallets and the teams playing, and totals the games", async () => {
    s.rpc = { data: { held_total: 40, players: [{ name: "A", team: "OKC", moments: 3, slug: "a" }] }, error: null }
    const body = await (await GET()).json()
    expect(s.eqs).toEqual([["user_id", "user-1"]])
    expect(s.calls).toEqual([["get_tonight_players_held", { p_wallets: ["0xbd94cade097e50ac"], p_teams: ["HOU", "OKC"] }]])
    expect(body).toMatchObject({ state: "ok", moments: 3, games: [{ home: "HOU", away: "OKC", state: "upcoming", moments: 3 }] })
  })
})
