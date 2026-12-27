import { describe, it, expect, beforeEach, vi } from "vitest"

const s: { authed: boolean; rpc: { data: unknown; error: unknown }; calls: unknown[] } = { authed: true, rpc: { data: [], error: null }, calls: [] }
vi.mock("@/lib/supabase", () => ({ supabaseAdmin: { rpc: (...a: unknown[]) => { s.calls.push(a); return Promise.resolve(s.rpc) } } }))
vi.mock("@/lib/auth/supabase-server", () => ({
  requireUser: async () => {
    if (!s.authed) throw new Response("{}", { status: 401 })
    return { id: "user-1" }
  },
}))
import { GET } from "@/app/api/players/new-editions/route"

beforeEach(() => { Object.assign(s, { authed: true, rpc: { data: [], error: null }, calls: [] }) })

describe("GET /api/players/new-editions", () => {
  it("needs a signed-in user, and reads that user's follows only", async () => {
    s.authed = false
    expect((await GET()).status).toBe(401)
    s.authed = true
    expect(await (await GET()).json()).toEqual({ players: [] })
    expect(s.calls).toEqual([["get_followed_new_editions", { p_user_id: "user-1", p_days: 30 }]])
  })
  it("a failed or malformed read is an error, never 'nothing new'", async () => {
    s.rpc = { data: null, error: { message: "boom" } }
    expect((await GET()).status).toBeGreaterThanOrEqual(500)
    s.rpc = { data: null, error: null }
    expect((await GET()).status).toBeGreaterThanOrEqual(500)
  })
})
